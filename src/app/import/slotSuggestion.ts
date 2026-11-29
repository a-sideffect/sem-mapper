import { REGULAR_SLOTS, isRegularSlot, type RegularSlot } from '../../domain/model';

/**
 * Suggests which term slot (Y1S1..Y4S2, or a Special Term) each imported semester belongs in.
 * Pure. The student can always override every suggestion, so this only has to be a good first guess,
 * and it always explains itself.
 *
 * Order of evidence, strongest first:
 *   1. a choice the student already made                    ('assigned')
 *   2. a slot spelled out in the name: "Year 2 Semester 1", "Y2S1", "Y2 Sem 1"   ('name')
 *   3. an academic-year label plus a semester number: "AY24/25 Sem 2" -> year counted from the earliest AY ('ay')
 *   4. a semester number ("Sem 1", "Semester 2", "S2", "1st sem") that continues the sequence of the
 *      neighbouring semesters already placed                                      ('sequence')
 *   5. next free slot by position                                                  ('position')
 *   "Special Term" style names become special terms ('special').
 */

export type SlotChoice = RegularSlot | 'special';
export type SlotHow = 'assigned' | 'name' | 'ay' | 'sequence' | 'position' | 'special';

export interface SlotSuggestion {
  choice: SlotChoice;
  how: SlotHow;
  /** One sentence the UI shows next to the suggestion. */
  reason: string;
  /** True when the evidence was explicit (a choice or a slot written in the name), false when guessed. */
  certain: boolean;
  /** Set when the name pointed at a slot that another semester already holds. */
  conflict?: string;
  /** True when a Special Term was chosen only because no regular slot was left. */
  exhausted?: boolean;
}

export interface SemesterLabel {
  id: string;
  name: string;
}

interface Hints {
  year: number | null;
  sem: 1 | 2 | null;
  ay: number | null; // starting calendar year of an "AY24/25" label
  special: boolean;
}

const FULL_RE = /\b(?:year|yr|y)\s*([1-4])\s*[,\-–]?\s*(?:semester|sem|s)\s*([12])\b/i;
const YEAR_RE = /\b(?:year|yr|y)\s*([1-4])\b/i;
const SEM_RE = /\b(?:semester|sem|s)\s*([12])\b/i;
const ORDINAL_SEM_RE = /\b([12])\s*(?:st|nd)\s*(?:semester|sem)\b/i;
const AY_RE = /\bAY\s*'?(\d{4}|\d{2})\b/i;
const YEARSPAN_RE = /\b(20\d{2})\s*[/\-–]\s*(?:\d{4}|\d{2})\b/;
const SPECIAL_RE = /special|\bST\s*[12]\b/i;

function fullYear(n: string): number {
  return n.length === 2 ? 2000 + Number(n) : Number(n);
}

export function readHints(name: string): Hints {
  const full = FULL_RE.exec(name);
  const yearOnly = full ? null : YEAR_RE.exec(name);
  const semMatch = full ?? SEM_RE.exec(name) ?? ORDINAL_SEM_RE.exec(name);
  const ayMatch = AY_RE.exec(name) ?? YEARSPAN_RE.exec(name);
  return {
    year: full ? Number(full[1]) : yearOnly ? Number(yearOnly[1]) : null,
    sem: semMatch ? (Number(semMatch[full ? 2 : 1]) as 1 | 2) : null,
    ay: ayMatch ? fullYear(ayMatch[1] as string) : null,
    special: SPECIAL_RE.test(name),
  };
}

const slotYear = (s: RegularSlot) => Number(s[1]);
const slotSem = (s: RegularSlot) => Number(s[3]);
const slotName = (s: RegularSlot) => `Year ${slotYear(s)} Semester ${slotSem(s)}`;

/**
 * @param semesters in file order
 * @param assigned choices the student has already made, by semester id
 */
export function suggestSlots(
  semesters: readonly SemesterLabel[],
  assigned: Readonly<Record<string, SlotChoice>> = {},
  /** Slots that are already in use elsewhere (for example by terms already in the plan). Never suggested. */
  reserved: readonly RegularSlot[] = [],
): Map<string, SlotSuggestion> {
  const hints = new Map(semesters.map((s) => [s.id, readHints(s.name)]));
  const result = new Map<string, SlotSuggestion>();
  const taken = new Set<RegularSlot>(reserved);
  const conflicts = new Map<string, string>();

  const claim = (id: string, slot: RegularSlot, how: SlotHow, reason: string, certain: boolean) => {
    taken.add(slot);
    const conflict = conflicts.get(id);
    result.set(id, { choice: slot, how, reason, certain, ...(conflict ? { conflict } : {}) });
  };

  // 1. Choices the student already made.
  for (const s of semesters) {
    const a = assigned[s.id];
    if (a === 'special') {
      result.set(s.id, { choice: 'special', how: 'assigned', reason: 'You chose Special Term.', certain: true });
    } else if (a && isRegularSlot(a) && !taken.has(a)) {
      claim(s.id, a, 'assigned', `You chose ${a}.`, true);
    }
  }

  // 2. A full slot written in the name.
  for (const s of semesters) {
    if (result.has(s.id)) continue;
    const h = hints.get(s.id) as Hints;
    if (h.year !== null && h.sem !== null) {
      const slot = `Y${h.year}S${h.sem}`;
      if (!isRegularSlot(slot)) continue;
      if (taken.has(slot)) conflicts.set(s.id, `"${s.name}" names ${slot}, which another semester already uses.`);
      else claim(s.id, slot, 'name', `The name says ${slotName(slot)}.`, true);
    }
  }

  // Special-term names (that did not also name a slot).
  for (const s of semesters) {
    if (result.has(s.id)) continue;
    if ((hints.get(s.id) as Hints).special) {
      result.set(s.id, { choice: 'special', how: 'special', reason: 'The name says Special Term.', certain: true });
    }
  }

  // 3. Academic-year label + semester number: count years from the earliest AY in the file.
  const ayValues = [...hints.values()].map((h) => h.ay).filter((v): v is number => v !== null);
  const firstAY = ayValues.length ? Math.min(...ayValues) : null;
  // If ANY of these would land on a slot that is already taken, the academic-year mapping disagrees with what is
  // known elsewhere, so it is not used for any of them (they fall through to the sequence rules instead).
  const ayCandidates: { s: SemesterLabel; slot: RegularSlot; ay: number; sem: number; year: number }[] = [];
  for (const s of semesters) {
    if (result.has(s.id)) continue;
    const h = hints.get(s.id) as Hints;
    if (h.ay === null || h.sem === null || firstAY === null) continue;
    const slot = `Y${h.ay - firstAY + 1}S${h.sem}`;
    if (isRegularSlot(slot)) ayCandidates.push({ s, slot, ay: h.ay, sem: h.sem, year: h.ay - firstAY + 1 });
  }
  const ayConsistent = ayCandidates.every((c) => !taken.has(c.slot)) && new Set(ayCandidates.map((c) => c.slot)).size === ayCandidates.length;
  if (ayConsistent) {
    for (const c of ayCandidates) {
      claim(
        c.s.id,
        c.slot,
        'ay',
        `Academic year ${c.ay}/${String(c.ay + 1).slice(2)} is year ${c.year} counting from the earliest year in the file, semester ${c.sem}.`,
        false,
      );
    }
  }

  // 4 and 5. Everything left, in file order, continuing the sequence of what is already placed.
  // Semesters before the first placed one are deferred and placed afterwards, working backwards from it, so
  // "Sem 1" followed by "Year 2 Semester 2" lands right before it (Y2S1) rather than in Year 1.
  const deferred: number[] = [];
  const place = (i: number, backwards: boolean): void => {
    const s = semesters[i] as SemesterLabel;
    if (result.has(s.id)) return;
    const h = hints.get(s.id) as Hints;

    const neighbour = (step: 1 | -1): RegularSlot | null => {
      for (let j = i + step; j >= 0 && j < semesters.length; j += step) {
        const r = result.get((semesters[j] as SemesterLabel).id);
        if (r && r.choice !== 'special') return r.choice;
      }
      return null;
    };
    const prev = neighbour(-1);
    const next = neighbour(1);
    const lower = prev ? REGULAR_SLOTS.indexOf(prev) + 1 : 0;
    const upper = next ? REGULAR_SLOTS.indexOf(next) : REGULAR_SLOTS.length;

    if (!backwards && prev === null && next !== null) {
      deferred.push(i);
      return;
    }

    const matches = (slot: RegularSlot) =>
      (h.sem === null || slotSem(slot) === h.sem) && (h.year === null || slotYear(slot) === h.year);
    const firstFree = (from: number, to: number, ok: (s: RegularSlot) => boolean, descending = backwards): RegularSlot | null => {
      if (descending) {
        for (let k = to - 1; k >= from; k--) {
          const slot = REGULAR_SLOTS[k] as RegularSlot;
          if (!taken.has(slot) && ok(slot)) return slot;
        }
        return null;
      }
      for (let k = from; k < to; k++) {
        const slot = REGULAR_SLOTS[k] as RegularSlot;
        if (!taken.has(slot) && ok(slot)) return slot;
      }
      return null;
    };

    const hasHint = h.sem !== null || h.year !== null;
    if (hasHint) {
      const slot = firstFree(lower, upper, matches);
      if (slot) {
        const what = h.sem !== null ? `semester ${h.sem}` : `year ${h.year}`;
        const where = prev ? `follows ${prev}` : next ? `comes before ${next}` : 'is the first one placed';
        claim(s.id, slot, 'sequence', `The name says ${what}; it ${where}, so ${slotName(slot)} (${slot}).`, false);
        return;
      }
    }
    const slot = firstFree(lower, upper, () => true) ?? firstFree(0, REGULAR_SLOTS.length, () => true, false);
    if (slot) {
      claim(
        s.id,
        slot,
        'position',
        prev
          ? `No semester or year in the name; next free slot after ${prev}.`
          : next
            ? `No semester or year in the name; free slot before ${next}.`
            : 'No semester or year in the name; first free slot.',
        false,
      );
    } else {
      result.set(s.id, {
        choice: 'special',
        how: 'special',
        reason: 'All eight regular slots are taken, so this became a Special Term.',
        certain: false,
        exhausted: true,
      });
    }
  };
  semesters.forEach((_, i) => place(i, false));
  [...deferred].reverse().forEach((i) => place(i, true));

  // Return in file order.
  return new Map(semesters.map((s) => [s.id, result.get(s.id) as SlotSuggestion]));
}
