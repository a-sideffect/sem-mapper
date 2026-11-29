import type { Offering, OfferingFlag, RegularSlot } from '../model';

/** The choices the manual-entry form offers for "when is this module offered". */
export const OFFERING_CHOICES = ['s1', 's2', 'both', 'none', 'tbc', 'unknown'] as const;
export type OfferingChoice = (typeof OFFERING_CHOICES)[number];

export const OFFERING_CHOICE_LABELS: Record<OfferingChoice, string> = {
  s1: 'Semester 1 only',
  s2: 'Semester 2 only',
  both: 'Both semesters',
  none: 'Not offered',
  tbc: 'TBC',
  unknown: 'Not known',
};

export function offeringFromChoice(choice: OfferingChoice): Offering {
  switch (choice) {
    case 's1':
      return { s1: 'yes', s2: 'no' };
    case 's2':
      return { s1: 'no', s2: 'yes' };
    case 'both':
      return { s1: 'yes', s2: 'yes' };
    case 'none':
      return { s1: 'no', s2: 'no' };
    case 'tbc':
      return { s1: 'tbc', s2: 'tbc' };
    case 'unknown':
      return { s1: 'unknown', s2: 'unknown' };
  }
}

/** The form choice that produces exactly this offering, or null when the flags are a mix the form cannot express. */
export function choiceOfOffering(o: Offering): OfferingChoice | null {
  return OFFERING_CHOICES.find((c) => {
    const x = offeringFromChoice(c);
    return x.s1 === o.s1 && x.s2 === o.s2;
  }) ?? null;
}

/** Short text such as "S1 + S2", "S2 only", "TBC" or "Not offered", for display. */
export function describeOffering(o: Offering): string {
  const choice = choiceOfOffering(o);
  if (choice === 'both') return 'S1 + S2';
  if (choice === 's1') return 'S1 only';
  if (choice === 's2') return 'S2 only';
  if (choice === 'none') return 'Not offered';
  if (choice === 'tbc') return 'TBC';
  if (choice === 'unknown') return 'Offering not known';
  const part = (name: string, f: OfferingFlag) => (f === 'yes' ? name : f === 'tbc' ? `${name}?` : null);
  return [part('S1', o.s1), part('S2', o.s2)].filter(Boolean).join(' + ') || 'Not offered';
}

/** 1 or 2 for a regular slot such as Y3S2. */
export const semesterOfSlot = (slot: RegularSlot): 1 | 2 => (slot.endsWith('S1') ? 1 : 2);

/** Whether the offering says the module runs in semester 1 or 2. */
export const offeredIn = (o: Offering, semester: 1 | 2): OfferingFlag => (semester === 1 ? o.s1 : o.s2);
