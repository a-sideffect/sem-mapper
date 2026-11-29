import { describe, expect, it } from 'vitest';
import { readHints, suggestSlots, type SlotChoice } from '../src/app/import/slotSuggestion';

const sems = (...names: string[]) => names.map((name, i) => ({ id: `s${i}`, name }));
const choices = (names: string[], assigned: Record<string, SlotChoice> = {}) =>
  [...suggestSlots(sems(...names), assigned).values()].map((s) => s.choice);
const hows = (names: string[]) => [...suggestSlots(sems(...names)).values()].map((s) => s.how);

describe('readHints', () => {
  it.each([
    ['Year 2 Semester 1', { year: 2, sem: 1, ay: null, special: false }],
    ['Y3S2', { year: 3, sem: 2, ay: null, special: false }],
    ['Sem 2', { year: null, sem: 2, ay: null, special: false }],
    ['Semester 1', { year: null, sem: 1, ay: null, special: false }],
    ['S2', { year: null, sem: 2, ay: null, special: false }],
    ['1st Sem', { year: null, sem: 1, ay: null, special: false }],
    ['2nd semester', { year: null, sem: 2, ay: null, special: false }],
    ['Year 3', { year: 3, sem: null, ay: null, special: false }],
    ['AY24/25 Sem 2', { year: null, sem: 2, ay: 2024, special: false }],
    ['AY2023-24 Semester 1', { year: null, sem: 1, ay: 2023, special: false }],
    ['2024/25 Sem 1', { year: null, sem: 1, ay: 2024, special: false }],
    ['Special Term 1', { year: null, sem: null, ay: null, special: true }],
    ['Exchange', { year: null, sem: null, ay: null, special: false }],
  ])('reads "%s"', (name, expected) => {
    expect(readHints(name)).toEqual(expected);
  });

  it('does not mistake the Y in an AY label for a year', () => {
    expect(readHints('AY24/25').year).toBeNull();
  });
});

describe('suggestSlots', () => {
  it('uses slots written in the name with full certainty', () => {
    const r = suggestSlots(sems('Year 1 Semester 1', 'Y1S2'));
    expect([...r.values()].map((s) => [s.choice, s.how, s.certain])).toEqual([
      ['Y1S1', 'name', true],
      ['Y1S2', 'name', true],
    ]);
  });

  it('counts years from the earliest academic year in the file', () => {
    expect(choices(['AY23/24 Sem 1', 'AY23/24 Sem 2', 'AY24/25 Sem 1', 'AY24/25 Sem 2'])).toEqual(['Y1S1', 'Y1S2', 'Y2S1', 'Y2S2']);
    expect(hows(['AY23/24 Sem 1', 'AY24/25 Sem 1'])).toEqual(['ay', 'ay']);
  });

  it('keeps a gap year when academic years are not consecutive (leave of absence, exchange year)', () => {
    expect(choices(['AY23/24 Sem 1', 'AY25/26 Sem 1'])).toEqual(['Y1S1', 'Y3S1']);
  });

  it('continues the sequence from bare "Sem 1" / "Sem 2" names', () => {
    expect(choices(['Sem 1', 'Sem 2', 'Sem 1', 'Sem 2'])).toEqual(['Y1S1', 'Y1S2', 'Y2S1', 'Y2S2']);
    expect(hows(['Sem 1', 'Sem 2'])).toEqual(['sequence', 'sequence']);
  });

  it('starts from a semester that spells out its slot, in both directions', () => {
    expect(choices(['Sem 1', 'Year 2 Semester 2', 'Sem 1'])).toEqual(['Y2S1', 'Y2S2', 'Y3S1']);
  });

  it('places leading unnamed semesters backwards from the first placed one', () => {
    expect(choices(['Sem 2', 'Year 2 Semester 1'])).toEqual(['Y1S2', 'Y2S1']);
    expect(choices(['Fall', 'Spring', 'Year 2 Semester 1'])).toEqual(['Y1S1', 'Y1S2', 'Y2S1']);
    expect(hows(['Sem 2', 'Year 2 Semester 1'])).toEqual(['sequence', 'name']);
  });

  it('skips a year when the same semester number repeats (a gap in the record)', () => {
    expect(choices(['Y1S1', 'Sem 1'])).toEqual(['Y1S1', 'Y2S1']);
  });

  it('places a name with only a year in that year', () => {
    expect(choices(['Y1S2', 'Year 2'])).toEqual(['Y1S2', 'Y2S1']);
  });

  it('falls back to the next free slot by position when the name gives nothing', () => {
    expect(choices(['Fall', 'Spring'])).toEqual(['Y1S1', 'Y1S2']);
    expect(hows(['Fall', 'Spring'])).toEqual(['position', 'position']);
  });

  it('marks guessed suggestions as not certain and explains them', () => {
    const r = suggestSlots(sems('Sem 1', 'Fall'));
    for (const s of r.values()) {
      expect(s.certain).toBe(false);
      expect(s.reason.length).toBeGreaterThan(10);
    }
  });

  it('turns Special Term names into special terms', () => {
    const r = suggestSlots(sems('Year 1 Semester 1', 'Special Term 1', 'Year 1 Semester 2'));
    expect([...r.values()].map((s) => s.choice)).toEqual(['Y1S1', 'special', 'Y1S2']);
  });

  it('never gives two semesters the same slot, and notes the conflict', () => {
    const r = [...suggestSlots(sems('Y1S1', 'Y1S1')).values()];
    expect(r.map((s) => s.choice)).toEqual(['Y1S1', 'Y1S2']);
    expect(r[1]?.conflict).toMatch(/already uses/);
    expect(r[1]?.certain).toBe(false);
  });

  it('makes extra semesters special terms once all eight slots are used', () => {
    const r = [...suggestSlots(sems(...Array.from({ length: 10 }, (_, i) => `T${i}`))).values()];
    expect(r.slice(0, 8).map((s) => s.choice)).toEqual(['Y1S1', 'Y1S2', 'Y2S1', 'Y2S2', 'Y3S1', 'Y3S2', 'Y4S1', 'Y4S2']);
    expect(r.slice(8).every((s) => s.choice === 'special' && s.exhausted)).toBe(true);
  });

  it("respects the student's own choices and plans the others around them", () => {
    expect(choices(['Sem 1', 'Sem 2', 'Sem 1'], { s0: 'Y2S1' })).toEqual(['Y2S1', 'Y2S2', 'Y3S1']);
    expect(choices(['Fall', 'Spring'], { s0: 'special' })).toEqual(['special', 'Y1S1']);
  });

  it('ignores a second explicit choice of a slot that is already taken', () => {
    const r = suggestSlots(sems('Fall', 'Spring'), { s0: 'Y1S1', s1: 'Y1S1' });
    expect(r.get('s0')?.choice).toBe('Y1S1');
    expect(r.get('s1')?.choice).not.toBe('Y1S1');
  });

  it('drops the academic-year mapping when it would collide with a slot that is already in use', () => {
    const r = [...suggestSlots(sems('AY24/25 Sem 1', 'AY24/25 Sem 2'), {}, ['Y1S1']).values()];
    expect(r.map((s) => s.choice)).toEqual(['Y2S1', 'Y2S2']);
    expect(r.map((s) => s.how)).toEqual(['sequence', 'sequence']);
  });

  it('never suggests a reserved slot', () => {
    const r = [...suggestSlots(sems('Fall', 'Spring', 'Autumn'), {}, ['Y1S1', 'Y1S2']).values()];
    expect(r.map((s) => s.choice)).toEqual(['Y2S1', 'Y2S2', 'Y3S1']);
  });

  it('handles an empty list', () => {
    expect(suggestSlots([]).size).toBe(0);
  });
});
