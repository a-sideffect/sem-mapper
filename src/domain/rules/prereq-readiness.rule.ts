import { withExchangeModules } from '../exchange/effective';
import { orderTerms } from '../plan/termOrder';
import { evaluatePrereq, parsePrereq, type PrereqEvaluation } from '../prereq';
import { makeResult, type Analyser, type Rule, type RuleContext, type RuleResult } from './Rule';

const ID = 'prereq-readiness';

export interface ModuleReadiness {
  moduleId: string;
  code: string;
  termId: string;
  evaluation: PrereqEvaluation;
}

/**
 * The prerequisite check of every PLANNED module the catalogue knows, by plan module id. Shared by the rule below and by
 * the planner's badges, so both always agree.
 */
export const prereqReadiness: Analyser<Map<string, ModuleReadiness>> = {
  key: 'prereq-readiness',
  compute(ctx: RuleContext) {
    // An approved exchange module that is equivalent to an NTU module counts as having taken that module.
    const ex = withExchangeModules(orderTerms(ctx.plan.terms), ctx.plan, ctx.catalogue);
    const terms = ex.terms;
    const known = new Set<string>(ctx.catalogue.keys());
    const out = new Map<string, ModuleReadiness>();
    terms.forEach((term, termIndex) => {
      for (const m of term.modules) {
        if (m.status !== 'planned' || !m.code.trim() || ex.info.has(m.id)) continue; // exchange hosts have no NTU prerequisites to check
        const def = ctx.catalogue.get(m.code.trim().toUpperCase());
        if (!def) continue; // nothing is known about this module's prerequisites
        out.set(m.id, {
          moduleId: m.id,
          code: m.code,
          termId: term.id,
          evaluation: evaluatePrereq(parsePrereq(def.prereq.raw), termIndex, { terms, known }),
        });
      }
    });
    return out;
  },
};

/**
 * Prerequisites only warn: a module can always be placed anywhere. Not met and cannot-be-checked are both warnings,
 * worded differently.
 */
export const prereqReadinessRule: Rule = {
  id: ID,
  group: 'Prerequisites',
  description: 'Planned modules have their prerequisites in an earlier semester (co-requisites: the same semester or earlier).',
  evaluate(ctx) {
    const results: RuleResult[] = [];
    const termLabel = new Map(ctx.plan.terms.map((t) => [t.id, t.label]));
    for (const r of ctx.derived(prereqReadiness).values()) {
      if (r.evaluation.status === 'met') continue;
      const unmet = r.evaluation.status === 'unmet';
      const where = termLabel.get(r.termId) ?? '';
      results.push(
        makeResult(
          ID,
          'warn',
          unmet ? `${r.code} in ${where}: prerequisites are not met.` : `${r.code} in ${where}: some prerequisites cannot be checked.`,
          {
            moduleIds: [r.moduleId],
            termIds: [r.termId],
            fixHint: unmet ? 'Open the module\'s prerequisites to see what is missing, then move a module or add the missing one.' : 'Open the module\'s prerequisites and check the unchecked parts by hand.',
          },
        ),
      );
    }
    if (results.length === 0) results.push(makeResult(ID, 'pass', 'Every planned module has its prerequisites in place.'));
    return results;
  },
};
