import type { DegreeAudit } from '../audit';
import { createDefaultTemplateRegistry } from '../requirements/registrations';
import { ruleParams, type RuleParams } from '../requirements/resolve';
import type { CourseFact, RequirementContext, RequirementInstance, RequirementOutcome } from '../requirements/types';
import { degreeAudit } from './audit.rules';
import { requirementFacts } from './facts';
import { makeResult, type Analyser, type Rule } from './Rule';

const registry = createDefaultTemplateRegistry();

/**
 * Templates that have their own rule and presentation (bucket minimums, specialisations, internship, CSL, final year project,
 * honours) and the spill into BDE, which the audit applies itself. Every other requirement is checked here, so a new template
 * or a requirement such as alternativePaths needs no new rule to show up in the Graduation Check.
 */
const HANDLED_ELSEWHERE = new Set(['minAU', 'spill', 'award', 'termConstraint', 'honoursBand', 'distinction']);

/**
 * Whether a dedicated rule already covers this requirement. The MPE places rule covers the number of courses and the level rule of
 * the bucket that has MPE places. A count or a pattern requirement on any other bucket, or on an MPE bucket with no places, is
 * checked here like any other requirement.
 */
export function coveredElsewhere(r: RequirementInstance, rp: RuleParams): boolean {
  if (HANDLED_ELSEWHERE.has(r.template)) return true;
  const sr = rp.slotRule;
  return sr !== null && (r.id === sr.countInstanceId || sr.levels.some((l) => l.instanceId === r.id));
}

/** The requirement facts as the audit counts them: each module in the bucket the audit put it in, after the spill. */
export function factsFromAudit(audit: DegreeAudit, base: RequirementContext): RequirementContext {
  const byId = new Map(base.courses.map((c) => [c.id, c] as const));
  const courses: CourseFact[] = audit.assignment.modules.map((m) => {
    const known = byId.get(m.moduleId);
    return {
      gradingType: 'letter',
      termKind: 'regular',
      termMode: 'normal',
      regularIndex: null,
      ...known,
      id: m.moduleId,
      code: m.code,
      title: m.title,
      au: m.au,
      bucketId: m.bucketId,
      state: m.state,
      termId: m.termId,
      ...(m.exchange ? { passFail: true } : {}),
      ...(m.how === 'mpe-spill' ? { spilledFrom: audit.rules.slotRule?.bucketId ?? '' } : {}),
    };
  });
  return { ...base, courses };
}

/** The outcomes of every requirement no dedicated rule covers, in order, with each template's own detail (the paths of a choice, ...). */
export const requirementOutcomes: Analyser<RequirementOutcome[]> = {
  key: 'requirement-outcomes',
  compute(ctx) {
    const rp = ruleParams(ctx.programme, ctx.settings);
    const instances = rp.requirements.filter((r) => !coveredElsewhere(r, rp));
    if (instances.length === 0) return [];
    return registry.evaluateAll(factsFromAudit(ctx.derived(degreeAudit), ctx.derived(requirementFacts)), instances);
  },
};

/** Every requirement of the programme that no dedicated rule covers, run through the template registry. */
export const requirementChecksRule: Rule = {
  id: 'requirement-checks',
  group: 'Requirements',
  scope: 'audit',
  description: 'The programme\'s other requirements (a choice of paths, a pick from a list, or a kind this app does not know) are met.',
  evaluate(ctx) {
    const outcomes = ctx.derived(requirementOutcomes);
    if (outcomes.length === 0) return [makeResult('requirement-checks', 'pass', 'The programme has no other requirements to check.')];
    return outcomes.map((o) =>
      makeResult('requirement-checks', o.severity, o.message, { moduleIds: o.courseIds, ...(o.fixHint ? { fixHint: o.fixHint } : {}) }),
    );
  },
};
