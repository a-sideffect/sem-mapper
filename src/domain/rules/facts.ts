import { assignBuckets, leafBucketIds } from '../audit';
import type { BucketDef } from '../model';
import { orderTerms } from '../plan/termOrder';
import { createDefaultTemplateRegistry } from '../requirements/registrations';
import { ruleParams } from '../requirements/resolve';
import type { CourseFact, RequirementContext, RequirementInstance, RequirementOutcome, RequirementIssue, TermFact } from '../requirements/types';
import { makeResult, type Analyser, type RuleContext, type RuleResult } from './Rule';

function leavesUnder(buckets: readonly BucketDef[], id: string): string[] {
  for (const b of buckets) {
    if (b.id === id) return leafBucketIds([b]);
    const hit = b.children ? leavesUnder(b.children, id) : [];
    if (hit.length > 0) return hit;
  }
  return [];
}

/**
 * The plan as requirement facts: every module and every semester, each module with the bucket the audit puts it in. Computed
 * once per rule context. Exchange host modules are not courses here; a semester only lists their codes.
 */
export const requirementFacts: Analyser<RequirementContext> = {
  key: 'requirement-facts',
  compute(ctx: RuleContext): RequirementContext {
    const terms = orderTerms(ctx.plan.terms);
    const rp = ruleParams(ctx.programme, ctx.settings);
    const internshipCode = rp.internship?.code.trim().toUpperCase() ?? null;
    const assignment = assignBuckets({ terms, catalogue: ctx.catalogue, programme: ctx.programme, bucketOverrides: ctx.plan.bucketOverrides });
    const bucketOf = new Map(assignment.modules.map((m) => [m.moduleId, m.bucketId] as const));
    const regularIndex = new Map(terms.filter((t) => t.kind === 'regular').map((t, i) => [t.id, i] as const));

    const termFacts: TermFact[] = terms.map((t) => {
      const hosts = ctx.plan.exchangeMappings.filter((m) => m.termId === t.id);
      return {
        id: t.id,
        kind: t.kind,
        mode: t.mode,
        label: t.label,
        ...(t.slot ? { slot: t.slot } : {}),
        regularIndex: regularIndex.get(t.id) ?? null,
        hostCodes: hosts.map((h) => h.hostCode),
        isExchange: t.mode === 'exchange' || hosts.length > 0,
        isInternship: t.mode === 'internship' || (internshipCode !== null && t.modules.some((m) => m.code.trim().toUpperCase() === internshipCode)),
      };
    });
    const courses: CourseFact[] = terms.flatMap((t) =>
      t.modules.map((m): CourseFact => ({
        id: m.id,
        code: m.code,
        title: m.title,
        au: m.au,
        bucketId: bucketOf.get(m.id) ?? null,
        state: m.status === 'completed' ? 'earned' : 'planned',
        gradingType: m.gradingType,
        ...((m.grade ?? m.expectedGrade) !== undefined ? { grade: (m.grade ?? m.expectedGrade) as NonNullable<typeof m.grade> } : {}),
        ...(m.part !== undefined ? { part: m.part } : {}),
        termId: t.id,
        termKind: t.kind,
        termMode: t.mode,
        ...(t.slot ? { slot: t.slot } : {}),
        regularIndex: regularIndex.get(t.id) ?? null,
      })),
    );
    return {
      courses,
      terms: termFacts,
      cgpa: null,
      leavesOf: (id) => (id === '*' ? leafBucketIds(ctx.programme.buckets) : leavesUnder(ctx.programme.buckets, id)),
    };
  },
};

const registry = createDefaultTemplateRegistry();

/**
 * Runs one requirement instance through the template registry and turns its result into rule results: a template that reports
 * several things (`detail.issues`) gives one result per issue; otherwise one result from the outcome.
 */
export function ruleResultsFor(ctx: RuleContext, ruleId: string, instance: RequirementInstance | undefined, whenMissing: string): RuleResult[] {
  if (!instance) return [makeResult(ruleId, 'pass', whenMissing)];
  const outcome: RequirementOutcome = registry.evaluateAll(ctx.derived(requirementFacts), [instance])[0] as RequirementOutcome;
  const issues = (outcome.detail?.issues ?? []) as RequirementIssue[];
  if (issues.length === 0) return [makeResult(ruleId, outcome.severity, outcome.message, { moduleIds: outcome.courseIds })];
  return issues.map((i) => makeResult(ruleId, i.severity, i.message, { moduleIds: i.courseIds, termIds: i.termIds, ...(i.fixHint ? { fixHint: i.fixHint } : {}) }));
}
