import { inBucket, isNum, isObj, isStr } from '../helpers';
import { outcome, type CourseFact, type EvaluateEnv, type RequirementContext, type RequirementIssue, type RequirementOutcome, type RequirementTemplate, type TermFact } from '../types';
import type { TermKind, TermMode } from '../../model';

/** The internship: its term holds only that module, and (optionally) it must be letter-graded and in an allowed kind of term. */
export interface ExclusiveTermConstraint {
  kind: 'exclusive-term';
  code: string;
  /** How messages name it, e.g. "the internship". Defaults to the code. */
  name?: string;
  requireLetterGrade?: boolean;
  allowedTermKinds?: TermKind[];
}

/**
 * A multi-part module (CSL) in consecutive regular terms. `totalAU` counts in part `countedInPart` and the other parts are 0 AU.
 * Terms in between that are special are skipped. Parts may not be in a mode listed in forbiddenModes.
 */
export interface ConsecutivePartsConstraint {
  kind: 'consecutive-parts';
  /** Short name used in messages, e.g. "CSL". */
  name?: string;
  /** Bucket whose part-numbered courses are the parts. */
  bucket: string;
  partCount: number;
  totalAU: number;
  /** Which part carries the AU (1-based). A programme setting: Part 1 or Part 2. */
  countedInPart: number;
  forbiddenModes: TermMode[];
  regularOnly: boolean;
}

/** A multi-part module (FYP) whose parts sit in given regular slots with given AU. */
export interface FixedSlotsConstraint {
  kind: 'fixed-slots';
  code: string;
  parts: { slot: string; au: number }[];
}

/**
 * Modules that cannot be done on exchange: the ones counted in these buckets (a bucket id covers the buckets under it) and these
 * codes. It is a warning for a module planned in an exchange semester, and for an exchange module mapped to one of them.
 */
export interface NoExchangeConstraint {
  kind: 'no-exchange';
  buckets?: string[];
  codes?: string[];
}

export type TermConstraintParams = ExclusiveTermConstraint | ConsecutivePartsConstraint | FixedSlotsConstraint | NoExchangeConstraint;

type Ctx = RequirementContext;
type Env = EvaluateEnv;

const sameCode = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
const where = (t: TermFact | undefined) => (t ? `${t.label}${t.slot ? ` (${t.slot})` : ''}` : 'a semester');
const termOf = (ctx: Ctx, c: CourseFact): TermFact | undefined => ctx.terms?.find((t) => t.id === c.termId);
const warn = (message: string, extra: Partial<Omit<RequirementIssue, 'severity' | 'message'>> = {}): RequirementIssue => ({ severity: 'warn', message, courseIds: [], termIds: [], ...extra });

/** One outcome from a list of issues: pass when there are none, otherwise a warning carrying every issue in `detail.issues`. */
function fromIssues(env: Env, issues: RequirementIssue[], passMessage: string, courseIds: string[] = []): RequirementOutcome {
  if (issues.length === 0) return outcome(env, 'pass', passMessage, { courseIds, detail: { issues } });
  return outcome(env, 'warn', issues.map((i) => i.message).join(' '), {
    courseIds,
    ...(issues[0]?.fixHint ? { fixHint: issues[0].fixHint } : {}),
    detail: { issues },
  });
}

function exclusive(c: ExclusiveTermConstraint, ctx: Ctx, env: Env): RequirementOutcome {
  const pass = `The ${c.code} semester holds only ${c.code}.`;
  const issues: RequirementIssue[] = [];
  const terms = ctx.terms ?? [];
  for (const term of terms) {
    const mine = ctx.courses.filter((x) => x.termId === term.id && sameCode(x.code, c.code));
    const marked = term.mode === 'internship' || mine.length > 0;
    if (!marked || (term.mode !== 'internship' && mine.length === 0)) continue;
    if (mine.length === 0) {
      issues.push(warn(`${where(term)} is marked as an internship semester but has no ${c.code} in it.`, { termIds: [term.id], fixHint: `Move ${c.code} here, or set the semester type back to normal.` }));
      continue;
    }
    const others = ctx.courses.filter((x) => x.termId === term.id && !sameCode(x.code, c.code));
    if (others.length > 0 || term.hostCodes.length > 0) {
      issues.push(
        warn(`${where(term)} holds ${c.name ?? c.code}, so it can hold nothing else (${[...others.map((m) => m.code || m.title || 'a module'), ...term.hostCodes].join(', ')}).`, {
          termIds: [term.id],
          courseIds: others.map((m) => m.id),
          fixHint: 'Move the other modules to another semester.',
        }),
      );
    }
    for (const m of mine) {
      if (c.requireLetterGrade && m.gradingType !== 'letter') {
        issues.push(warn(`${c.code} is letter-graded and counts toward CGPA, but it is set to pass/fail.`, { courseIds: [m.id], termIds: [term.id], fixHint: 'Edit the module and choose letter graded.' }));
      }
      if (c.allowedTermKinds && !c.allowedTermKinds.includes(term.kind)) {
        issues.push(warn(`${c.code} is in a ${term.kind} term (${where(term)}), which is not allowed.`, { courseIds: [m.id], termIds: [term.id] }));
      }
    }
  }
  return fromIssues(env, issues, pass);
}

function partsText(parts: number[]): string {
  if (parts.length === 1) return `part ${parts[0]} is 0 AU`;
  return `parts ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]} are 0 AU`;
}

function consecutive(c: ConsecutivePartsConstraint, ctx: Ctx, env: Env): RequirementOutcome {
  const name = c.name ?? env.instance.label ?? 'The multi-part module';
  const parts = inBucket(ctx, c.bucket).filter((x) => x.part !== undefined);
  if (parts.length === 0) return outcome(env, 'pass', `No ${name} is planned yet (the degree audit covers the missing ${c.totalAU} AU).`, { detail: { issues: [] } });
  const byPart = new Map<number, CourseFact>(parts.map((x) => [x.part as number, x]));
  const issues: RequirementIssue[] = [];
  const others: number[] = [];
  for (let p = 1; p <= c.partCount; p++) if (p !== c.countedInPart) others.push(p);
  for (let part = 1; part <= c.partCount; part++) {
    const f = byPart.get(part);
    if (!f) {
      issues.push(warn(`${name} part ${part} is missing.`, { fixHint: part === 1 ? 'Add part 1 in a regular semester.' : `Add part ${part} in the next regular semester after part ${part - 1}.` }));
      continue;
    }
    const term = termOf(ctx, f);
    const wantAU = part === c.countedInPart ? c.totalAU : 0;
    if (f.au !== wantAU) {
      issues.push(warn(`${name} part ${part} should be ${wantAU} AU (all ${c.totalAU} AU count in part ${c.countedInPart} and ${others.length > 0 ? partsText(others) : 'the rest is 0 AU'}), but it is ${f.au}.`, { courseIds: [f.id], termIds: [f.termId], fixHint: `Set it to ${wantAU} AU (Settings, Rules & limits has "Update my plan"), or change which part carries the AU there.` }));
    }
    const blocked = (term?.isExchange && c.forbiddenModes.includes('exchange')) || (term?.isInternship && c.forbiddenModes.includes('internship'));
    if (blocked) {
      issues.push(warn(`${name} part ${part} is in ${where(term)}, which is an ${term?.isExchange ? 'exchange' : 'internship'} semester. ${name} cannot be done then.`, { courseIds: [f.id], termIds: [f.termId], fixHint: 'Move it to another regular semester.' }));
    }
    if (c.regularOnly && f.termKind !== 'regular') {
      issues.push(warn(`${name} part ${part} is in a special term (${where(term)}). ${name} runs over regular semesters.`, { courseIds: [f.id], termIds: [f.termId], fixHint: 'Move it to a regular semester.' }));
    }
  }
  for (let part = 1; part < c.partCount; part++) {
    const a = byPart.get(part);
    const b = byPart.get(part + 1);
    if (a && b && a.termKind === 'regular' && b.termKind === 'regular' && a.regularIndex !== null && b.regularIndex !== null && b.regularIndex !== a.regularIndex + 1) {
      issues.push(
        warn(`${name} part ${part} is in ${where(termOf(ctx, a))} and part ${part + 1} in ${where(termOf(ctx, b))}. They must be in consecutive regular semesters (special terms in between do not count).`, {
          courseIds: [a.id, b.id],
          termIds: [a.termId, b.termId],
          fixHint: `Put part ${part + 1} in the regular semester right after part ${part}.`,
        }),
      );
    }
  }
  return fromIssues(env, issues, `${name} is in consecutive regular semesters with ${c.totalAU} AU in part ${c.countedInPart}.`, parts.map((x) => x.id));
}

/** Whether a course counts in one of the barred buckets (the bucket itself, or any bucket under it) or has a barred code. */
export function barredFromExchange(c: NoExchangeConstraint, leavesOf: (id: string) => readonly string[], course: { code: string; bucketId: string | null }): boolean {
  const code = course.code.trim().toUpperCase();
  if (code !== '' && (c.codes ?? []).some((x) => sameCode(x, code))) return true;
  const b = course.bucketId;
  return b !== null && (c.buckets ?? []).some((id) => id === b || leavesOf(id).includes(b));
}

function noExchange(c: NoExchangeConstraint, ctx: Ctx, env: Env): RequirementOutcome {
  const issues: RequirementIssue[] = [];
  for (const course of ctx.courses) {
    const term = termOf(ctx, course);
    if (!term?.isExchange || !barredFromExchange(c, ctx.leavesOf, course)) continue;
    issues.push(warn(`${course.code || course.title || 'A module'} is in ${where(term)}, an exchange semester, but it cannot be done on exchange.`, { courseIds: [course.id], termIds: [term.id], fixHint: 'Move it to a semester at NTU.' }));
  }
  return fromIssues(env, issues, `Nothing that cannot be done on exchange is planned in an exchange semester.`);
}

function fixedSlots(c: FixedSlotsConstraint, ctx: Ctx, env: Env): RequirementOutcome {
  const mine = ctx.courses.filter((x) => sameCode(x.code, c.code));
  if (mine.length === 0) return outcome(env, 'pass', `No ${c.code} is planned yet (the degree audit covers the missing AU).`, { detail: { issues: [] } });
  const issues: RequirementIssue[] = [];
  c.parts.forEach((def, i) => {
    const part = i + 1;
    const f = mine.find((x) => (x.part ?? 1) === part);
    if (!f) {
      issues.push(warn(`${c.code} part ${part} is missing: it belongs in ${def.slot}.`, { fixHint: `Add ${c.code} part ${part} to ${def.slot}.` }));
      return;
    }
    if (f.slot !== def.slot) {
      issues.push(warn(`${c.code} part ${part} is in ${where(termOf(ctx, f))}, but the programme puts it in ${def.slot}.`, { courseIds: [f.id], termIds: [f.termId], fixHint: `Move it to ${def.slot}.` }));
    }
    if (f.au !== def.au) {
      issues.push(warn(`${c.code} part ${part} is ${f.au} AU, but the programme gives ${def.au} AU.`, { courseIds: [f.id], termIds: [f.termId] }));
    }
  });
  return fromIssues(env, issues, `${c.code} has both parts in the right semesters.`, mine.map((m) => m.id));
}

/** termConstraint(...): where in the term order a special module may sit (internship, CSL, final year project). All warnings; nothing blocks. */
export const termConstraintTemplate: RequirementTemplate<TermConstraintParams> = {
  id: 'termConstraint',
  label: 'Where a module may be placed',
  describe: (p) => (p.kind === 'no-exchange' ? 'Some modules cannot be done on exchange' : p.kind === 'exclusive-term' ? `${p.code} sits alone in its term` : p.kind === 'fixed-slots' ? `${p.code} in fixed semesters` : 'Parts in consecutive regular terms'),
  validate(p) {
    if (!isObj(p) || !isStr(p.kind)) return ['kind is required'];
    if (p.kind === 'exclusive-term') return isStr(p.code) ? [] : ['code is required'];
    if (p.kind === 'fixed-slots') {
      return isStr(p.code) && Array.isArray(p.parts) && p.parts.length > 0 && (p.parts as unknown[]).every((x) => isObj(x) && isStr(x.slot) && isNum(x.au)) ? [] : ['code and parts (slot, au) are required'];
    }
    if (p.kind === 'no-exchange') {
      const list = (v: unknown) => v === undefined || (Array.isArray(v) && (v as unknown[]).every(isStr));
      if (!list(p.buckets) || !list(p.codes)) return ['buckets and codes must be lists of text'];
      const n = (Array.isArray(p.buckets) ? p.buckets.length : 0) + (Array.isArray(p.codes) ? p.codes.length : 0);
      return n > 0 ? [] : ['name at least one bucket or code'];
    }
    if (p.kind === 'consecutive-parts') {
      const out: string[] = [];
      if (!isStr(p.bucket)) out.push('bucket is required');
      if (!isNum(p.partCount) || p.partCount < 1) out.push('partCount must be 1 or more');
      if (!isNum(p.totalAU) || p.totalAU < 0) out.push('totalAU must be 0 or more');
      if (!isNum(p.countedInPart) || p.countedInPart < 1 || (isNum(p.partCount) && p.countedInPart > p.partCount)) out.push('countedInPart must be a part number');
      if (!Array.isArray(p.forbiddenModes)) out.push('forbiddenModes must be a list');
      if (typeof p.regularOnly !== 'boolean') out.push('regularOnly must be true or false');
      return out;
    }
    return [`unknown constraint kind: ${p.kind}`];
  },
  evaluate(ctx, p, env) {
    if (p.kind === 'exclusive-term') return exclusive(p, ctx, env);
    if (p.kind === 'fixed-slots') return fixedSlots(p, ctx, env);
    if (p.kind === 'no-exchange') return noExchange(p, ctx, env);
    return consecutive(p, ctx, env);
  },
};
