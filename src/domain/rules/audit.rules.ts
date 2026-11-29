import { buildDegreeAudit, type DegreeAudit } from '../audit';
import { orderTerms } from '../plan/termOrder';
import { makeResult, type Analyser, type Rule, type RuleContext } from './Rule';

/** The degree audit of the plan, computed once per context and shared by the audit rules. */
export const degreeAudit: Analyser<DegreeAudit> = {
  key: 'degree-audit',
  compute(ctx: RuleContext) {
    return buildDegreeAudit({ plan: ctx.plan, terms: orderTerms(ctx.plan.terms), catalogue: ctx.catalogue, programme: ctx.programme, settings: ctx.settings });
  },
};

/**
 * Each bucket minimum (Core, MPE, Common Core, Professional Series, CSL, BDE) must be met by the plan. A shortfall fails,
 * including every ICC part, which can never be traded for AU elsewhere. Having MORE than a minimum is never reported.
 */
export const bucketMinimumsRule: Rule = {
  id: 'bucket-minimums',
  group: 'Degree audit',
  scope: 'audit',
  description: 'Every bucket minimum is met by the plan. More than a minimum is fine.',
  evaluate(ctx) {
    const audit = ctx.derived(degreeAudit);
    const fails = audit.unmet.filter((u) => u.kind === 'bucket');
    if (fails.length === 0) return [makeResult('bucket-minimums', 'pass', 'Every bucket minimum is met by the plan.')];
    return fails.map((u) => makeResult('bucket-minimums', 'fail', u.message, { ...(u.hint ? { fixHint: u.hint } : {}) }));
  },
};

/** MPE needs 6 courses: MPE-1 and MPE-2 at level 3 or 4, MPE-3 to MPE-6 at level 4 (so at least 4 are SC4xxx). */
export const mpeSlotsRule: Rule = {
  id: 'mpe-slots',
  group: 'MPE',
  scope: 'audit',
  description: 'All six MPE slots hold a course of an allowed level (at least four at level 4).',
  evaluate(ctx) {
    const audit = ctx.derived(degreeAudit);
    const fails = audit.unmet.filter((u) => u.kind === 'mpe-slot');
    if (fails.length === 0) return [makeResult('mpe-slots', 'pass', 'All MPE slots have a course of an allowed level, or a placeholder waiting for one.')];
    return fails.map((u) => makeResult('mpe-slots', 'fail', u.message, { ...(u.hint ? { fixHint: u.hint } : {}) }));
  },
};

/** Things worth a look that do not stop graduation: empty placeholders, MPEs that cannot count yet, an unspecified ICC part. */
export const auditSuggestionsRule: Rule = {
  id: 'audit-suggestions',
  group: 'Degree audit',
  scope: 'audit',
  description: 'Suggestions only: placeholders to fill and modules that do not count yet.',
  evaluate(ctx) {
    const audit = ctx.derived(degreeAudit);
    const soft = audit.unmet.filter((u) => !u.hard);
    if (soft.length === 0) return [makeResult('audit-suggestions', 'pass', 'Nothing to suggest.')];
    return soft.map((u) => makeResult('audit-suggestions', 'warn', u.message, { moduleIds: u.moduleIds, ...(u.hint ? { fixHint: u.hint } : {}) }));
  },
};

/** A specialisation pin must name a specialisation the module is actually listed in. */
export const specialisationPinsRule: Rule = {
  id: 'specialisation-pins',
  group: 'Specialisation',
  scope: 'audit',
  description: 'Courses pinned to a specialisation are on that specialisation\'s list.',
  evaluate(ctx) {
    const audit = ctx.derived(degreeAudit);
    if (audit.invalidPins.length === 0) return [makeResult('specialisation-pins', 'pass', 'Every specialisation pin is valid.')];
    return audit.invalidPins.map((p) =>
      makeResult('specialisation-pins', 'warn', `${p.code} is pinned to "${p.specId}" but is not on that specialisation's list, so the pin is ignored.`, {
        moduleIds: [p.moduleId],
        fixHint: 'Clear the pin or pick a specialisation the course is listed in.',
      }),
    );
  },
};
