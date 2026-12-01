import { REGULAR_SLOTS, type Plan, type RegularSlot, type Term } from '../model';
import { orderTerms } from '../plan/termOrder';

export interface GraduationTerm {
  termId: string;
  label: string;
  /** The slot of a regular term, or null for a special term. */
  slot: string | null;
  /**
   * True when the last semester is an exchange in the programme's last regular semester: its results cannot be confirmed before
   * the July year-end convocation, so graduation is delayed.
   */
  delayed: boolean;
}

/**
 * The semester the plan finishes in: the last term, in schedule order, that holds a module or an exchange module. Null for a
 * plan with nothing in it.
 */
export function graduationTerm(plan: Plan, lastSlot: RegularSlot = REGULAR_SLOTS[REGULAR_SLOTS.length - 1] as RegularSlot): GraduationTerm | null {
  const terms = orderTerms(plan.terms);
  const hasContent = (t: Term) => t.modules.length > 0 || plan.exchangeMappings.some((x) => x.termId === t.id);
  const last = [...terms].reverse().find(hasContent);
  if (!last) return null;
  const exchange = last.mode === 'exchange' || plan.exchangeMappings.some((x) => x.termId === last.id);
  return { termId: last.id, label: last.label, slot: last.slot ?? null, delayed: last.slot === lastSlot && exchange };
}
