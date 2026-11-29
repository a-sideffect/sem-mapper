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

/** MPE needs 6 courses with at least four at SC4xxx. The MPE-1..6 labels are only a guide: MPE-1 and MPE-2 may be level 3. */
export const mpeSlotsRule: Rule = {
  id: 'mpe-slots',
  group: 'MPE',
  scope: 'audit',
  description: 'The minimum number of MPE courses is planned, at least four of them SC4xxx (MPE-1 and MPE-2 are only a guide).',
  evaluate(ctx) {
    const audit = ctx.derived(degreeAudit);
    const fails = audit.unmet.filter((u) => u.kind === 'mpe-slot');
    if (fails.length === 0) return [makeResult('mpe-slots', 'pass', 'Enough MPE courses are planned, or placeholders are waiting for them.')];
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

/**
 * Specialisations are optional, so this only warns: when the student chose to aim for one the plan cannot award, or chose more
 * than can be awarded. The automatic suggestion is never held against the student.
 */
export const specialisationTargetsRule: Rule = {
  id: 'specialisation-targets',
  group: 'Specialisation',
  scope: 'audit',
  description: 'The specialisations the student chose to aim for can be awarded by the plan.',
  evaluate(ctx) {
    const audit = ctx.derived(degreeAudit);
    const results = audit.specs
      .filter((s) => s.chosenShort)
      .map((s) =>
        makeResult(
          'specialisation-targets',
          'warn',
          s.standing.needCourses > 0 || s.standing.needAU > 0
            ? `You are aiming for ${s.name}, but the plan has ${s.standing.count} of ${ctx.settings.specialisation.minCourses} courses and ${s.standing.au} of ${ctx.settings.specialisation.minAU} AU for it.`
            : `You are aiming for ${s.name}, but its courses are also needed by another specialisation you chose, so both cannot be awarded.`,
          { fixHint: 'Plan more courses from its list, or change which specialisations you are aiming for.' },
        ),
      );
    if (audit.chosenOverLimit) {
      results.push(makeResult('specialisation-targets', 'warn', `You chose ${audit.chosen.length} specialisations, but at most ${ctx.settings.specialisation.maxAwarded} can be awarded.`, { fixHint: 'Pick the ones you want most.' }));
    }
    return results.length > 0 ? results : [makeResult('specialisation-targets', 'pass', audit.chosen.length === 0 ? 'No specialisation chosen yet (the audit only suggests).' : 'Every specialisation you chose can be awarded by the plan.')];
  },
};
