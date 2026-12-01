import { earnsAU } from '../audit/courses';
import { exchangeBlock } from '../exchange/barred';
import { cgpaOf, statsForTerms } from '../gpa';
import { REGULAR_SLOTS, type ModuleDef, type PlanModule, type Term } from '../model';
import { lastRegularSlot } from '../plan/template';
import { orderTerms } from '../plan/termOrder';
import { degreeAudit } from './audit.rules';
import { ruleParams } from '../requirements/resolve';
import { ruleResultsFor } from './facts';
import { makeResult, type Rule, type RuleContext, type RuleResult } from './Rule';

/** An exchange semester: marked as one, or holding host modules. */
export const isExchangeTerm = (term: Term, ctx: RuleContext): boolean => term.mode === 'exchange' || ctx.plan.exchangeMappings.some((m) => m.termId === term.id);

const where = (t: Term) => `${t.label}${t.slot ? ` (${t.slot})` : ''}`;

const instanceOf = (ctx: RuleContext, id: string | undefined) => (id === undefined ? undefined : ruleParams(ctx.programme, ctx.settings).requirements.find((r) => r.id === id));

/**
 * The professional internship is letter-graded, may sit in a regular or special term, and that term holds ONLY the internship.
 * The code, grading and allowed terms come from the programme's "exclusive term" requirement; nothing blocks, these are warnings.
 */
export const internshipTermRule: Rule = {
  id: 'internship-term',
  group: 'Internship',
  description: 'The internship is letter-graded and its semester holds only the internship.',
  evaluate(ctx) {
    const rp = ruleParams(ctx.programme, ctx.settings);
    return ruleResultsFor(ctx, 'internship-term', instanceOf(ctx, rp.internship?.instanceId), 'The programme has no internship requirement.');
  },
};

/**
 * Multi-part community service (CSL): two parts in consecutive REGULAR semesters (special terms in between are skipped), with all
 * the AU counted in the part the programme setting names (default part 2). Neither part can be in an internship or exchange semester.
 */
export const cslPartsRule: Rule = {
  id: 'csl-parts',
  group: 'CSL',
  description: 'CSL has two parts in consecutive regular semesters, with its AU in the counted part, outside internship and exchange semesters.',
  evaluate(ctx) {
    const rp = ruleParams(ctx.programme, ctx.settings);
    return ruleResultsFor(ctx, 'csl-parts', instanceOf(ctx, rp.csl?.instanceId), 'The programme has no CSL requirement.');
  },
};

/** The final year project: its parts are in the semesters the programme gives, with the AU it gives. */
export const fypPartsRule: Rule = {
  id: 'fyp-parts',
  group: 'FYP',
  description: 'The final year project has all its parts, in the semesters the programme gives.',
  evaluate(ctx) {
    const rp = ruleParams(ctx.programme, ctx.settings);
    return ruleResultsFor(ctx, 'fyp-parts', instanceOf(ctx, rp.fyp?.instanceId), 'The programme has no final year project requirement.');
  },
};

/** An exchange in the programme's last regular semester cannot be confirmed before the July convocation, so it delays graduation. */
export const exchangeLastSemesterRule: Rule = {
  id: 'exchange-last-semester',
  group: 'Exchange',
  description: 'An exchange in the last semester of the programme delays graduation.',
  evaluate(ctx) {
    const last = lastRegularSlot(ctx.programme);
    const hits = orderTerms(ctx.plan.terms).filter((t) => t.slot === last && isExchangeTerm(t, ctx));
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
 * Modules the programme says cannot be done on exchange (its "no-exchange" requirement): one planned in an exchange semester, or an
 * exchange module mapped to one of them. Warnings only.
 */
export const exchangeAllowedRule: Rule = {
  id: 'exchange-allowed',
  group: 'Exchange',
  description: 'Nothing that cannot be done on exchange is planned in an exchange semester or mapped from an exchange module.',
  evaluate(ctx) {
    const rp = ruleParams(ctx.programme, ctx.settings);
    if (!rp.noExchange) return [makeResult('exchange-allowed', 'pass', 'The programme names nothing that cannot be done on exchange.')];
    const out: RuleResult[] = ruleResultsFor(ctx, 'exchange-allowed', instanceOf(ctx, rp.noExchange.instanceId), '').filter((r) => r.severity !== 'pass');
    for (const m of ctx.plan.exchangeMappings) {
      const b = exchangeBlock(ctx.programme, ctx.settings, m.target, ctx.catalogue);
      if (!b.blocked) continue;
      const term = ctx.plan.terms.find((t) => t.id === m.termId);
      out.push(makeResult('exchange-allowed', 'warn', `${m.hostCode}${term ? ` (in ${term.label})` : ''} is mapped to something that cannot be done on exchange: ${b.reason}`, { moduleIds: [m.id], termIds: term ? [term.id] : [], fixHint: 'Map it to an NTU module or a bucket that can be done on exchange, or take the NTU module at NTU.' }));
    }
    return out.length > 0 ? out : [makeResult('exchange-allowed', 'pass', 'Nothing that cannot be done on exchange is planned or mapped.')];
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
    const sp = ctx.derived(degreeAudit).specRules;
    const mods = ctx.derived(degreeAudit).assignment.modules.filter((m) => m.exchange && m.type === 'MPE');
    const out: RuleResult[] = [];
    const generic = mods.filter((m) => m.exchange?.generic);
    if (sp.maxGenericTotal !== undefined && generic.length > sp.maxGenericTotal) {
      out.push(makeResult('exchange-limits', 'warn', `${generic.length} generic MPEs are planned, but at most ${sp.maxGenericTotal} can count toward a specialisation.`, { moduleIds: generic.map((m) => m.moduleId), fixHint: 'Map some of them to a specific NTU equivalent, or leave them uncounted.' }));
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
      if (sp.maxPassFailPerSpec !== undefined && e.pf.length > sp.maxPassFailPerSpec) out.push(makeResult('exchange-limits', 'warn', `${e.pf.length} pass/fail exchange MPEs are pinned to ${name}, but at most ${sp.maxPassFailPerSpec} can count toward one specialisation.`, { moduleIds: e.pf }));
      if (sp.maxGenericPerSpec !== undefined && e.gen.length > sp.maxGenericPerSpec) out.push(makeResult('exchange-limits', 'warn', `${e.gen.length} generic MPEs are pinned to ${name}, but at most ${sp.maxGenericPerSpec} can count toward one specialisation.`, { moduleIds: e.gen }));
    }
    return out.length > 0 ? out : [makeResult('exchange-limits', 'pass', 'Exchange MPEs are within the specialisation limits.')];
  },
};
