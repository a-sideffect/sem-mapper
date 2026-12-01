import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MigrationError,
  migrateGpaMapperExport,
  migrateGpaMapperText,
} from '../src/app/import/gpaMapperMigration';

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'gpa-mapper-sample.json'), 'utf8');
const opts = { planId: 'main', programmeId: 'sample-ay2025' };

const sem = (name: string, modules: unknown[] = [], id?: string) => ({ id: id ?? `id-${name}`, name, modules });
const mod = (over: Record<string, unknown> = {}) => ({
  id: 'm',
  code: 'QA1003',
  name: 'X',
  au: 3,
  type: 'Core',
  grade: 'A',
  isPlanned: false,
  ...over,
});
const migrate = (semesters: unknown[], extra: Record<string, unknown> = {}) =>
  migrateGpaMapperExport({ semesters, ...extra }, opts);

describe('gpa mapper migration: happy path (realistic export)', () => {
  const r = migrateGpaMapperText(fixture, opts);

  it('creates one term per old semester, keeping ids, labels and order', () => {
    expect(r.plan.terms.map((t) => [t.id, t.label])).toEqual([
      ['s1abc', 'Year 1 Semester 1'],
      ['s2abc', 'Year 1 Semester 2'],
      ['s3abc', 'Year 2 Semester 1'],
    ]);
  });

  it('reads the slot from the semester name', () => {
    expect(r.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2', 'Y2S1']);
    expect(r.termMappings.map((m) => m.how)).toEqual(['name', 'name', 'name']);
    expect(r.warnings).toEqual([]);
  });

  it('maps completed modules field by field', () => {
    expect(r.plan.terms[0]?.modules[1]).toEqual({
      id: 'm2',
      code: 'QA1004',
      title: 'Module QA1004',
      au: 4,
      type: 'Core',
      gradingType: 'letter',
      status: 'completed',
      grade: 'B+',
    });
  });

  it('keeps S as a completed letter-graded-type module with grade S', () => {
    expect(r.plan.terms[0]?.modules[2]).toMatchObject({ code: 'CC0903', grade: 'S', gradingType: 'letter', status: 'completed' });
  });

  it('treats Pass as pass-fail grading', () => {
    expect(r.plan.terms[1]?.modules[1]).toMatchObject({ code: 'UE9001', grade: 'Pass', gradingType: 'pass-fail' });
  });

  it('turns planned modules into planned status with an expected grade and no actual grade', () => {
    const planned = r.plan.terms[2]?.modules.filter((m) => m.status === 'planned');
    expect(planned).toHaveLength(2);
    expect(planned?.[0]).toMatchObject({ code: 'QA2002', expectedGrade: 'A' });
    expect(planned?.[0]).not.toHaveProperty('grade');
    expect(r.stats).toEqual({ terms: 3, modules: 10, planned: 2, skipped: 0 });
  });

  it('carries the estimator inputs and the theme', () => {
    expect(r.plan.gpa).toEqual({ targetCGPA: 4.2, remainingAU: 90 });
    expect(r.settingsOverrides).toEqual({ theme: 'dark' });
  });

  it('fills the rest of the plan with empty defaults', () => {
    expect(r.plan).toMatchObject({
      id: 'main',
      programmeId: 'sample-ay2025',
      manualModules: [],
      bucketOverrides: {},
      specialisationOverrides: {},
      exchangeMappings: [],
    });
    for (const t of r.plan.terms) expect(t).toMatchObject({ kind: 'regular', mode: 'normal', overloadApproved: false, overloadCap: null });
  });

  it('is deterministic and does not modify its input', () => {
    const input = JSON.parse(fixture) as unknown;
    const before = JSON.stringify(input);
    const a = migrateGpaMapperExport(input, opts);
    const b = migrateGpaMapperExport(input, opts);
    expect(a).toEqual(b);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('gpa mapper migration: choosing a slot for each semester', () => {
  it.each([
    ['Year 1 Semester 1', 'Y1S1'],
    ['year 2 semester 2', 'Y2S2'],
    ['Y3S1', 'Y3S1'],
    ['Y4 Sem 2', 'Y4S2'],
    ['Year 1, Semester 2', 'Y1S2'],
    ['Yr 3 - Sem 2', 'Y3S2'],
  ])('reads "%s" as %s', (name, slot) => {
    expect(migrate([sem(name)]).plan.terms[0]?.slot).toBe(slot);
  });

  it('places semesters with no hint by position and says so', () => {
    const r = migrate([sem('Fall'), sem('Spring'), sem('Autumn')]);
    expect(r.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2', 'Y2S1']);
    expect(r.termMappings.map((m) => m.how)).toEqual(['position', 'position', 'position']);
    expect(r.termMappings.every((m) => !m.certain)).toBe(true);
    expect(r.warnings.filter((w) => w.code === 'term-slot-by-position')).toHaveLength(3);
  });

  it('reads academic-year labels with a semester number', () => {
    const r = migrate([sem('AY24/25 Sem 1'), sem('AY24/25 Sem 2'), sem('AY25/26 Sem 1')]);
    expect(r.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2', 'Y2S1']);
    expect(r.termMappings.map((m) => m.how)).toEqual(['ay', 'ay', 'ay']);
  });

  it('continues the sequence from bare "Sem 1" / "Sem 2" names', () => {
    const r = migrate([sem('Year 1 Semester 2', [], 'a'), sem('Sem 1', [], 'b'), sem('Sem 2', [], 'c')]);
    expect(r.plan.terms.map((t) => t.slot)).toEqual(['Y1S2', 'Y2S1', 'Y2S2']);
    expect(r.termMappings.map((m) => m.how)).toEqual(['name', 'sequence', 'sequence']);
    expect(r.warnings.filter((w) => w.code === 'term-slot-suggested')).toHaveLength(2);
  });

  it('lets a named semester keep its slot and fills the gaps around it', () => {
    const r = migrate([sem('Fall'), sem('Y1S2')]);
    expect(r.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2']);
    expect(r.termMappings.map((m) => m.how)).toEqual(['position', 'name']);
    expect(r.termMappings[1]?.certain).toBe(true);
  });

  it('does not give two semesters the same slot', () => {
    const r = migrate([sem('Year 1 Semester 1', [], 'a'), sem('Year 1 Semester 1', [], 'b')]);
    expect(r.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2']);
    expect(r.warnings.map((w) => w.code)).toContain('term-slot-duplicate');
  });

  it('imports a semester called "Special Term" as a special term after the previous one', () => {
    const r = migrate([sem('Year 1 Semester 1', [], 'a'), sem('Special Term 1', [], 'b')]);
    expect(r.plan.terms[1]).toMatchObject({ kind: 'special', afterTermId: 'a' });
    expect(r.plan.terms[1]).not.toHaveProperty('slot');
    expect(r.termMappings[1]).toMatchObject({ slot: null, how: 'special' });
  });

  it('makes extra semesters beyond eight special terms and warns', () => {
    const r = migrate(Array.from({ length: 10 }, (_, i) => sem(`Term ${i + 1}`, [], `t${i + 1}`)));
    expect(r.plan.terms.slice(0, 8).every((t) => t.kind === 'regular')).toBe(true);
    expect(r.plan.terms[8]).toMatchObject({ kind: 'special', afterTermId: 't8' });
    expect(r.plan.terms[9]).toMatchObject({ kind: 'special', afterTermId: 't9' });
    expect(r.warnings.filter((w) => w.code === 'term-made-special')).toHaveLength(2);
  });

  it('honours explicit slot assignments over detection', () => {
    const r = migrateGpaMapperExport(
      { semesters: [sem('Year 1 Semester 1', [], 'a')] },
      { ...opts, slotAssignments: { a: 'Y3S2' } },
    );
    expect(r.plan.terms[0]?.slot).toBe('Y3S2');
    expect(r.termMappings[0]?.how).toBe('assigned');
  });

  it('accepts "special" as an explicit choice', () => {
    const r = migrateGpaMapperExport(
      { semesters: [sem('Year 1 Semester 1', [], 'a'), sem('Year 1 Semester 2', [], 'b')] },
      { ...opts, slotAssignments: { b: 'special' } },
    );
    expect(r.plan.terms[1]).toMatchObject({ id: 'b', kind: 'special', afterTermId: 'a' });
  });

  it('orders regular terms by slot even when the file lists them out of order', () => {
    const r = migrateGpaMapperExport({ semesters: [sem('Y2S1', [], 'late'), sem('Y1S1', [], 'early')] }, opts);
    expect(r.plan.terms.map((t) => t.id)).toEqual(['early', 'late']);
  });

  it('keeps a special term directly after the term it follows, after reordering', () => {
    const r = migrateGpaMapperExport(
      { semesters: [sem('Y2S1', [], 'a'), sem('Special Term', [], 's'), sem('Y1S1', [], 'b')] },
      opts,
    );
    expect(r.plan.terms.map((t) => t.id)).toEqual(['b', 'a', 's']);
    expect(r.plan.terms[2]).toMatchObject({ kind: 'special', afterTermId: 'a' });
  });
});

describe('gpa mapper migration: problem data is reported, never silently dropped', () => {
  it('skips a module with an unrecognised grade and says which one', () => {
    const r = migrate([sem('Y1S1', [mod({ code: 'QA1003', grade: 'A++' }), mod({ id: 'ok', code: 'QA1004' })])]);
    expect(r.plan.terms[0]?.modules.map((m) => m.code)).toEqual(['QA1004']);
    expect(r.stats.skipped).toBe(1);
    expect(r.warnings[0]).toMatchObject({ code: 'module-skipped' });
    expect(r.warnings[0]?.message).toContain('QA1003');
  });

  it('skips a module with no grade at all', () => {
    const r = migrate([sem('Y1S1', [mod({ grade: undefined })])]);
    expect(r.plan.terms[0]?.modules).toEqual([]);
    expect(r.stats.skipped).toBe(1);
  });

  it('keeps a module with an unknown type as General, warns, and marks it with the typeAssumed tag', () => {
    const r = migrate([sem('Y1S1', [mod({ type: 'Elective' }), mod({ id: 'real', type: 'General', code: 'QA1004' })])]);
    expect(r.plan.terms[0]?.modules[0]).toMatchObject({ type: 'General', typeAssumed: true });
    expect(r.warnings.map((w) => w.code)).toContain('module-type-defaulted');
    // A module that really is General is not tagged.
    expect(r.plan.terms[0]?.modules[1]).toMatchObject({ type: 'General' });
    expect(r.plan.terms[0]?.modules[1]).not.toHaveProperty('typeAssumed');
  });

  it('gives a new id to a missing or duplicate module id', () => {
    const r = migrate([sem('Y1S1', [mod({ id: 'dup' }), mod({ id: 'dup', code: 'QA1004' }), mod({ id: undefined, code: 'QA1005' })], 'T')]);
    const ids = r.plan.terms[0]?.modules.map((m) => m.id) ?? [];
    expect(new Set(ids).size).toBe(3);
    expect(r.warnings.filter((w) => w.code === 'module-id-regenerated')).toHaveLength(2);
  });

  it('coerces AU like the old app (Number(x) || 0)', () => {
    const r = migrate([sem('Y1S1', [mod({ au: '3' }), mod({ id: 'b', au: 'abc' }), mod({ id: 'c', au: 2.5 })])]);
    expect(r.plan.terms[0]?.modules.map((m) => m.au)).toEqual([3, 0, 2.5]);
  });

  it('imports LOA, MC and Exempted grades as they are', () => {
    const r = migrate([sem('Y1S1', [mod({ grade: 'LOA' }), mod({ id: 'b', grade: 'MC' }), mod({ id: 'c', grade: 'Exempted' })])]);
    expect(r.plan.terms[0]?.modules.map((m) => m.grade)).toEqual(['LOA', 'MC', 'Exempted']);
  });

  it('treats a non-boolean isPlanned as completed, as the old app did', () => {
    const r = migrate([sem('Y1S1', [mod({ isPlanned: undefined }), mod({ id: 'b', isPlanned: 'yes' })])]);
    expect(r.plan.terms[0]?.modules.map((m) => m.status)).toEqual(['completed', 'completed']);
  });

  it('skips a malformed semester and a malformed module list, with warnings', () => {
    const r = migrate([null, { id: 'x', name: 'Y1S1', modules: 'oops' }]);
    expect(r.plan.terms).toHaveLength(1);
    expect(r.plan.terms[0]?.modules).toEqual([]);
    expect(r.warnings.filter((w) => w.code === 'bad-semester')).toHaveLength(2);
  });

  it('leaves estimator inputs blank for empty, missing or non-numeric values, warning only for the last', () => {
    expect(migrate([], { targetCGPA: '', remainingAU: '' }).plan.gpa).toEqual({ targetCGPA: null, remainingAU: null });
    expect(migrate([]).plan.gpa).toEqual({ targetCGPA: null, remainingAU: null });
    const bad = migrate([], { targetCGPA: 'high', remainingAU: 60 });
    expect(bad.plan.gpa).toEqual({ targetCGPA: null, remainingAU: 60 });
    expect(bad.warnings.map((w) => w.code)).toEqual(['bad-estimator-value']);
  });

  it('sets the light theme from darkMode false and no theme when it is absent', () => {
    expect(migrate([], { darkMode: false }).settingsOverrides).toEqual({ theme: 'light' });
    expect(migrate([]).settingsOverrides).toEqual({});
  });
});

describe('gpa mapper migration: rejects files that are not gpa mapper exports', () => {
  it.each([
    ['not JSON', '{oops'],
    ['an array', '[]'],
    ['no semesters', '{"foo":1}'],
    ['semesters not a list', '{"semesters":{}}'],
    ['null', 'null'],
  ])('%s', (_label, text) => {
    expect(() => migrateGpaMapperText(text, opts)).toThrow(MigrationError);
  });

  it('accepts an export with zero semesters', () => {
    const r = migrate([]);
    expect(r.plan.terms).toEqual([]);
    expect(r.stats).toEqual({ terms: 0, modules: 0, planned: 0, skipped: 0 });
  });
});
