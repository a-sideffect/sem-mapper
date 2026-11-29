import { termLoad } from '../plan/load';
import { makeResult, type Rule, type RuleResult } from './Rule';

const ID = 'term-au-load';

/** A term above its AU cap is a warning, unless an overload was approved; then the approved cap applies. Never blocks. */
export const termAuLoadRule: Rule = {
  id: ID,
  group: 'AU load',
  description: 'Each term stays within its AU cap, or within the cap approved for an overload.',
  evaluate(ctx) {
    const results: RuleResult[] = [];
    for (const term of ctx.plan.terms) {
      const load = termLoad(term, ctx.settings);
      const where = `${term.label}${term.slot ? ` (${term.slot})` : ''}`;
      if (load.status === 'over') {
        results.push(
          makeResult(ID, 'warn', `${where} has ${load.totalAU} AU, above the ${load.baseCap} AU limit.`, {
            termIds: [term.id],
            fixHint: 'Move a module to another term, or tick "Overload approved" for this term once it has been approved.',
          }),
        );
      } else if (load.status === 'over-approved') {
        results.push(
          makeResult(ID, 'warn', `${where} has ${load.totalAU} AU, above the ${load.effectiveCap} AU approved for this overload.`, {
            termIds: [term.id],
            fixHint: 'Move a module out of this term, or raise the approved cap if it was raised.',
          }),
        );
      } else if (load.status === 'approved-no-cap') {
        results.push(
          makeResult(ID, 'warn', `${where} has ${load.totalAU} AU and an overload is approved, but no approved cap is entered.`, {
            termIds: [term.id],
            fixHint: 'Enter the approved cap for this term so the load can be checked.',
          }),
        );
      }
    }
    if (results.length === 0) results.push(makeResult(ID, 'pass', 'Every term is within its AU limit.'));
    return results;
  },
};
