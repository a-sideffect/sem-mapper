import { REGULAR_SLOTS, type RegularSlot, type Term } from '../model';

/**
 * Terms in schedule order: regular terms by slot (Y1S1 first), each special term directly after the term it
 * is anchored to (`afterTermId`), wherever that term ends up. Pure; returns a new array.
 */
export function orderTerms(terms: readonly Term[]): Term[] {
  const regular = terms
    .filter((t) => t.kind === 'regular')
    .sort((a, b) => REGULAR_SLOTS.indexOf(a.slot as RegularSlot) - REGULAR_SLOTS.indexOf(b.slot as RegularSlot));
  const anchored = new Map<string, Term[]>();
  const loose: Term[] = [];
  for (const t of terms) {
    if (t.kind !== 'special') continue;
    if (t.afterTermId) anchored.set(t.afterTermId, [...(anchored.get(t.afterTermId) ?? []), t]);
    else loose.push(t);
  }
  const out: Term[] = [];
  const emitted = new Set<string>();
  const emit = (t: Term) => {
    if (emitted.has(t.id)) return;
    emitted.add(t.id);
    out.push(t);
    for (const sp of anchored.get(t.id) ?? []) emit(sp);
  };
  loose.forEach(emit);
  regular.forEach(emit);
  // A special term whose anchor no longer exists is kept, at the end, rather than lost.
  for (const t of terms) emit(t);
  return out;
}
