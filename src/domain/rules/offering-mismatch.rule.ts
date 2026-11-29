import { offeredIn, semesterOfSlot } from '../plan/offering';
import { makeResult, type Rule, type RuleResult } from './Rule';

const ID = 'offering-mismatch';

/**
 * Flags a planned module whose catalogue entry says it is not offered in that semester, or whose offering is TBC. Both are
 * warnings: offerings in the sheet are indicative, and a warning never stops the student planning or graduating. Completed modules
 * are history and are not checked.
 */
export const offeringMismatchRule: Rule = {
  id: ID,
  group: 'Offering',
  description: 'Planned modules are offered in the semester they are planned in.',
  evaluate(ctx) {
    const results: RuleResult[] = [];
    for (const term of ctx.plan.terms) {
      if (term.kind !== 'regular' || !term.slot) continue; // special terms have no S1/S2 offering to check
      const sem = semesterOfSlot(term.slot);
      for (const m of term.modules) {
        if (m.status !== 'planned' || !m.code.trim()) continue;
        const def = ctx.catalogue.get(m.code.trim().toUpperCase());
        if (!def) continue;
        const flag = offeredIn(def.offering, sem);
        if (flag === 'no') {
          results.push(
            makeResult(ID, 'warn', `${m.code} is not offered in semester ${sem} (planned in ${term.label}).`, {
              moduleIds: [m.id],
              termIds: [term.id],
              fixHint: `Move it to a semester ${sem === 1 ? 2 : 1} term.`,
            }),
          );
        } else if (flag === 'tbc') {
          results.push(
            makeResult(ID, 'warn', `${m.code}: whether it is offered in semester ${sem} is still TBC (planned in ${term.label}).`, {
              moduleIds: [m.id],
              termIds: [term.id],
              fixHint: 'Check the latest offering before relying on this plan.',
            }),
          );
        }
      }
    }
    if (results.length === 0) results.push(makeResult(ID, 'pass', 'No planned module sits in a semester it is not offered in.'));
    return results;
  },
};
