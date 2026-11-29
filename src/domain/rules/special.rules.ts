import { earnsAU } from '../audit/courses';
import { cgpaOf, statsForTerms } from '../gpa';
import { REGULAR_SLOTS, type ModuleDef, type PlanModule, type Term } from '../model';
import { orderTerms } from '../plan/termOrder';
import { degreeAudit } from './audit.rules';
import { makeResult, type Rule, type RuleContext, type RuleResult } from './Rule';

/** An exchange semester: marked as one, or holding host modules. */
export const isExchangeTerm = (term: Term, ctx: RuleContext): boolean => term.mode === 'exchange' || ctx.plan.exchangeMappings.some((m) => m.termId === term.id);

/** The internship semester: marked as one, or holding the internship module. */
export function isInternshipTerm(term: Term, internshipCode: string): boolean {
  return term.mode === 'internship' || term.modules.some((m) => m.code.trim().toUpperCase() === internshipCode);
}

/** A CSL part: an ICC module with a part number that the catalogue does not list. */
export const isCslModule = (m: PlanModule, catalogue: ReadonlyMap<string, ModuleDef>): boolean =>
  m.type === 'ICC' && m.part !== undefined && !catalogue.has(m.code.trim().toUpperCase());

const where = (t: Term) => `${t.label}${t.slot ? ` (${t.slot})` : ''}`;

/**
 * The professional internship (SC3920) is letter-graded, may sit in a regular or special term, and that term holds ONLY the
 * internship. The default is Y3S2, but it can be moved; nothing blocks, these are warnings.
 */
export const internshipTermRule: Rule = {
  id: 'internship-term',
  group: 'Internship',
  description: 'The internship is letter-graded and its semester holds only the internship.',
  evaluate(ctx) {
    const code = ctx.programme.special.internship.code.toUpperCase();
    const out: RuleResult[] = [];
    for (const term of orderTerms(ctx.plan.terms)) {
      const internship = term.modules.filter((m) => m.code.trim().toUpperCase() === code);
      if (!isInternshipTerm(term, code)) continue;
      if (internship.length === 0) {
        out.push(makeResult('internship-term', 'warn', `${where(term)} is marked as an internship semester but has no ${code} in it.`, { termIds: [term.id], fixHint: `Move ${code} here, or set the semester type back to normal.` }));
        continue;
      }
      const others = term.modules.filter((m) => m.code.trim().toUpperCase() !== code);
      const hosts = ctx.plan.exchangeMappings.filter((m) => m.termId === term.id);
      if (others.length > 0 || hosts.length > 0) {
        out.push(
          makeResult('internship-term', 'warn', `${where(term)} holds the internship, so it can hold nothing else (${[...others.map((m) => m.code || m.title), ...hosts.map((h) => h.hostCode)].join(', ')}).`, {
            termIds: [term.id],
            moduleIds: others.map((m) => m.id),
            fixHint: 'Move the other modules to another semester.',
          }),
        );
      }
      for (const m of internship) {
        if (m.gradingType !== 'letter') {
          out.push(makeResult('internship-term', 'warn', `${code} is letter-graded and counts toward CGPA, but it is set to pass/fail.`, { moduleIds: [m.id], termIds: [term.id], fixHint: 'Edit the module and choose letter graded.' }));
        }
      }
    }
    return out.length > 0 ? out : [makeResult('internship-term', 'pass', 'The internship semester holds only the internship.')];
  },
};

/**
 * Care, Serve, Learn: 3 AU over two consecutive REGULAR semesters (special terms in between are skipped). All 3 AU count in
 * part 1 and part 2 is 0 AU. Neither part can be in an internship or exchange semester.
 */
export const cslPartsRule: Rule = {
  id: 'csl-parts',
  group: 'CSL',
  description: 'CSL has two parts in consecutive regular semesters, 3 AU in part 1 and 0 AU in part 2, outside internship and exchange semesters.',
  evaluate(ctx) {
    const csl = ctx.programme.special.csl;
    const internshipCode = ctx.programme.special.internship.code.toUpperCase();
    const terms = orderTerms(ctx.plan.terms);
    const found = terms.flatMap((t) => t.modules.filter((m) => isCslModule(m, ctx.catalogue)).map((m) => ({ m, t })));
    if (found.length === 0) return [makeResult('csl-parts', 'pass', 'No CSL is planned yet (the degree audit covers the missing 3 AU).')];
    const out: RuleResult[] = [];
    const regular = terms.filter((t) => t.kind === 'regular');
    const byPart = new Map(found.map((f) => [f.m.part as number, f]));
    for (const def of csl.parts) {
      const f = byPart.get(def.part);
      if (!f) {
        out.push(makeResult('csl-parts', 'warn', `CSL part ${def.part} is missing.`, { fixHint: `Add part ${def.part} in the next regular semester after part 1.` }));
        continue;
      }
      if (f.m.au !== def.au) {
        out.push(makeResult('csl-parts', 'warn', `CSL part ${def.part} should be ${def.au} AU (all ${csl.totalAU} AU count in part 1 and part 2 is 0 AU), but it is ${f.m.au}.`, { moduleIds: [f.m.id], termIds: [f.t.id] }));
      }
      if (isInternshipTerm(f.t, internshipCode) || isExchangeTerm(f.t, ctx)) {
        out.push(makeResult('csl-parts', 'warn', `CSL part ${def.part} is in ${where(f.t)}, which is an ${isExchangeTerm(f.t, ctx) ? 'exchange' : 'internship'} semester. CSL cannot be done then.`, { moduleIds: [f.m.id], termIds: [f.t.id], fixHint: 'Move it to another regular semester.' }));
      }
      if (f.t.kind !== 'regular') {
        out.push(makeResult('csl-parts', 'warn', `CSL part ${def.part} is in a special term (${f.t.label}). CSL runs over regular semesters.`, { moduleIds: [f.m.id], termIds: [f.t.id], fixHint: 'Move it to a regular semester.' }));
      }
    }
    const p1 = byPart.get(1);
    const p2 = byPart.get(2);
    if (csl.consecutiveRegularTerms && p1 && p2 && p1.t.kind === 'regular' && p2.t.kind === 'regular') {
      const i1 = regular.findIndex((t) => t.id === p1.t.id);
      const i2 = regular.findIndex((t) => t.id === p2.t.id);
      if (i2 !== i1 + 1) {
        out.push(makeResult('csl-parts', 'warn', `CSL part 1 is in ${where(p1.t)} and part 2 in ${where(p2.t)}. They must be in consecutive regular semesters (special terms in between do not count).`, { moduleIds: [p1.m.id, p2.m.id], termIds: [p1.t.id, p2.t.id], fixHint: 'Put part 2 in the regular semester right after part 1.' }));
      }
    }
    return out.length > 0 ? out : [makeResult('csl-parts', 'pass', 'CSL is in two consecutive regular semesters with 3 AU in part 1 and 0 AU in part 2.')];
  },
};

/** The final year project: two parts, in the semesters the programme gives (Y4S1 and Y4S2), 4 AU each. */
export const fypPartsRule: Rule = {
  id: 'fyp-parts',
  group: 'FYP',
  description: 'The final year project has both parts, in Year 4 Semester 1 and Semester 2.',
  evaluate(ctx) {
    const fyp = ctx.programme.special.fyp;
    const code = fyp.code.toUpperCase();
    const terms = orderTerms(ctx.plan.terms);
    const found = terms.flatMap((t) => t.modules.filter((m) => m.code.trim().toUpperCase() === code).map((m) => ({ m, t })));
    if (found.length === 0) return [makeResult('fyp-parts', 'pass', `No ${code} is planned yet (the degree audit covers the missing AU).`)];
    const out: RuleResult[] = [];
    fyp.parts.forEach((def, i) => {
      const part = i + 1;
      const f = found.find((x) => (x.m.part ?? 1) === part);
      if (!f) {
        out.push(makeResult('fyp-parts', 'warn', `${code} part ${part} is missing: it belongs in ${def.slot}.`, { fixHint: `Add ${code} part ${part} to ${def.slot}.` }));
        return;
      }
      if (f.t.slot !== def.slot) {
        out.push(makeResult('fyp-parts', 'warn', `${code} part ${part} is in ${where(f.t)}, but the programme puts it in ${def.slot}.`, { moduleIds: [f.m.id], termIds: [f.t.id], fixHint: `Move it to ${def.slot}.` }));
      }
      if (f.m.au !== def.au) {
        out.push(makeResult('fyp-parts', 'warn', `${code} part ${part} is ${f.m.au} AU, but the programme gives ${def.au} AU.`, { moduleIds: [f.m.id], termIds: [f.t.id] }));
      }
    });
    return out.length > 0 ? out : [makeResult('fyp-parts', 'pass', `${code} has both parts in the right semesters.`)];
  },
};

/** An exchange in the last semester (Y4S2) cannot be confirmed before the July convocation, so it delays graduation. */
export const exchangeLastSemesterRule: Rule = {
  id: 'exchange-last-semester',
  group: 'Exchange',
  description: 'An exchange in Year 4 Semester 2 delays graduation.',
  evaluate(ctx) {
    const hits = orderTerms(ctx.plan.terms).filter((t) => t.slot === 'Y4S2' && isExchangeTerm(t, ctx));
    if (hits.length === 0) return [makeResult('exchange-last-semester', 'pass', 'No exchange in the last semester.')];
    return hits.map((t) =>
      makeResult('exchange-last-semester', 'warn', `Exchange in ${where(t)} will delay your graduation: the exchange results cannot be confirmed in time, because confirmation comes after the year-end convocation in July.`, {
        termIds: [t.id],
        fixHint: 'Do the exchange in an earlier semester if you want to graduate on time.',
      }),
    );
  },
};

/**
 * Exchange eligibility. The thresholds are blank settings the student fills in; nothing is assumed. For each exchange semester,
 * what the student has BEFORE it is compared with each threshold that is set.
 */
export const exchangeEligibilityRule: Rule = {
  id: 'exchange-eligibility',
  group: 'Exchange',
  description: 'Exchange semesters meet the eligibility thresholds set in Settings.',
  evaluate(ctx) {
    const ex = ctx.settings.exchange;
    const exchangeTerms = orderTerms(ctx.plan.terms).filter((t) => isExchangeTerm(t, ctx));
    if (exchangeTerms.length === 0) return [makeResult('exchange-eligibility', 'pass', 'No exchange planned.')];
    if (ex.minCGPA === null && ex.minYearOfStudy === null && ex.minAUCompleted === null) {
      return [makeResult('exchange-eligibility', 'pass', 'No eligibility thresholds are set in Settings, so nothing is checked. Enter your school\'s figures to check them.')];
    }
    const ordered = orderTerms(ctx.plan.terms);
    const out: RuleResult[] = [];
    for (const term of exchangeTerms) {
      const before = ordered.slice(0, ordered.findIndex((t) => t.id === term.id));
      const cgpa = cgpaOf(statsForTerms(before));
      const aus = before.reduce((n, t) => n + t.modules.filter((m) => m.status === 'completed' && earnsAU(m.grade)).reduce((a, m) => a + m.au, 0), 0);
      const year = term.slot ? REGULAR_SLOTS.indexOf(term.slot) >> 1 : null;
      const yearOfStudy = year === null ? null : year + 1;
      const problems: string[] = [];
      if (ex.minCGPA !== null) {
        if (cgpa === null) problems.push(`CGPA cannot be checked yet (no graded modules before it; the minimum is ${ex.minCGPA})`);
        else if (cgpa < ex.minCGPA) problems.push(`CGPA before it is ${cgpa.toFixed(2)}, below the minimum ${ex.minCGPA}`);
      }
      if (ex.minYearOfStudy !== null && yearOfStudy !== null && yearOfStudy < ex.minYearOfStudy) problems.push(`it is in Year ${yearOfStudy}, below the minimum Year ${ex.minYearOfStudy}`);
      if (ex.minAUCompleted !== null && aus < ex.minAUCompleted) problems.push(`${aus} AU are completed before it, below the minimum ${ex.minAUCompleted}`);
      if (problems.length > 0) {
        out.push(makeResult('exchange-eligibility', 'warn', `${where(term)}: ${problems.join('; ')}.`, { termIds: [term.id], fixHint: 'Check the thresholds in Settings, or move the exchange later.' }));
      }
    }
    return out.length > 0 ? out : [makeResult('exchange-eligibility', 'pass', 'Every exchange semester meets the thresholds you set.')];
  },
};

/**
 * Limits on exchange modules counting toward specialisations, from Settings: at most N pass/fail MPEs per specialisation, at
 * most N generic MPEs in total and 1 per specialisation. The audit never counts more than the limit; this says when the plan
 * asks for more.
 */
export const exchangeLimitsRule: Rule = {
  id: 'exchange-limits',
  group: 'Exchange',
  scope: 'audit',
  description: 'Exchange MPEs counted toward specialisations stay within the limits in Settings.',
  evaluate(ctx) {
    const sp = ctx.settings.specialisation;
    const mods = ctx.derived(degreeAudit).assignment.modules.filter((m) => m.exchange && m.type === 'MPE');
    const out: RuleResult[] = [];
    const generic = mods.filter((m) => m.exchange?.generic);
    if (generic.length > sp.maxGenericMPEs) {
      out.push(makeResult('exchange-limits', 'warn', `${generic.length} generic MPEs are planned, but at most ${sp.maxGenericMPEs} can count toward a specialisation.`, { moduleIds: generic.map((m) => m.moduleId), fixHint: 'Map some of them to a specific NTU equivalent, or leave them uncounted.' }));
    }
    const perSpec = new Map<string, { pf: string[]; gen: string[] }>();
    for (const m of mods) {
      const pin = ctx.plan.specialisationOverrides[m.moduleId];
      if (!pin) continue;
      const e = perSpec.get(pin) ?? { pf: [], gen: [] };
      e.pf.push(m.moduleId);
      if (m.exchange?.generic) e.gen.push(m.moduleId);
      perSpec.set(pin, e);
    }
    for (const [spec, e] of perSpec) {
      const name = ctx.programme.specialisations.find((s) => s.id === spec)?.name ?? spec;
      if (e.pf.length > sp.maxPassFailMPEsPerSpecialisation) out.push(makeResult('exchange-limits', 'warn', `${e.pf.length} pass/fail exchange MPEs are pinned to ${name}, but at most ${sp.maxPassFailMPEsPerSpecialisation} can count toward one specialisation.`, { moduleIds: e.pf }));
      if (e.gen.length > sp.maxGenericMPEsPerSpecialisation) out.push(makeResult('exchange-limits', 'warn', `${e.gen.length} generic MPEs are pinned to ${name}, but at most ${sp.maxGenericMPEsPerSpecialisation} can count toward one specialisation.`, { moduleIds: e.gen }));
    }
    return out.length > 0 ? out : [makeResult('exchange-limits', 'pass', 'Exchange MPEs are within the specialisation limits.')];
  },
};
