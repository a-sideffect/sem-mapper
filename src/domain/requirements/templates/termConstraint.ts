import { inBucket, isNum, isObj, isStr } from '../helpers';
import { outcome, type CourseFact, type RequirementOutcome, type RequirementTemplate } from '../types';
import type { TermKind, TermMode } from '../../model';

/** The internship: its term holds only that module, and (optionally) it must be letter-graded and in an allowed kind of term. */
export interface ExclusiveTermConstraint {
  kind: 'exclusive-term';
  code: string;
  requireLetterGrade?: boolean;
  allowedTermKinds?: TermKind[];
}

/**
 * A multi-part module (CSL) in consecutive regular terms. `totalAU` counts in part `countedInPart` and the other parts are 0 AU.
 * Terms in between that are special are skipped. Parts may not be in a mode listed in forbiddenModes.
 */
export interface ConsecutivePartsConstraint {
  kind: 'consecutive-parts';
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

export type TermConstraintParams = (ExclusiveTermConstraint | ConsecutivePartsConstraint | FixedSlotsConstraint) & { title?: string };

const sameCode = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

function exclusive(c: ExclusiveTermConstraint, ctx: Parameters<RequirementTemplate['evaluate']>[0], env: Parameters<RequirementTemplate['evaluate']>[2]): RequirementOutcome {
  const where = env.instance.label ?? c.code;
  const mine = ctx.courses.filter((x) => sameCode(x.code, c.code));
  if (mine.length === 0) return outcome(env, 'pass', `${where}: not planned yet.`);
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const m of mine) {
    const others = ctx.courses.filter((x) => x.termId === m.termId && !sameCode(x.code, c.code));
    if (others.length > 0) {
      problems.push(`${c.code} is in a term that also holds ${others.map((o) => o.code || o.title || 'a module').join(', ')}; that term can hold only ${c.code}.`);
      others.forEach((o) => ids.add(o.id));
    }
    if (c.requireLetterGrade && m.gradingType !== 'letter') problems.push(`${c.code} must be letter-graded (it counts toward CGPA).`);
    if (c.allowedTermKinds && !c.allowedTermKinds.includes(m.termKind)) problems.push(`${c.code} is in a ${m.termKind} term, which is not allowed.`);
    ids.add(m.id);
  }
  if (problems.length === 0) return outcome(env, 'pass', `${where}: its term holds only ${c.code}.`, { courseIds: [...ids] });
  return outcome(env, 'warn', `${where}: ${problems.join(' ')}`, { courseIds: [...ids], fixHint: `Move the other modules out of the ${c.code} term.` });
}

function consecutive(c: ConsecutivePartsConstraint, ctx: Parameters<RequirementTemplate['evaluate']>[0], env: Parameters<RequirementTemplate['evaluate']>[2]): RequirementOutcome {
  const where = env.instance.label ?? 'Multi-part module';
  const parts = inBucket(ctx, c.bucket).filter((x) => x.part !== undefined);
  if (parts.length === 0) return outcome(env, 'pass', `${where}: not planned yet.`);
  const byPart = new Map<number, CourseFact>(parts.map((x) => [x.part as number, x]));
  const problems: string[] = [];
  const ids: string[] = parts.map((x) => x.id);
  for (let part = 1; part <= c.partCount; part++) {
    const f = byPart.get(part);
    if (!f) {
      problems.push(`Part ${part} is missing.`);
      continue;
    }
    const wantAU = part === c.countedInPart ? c.totalAU : 0;
    if (f.au !== wantAU) problems.push(`Part ${part} should be ${wantAU} AU (all ${c.totalAU} AU count in part ${c.countedInPart}), but it is ${f.au}.`);
    if (c.forbiddenModes.includes(f.termMode)) problems.push(`Part ${part} is in a ${f.termMode} term, which is not allowed.`);
    if (c.regularOnly && f.termKind !== 'regular') problems.push(`Part ${part} is in a special term; it must be in a regular term.`);
  }
  const indices = [...byPart.entries()].sort((a, b) => a[0] - b[0]).map(([, f]) => f.regularIndex);
  if (indices.every((i): i is number => i !== null)) {
    for (let k = 1; k < indices.length; k++) {
      if ((indices[k] as number) !== (indices[k - 1] as number) + 1) problems.push(`Parts ${k} and ${k + 1} must be in consecutive regular terms (special terms between them do not count).`);
    }
  }
  if (problems.length === 0) return outcome(env, 'pass', `${where}: consecutive regular terms, ${c.totalAU} AU in part ${c.countedInPart}.`, { courseIds: ids });
  return outcome(env, 'warn', `${where}: ${problems.join(' ')}`, { courseIds: ids, fixHint: 'Place the parts in consecutive regular terms with the AU in the counted part.' });
}

function fixedSlots(c: FixedSlotsConstraint, ctx: Parameters<RequirementTemplate['evaluate']>[0], env: Parameters<RequirementTemplate['evaluate']>[2]): RequirementOutcome {
  const where = env.instance.label ?? c.code;
  const mine = ctx.courses.filter((x) => sameCode(x.code, c.code));
  if (mine.length === 0) return outcome(env, 'pass', `${where}: not planned yet.`);
  const problems: string[] = [];
  c.parts.forEach((def, i) => {
    const part = i + 1;
    const f = mine.find((x) => x.part === part);
    if (!f) problems.push(`Part ${part} is missing.`);
    else {
      if (f.slot !== def.slot) problems.push(`Part ${part} should be in ${def.slot}.`);
      if (f.au !== def.au) problems.push(`Part ${part} should be ${def.au} AU, but it is ${f.au}.`);
    }
  });
  if (problems.length === 0) return outcome(env, 'pass', `${where}: all parts are in their semesters.`, { courseIds: mine.map((m) => m.id) });
  return outcome(env, 'warn', `${where}: ${problems.join(' ')}`, { courseIds: mine.map((m) => m.id), fixHint: 'Move the parts to the semesters the programme gives.' });
}

/** termConstraint(...): where in the term order a special module may sit (internship, CSL, final year project). All warnings; nothing blocks. */
export const termConstraintTemplate: RequirementTemplate<TermConstraintParams> = {
  id: 'termConstraint',
  label: 'Where a module may be placed',
  describe: (p) => (p.kind === 'exclusive-term' ? `${p.code} sits alone in its term` : p.kind === 'fixed-slots' ? `${p.code} in fixed semesters` : 'Parts in consecutive regular terms'),
  validate(p) {
    if (!isObj(p) || !isStr(p.kind)) return ['kind is required'];
    if (p.kind === 'exclusive-term') return isStr(p.code) ? [] : ['code is required'];
    if (p.kind === 'fixed-slots') {
      return isStr(p.code) && Array.isArray(p.parts) && p.parts.length > 0 && (p.parts as unknown[]).every((x) => isObj(x) && isStr(x.slot) && isNum(x.au)) ? [] : ['code and parts (slot, au) are required'];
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
    return consecutive(p, ctx, env);
  },
};
