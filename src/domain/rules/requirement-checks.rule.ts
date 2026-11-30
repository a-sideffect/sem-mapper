import type { DegreeAudit } from '../audit';
import { createDefaultTemplateRegistry } from '../requirements/registrations';
import { ruleParams } from '../requirements/resolve';
import type { CourseFact, RequirementContext } from '../requirements/types';
import { degreeAudit } from './audit.rules';
import { requirementFacts } from './facts';
import { makeResult, type Rule } from './Rule';

const registry = createDefaultTemplateRegistry();

/**
 * Templates that have their own rule and presentation (bucket minimums, MPE slots, specialisations, internship, CSL, final year
 * project, honours). Every other requirement is checked here, so a new template or a requirement such as alternativePaths needs
 * no new rule to show up in the Graduation Check.
 */
const HANDLED_ELSEWHERE = new Set(['minAU', 'minCount', 'slotCount', 'spill', 'award', 'termConstraint', 'honoursBand', 'distinction']);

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

/** Every requirement of the programme that no dedicated rule covers, run through the template registry. */
export const requirementChecksRule: Rule = {
  id: 'requirement-checks',
  group: 'Requirements',
  scope: 'audit',
  description: 'The programme\'s other requirements (a choice of paths, a pick from a list, or a kind this app does not know) are met.',
  evaluate(ctx) {
    const rp = ruleParams(ctx.programme, ctx.settings);
    const instances = rp.requirements.filter((r) => !HANDLED_ELSEWHERE.has(r.template));
    if (instances.length === 0) return [makeResult('requirement-checks', 'pass', 'The programme has no other requirements to check.')];
    const facts = factsFromAudit(ctx.derived(degreeAudit), ctx.derived(requirementFacts));
    return registry.evaluateAll(facts, instances).map((o) =>
      makeResult('requirement-checks', o.severity, o.message, { moduleIds: o.courseIds, ...(o.fixHint ? { fixHint: o.fixHint } : {}) }),
    );
  },
};
