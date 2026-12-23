import { describe, expect, it } from 'vitest';
import { composeServices } from '../src/app/services/compose';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { CounterIdGenerator } from '../src/infra/system/system';
import { applyTranscript, defaultTargets, rowProblems } from '../src/app/import/transcriptCommit';
import { parseTranscriptText, type TranscriptRow } from '../src/app/import/transcriptParser';
import { BundleError, buildBundle, detectFormat, parseBundle, serializeBundle } from '../src/app/import/bundle';
import { RevisionConflictError } from '../src/app/ports/Repository';
import { orderTerms } from '../src/domain/plan/termOrder';
import { emptyPlan, withGrades } from '../src/domain/plan/edit';
import { validatePlan } from '../src/domain/plan/validate';
import { mergeOverrides, resolveSettings } from '../src/domain/settings/resolve';
import type { Plan, PlanModule, Term } from '../src/domain/model';

const clock = { now: () => '2026-03-04T05:06:07.000Z' };
function setup() {
  const repo = new MemoryRepository(clock);
  const ids = new CounterIdGenerator();
  const services = composeServices({ repo, catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids });
  return { repo, ids, services };
}

const row = (over: Partial<TranscriptRow> = {}): TranscriptRow => ({
  id: 'r',
  code: 'QA1003',
  name: 'Intro',
  au: '3.0',
  grade: 'A',
  type: 'Core',
  include: true,
  ...over,
});
const mod = (over: Partial<PlanModule> = {}): PlanModule => ({
  id: 'm1',
  code: 'QA1003',
  title: 'Intro',
  au: 3,
  type: 'Core',
  gradingType: 'letter',
  status: 'completed',
  grade: 'A',
  ...over,
});
const term = (id: string, slot: Term['slot'], modules: PlanModule[] = [], label = id): Term => ({
  id,
  kind: slot ? 'regular' : 'special',
  ...(slot ? { slot } : {}),
  label,
  mode: 'normal',
  overloadApproved: false,
  overloadCap: null,
  modules,
});
const planOf = (terms: Term[]): Plan => ({ ...emptyPlan('main', 'sample-ay2025'), terms });

describe('rowProblems (same acceptance rules as the old import)', () => {
  it('accepts a complete row', () => expect(rowProblems(row())).toEqual([]));
  it('names every problem', () => {
    expect(rowProblems(row({ code: ' ' }))).toEqual(['missing code']);
    expect(rowProblems(row({ au: '' }))).toEqual(['AU is missing or not above 0']);
    expect(rowProblems(row({ au: '0' }))).toEqual(['AU is missing or not above 0']);
    expect(rowProblems(row({ grade: '' }))).toEqual(['grade is missing']);
    expect(rowProblems(row({ grade: 'Z' }))).toEqual(['grade "Z" is not recognised']);
  });
});

describe('transcript import: default targets', () => {
  it('reuses an existing term with the same label, ignoring case and spaces', () => {
    const plan = planOf([term('t1', 'Y1S1', [], 'Year 1 Semester 1')]);
    const t = defaultTargets(plan, [{ label: ' year 1 semester 1 ', rows: [] }]);
    expect(t).toEqual([{ kind: 'term', termId: 't1' }]);
  });

  it('suggests new slots from the block labels and avoids slots the plan already uses', () => {
    // A plan term (no matching label) already holds Y1S1. The academic-year mapping would put the first block
    // there too, so it is dropped and the blocks continue after it by semester number.
    const plan = planOf([term('t1', 'Y1S1')]);
    const groups = [
      { label: 'Academic Year 2024-25 Semester 1', rows: [] },
      { label: 'Academic Year 2024-25 Semester 2', rows: [] },
    ];
    const t = defaultTargets(plan, groups);
    expect(t.map((x) => (x.kind === 'slot' ? x.slot : x.kind))).toEqual(['Y2S1', 'Y2S2']);
  });

  it('lets blocks that match existing terms anchor the new ones', () => {
    const plan = planOf([
      term('t1', 'Y1S1', [], 'Academic Year 2024-25 Semester 1'),
      term('t2', 'Y1S2', [], 'Academic Year 2024-25 Semester 2'),
    ]);
    const t = defaultTargets(plan, [
      { label: 'Academic Year 2024-25 Semester 1', rows: [] },
      { label: 'Academic Year 2024-25 Semester 2', rows: [] },
      { label: 'Academic Year 2025-26 Semester 1', rows: [] },
    ]);
    expect(t).toEqual([
      { kind: 'term', termId: 't1' },
      { kind: 'term', termId: 't2' },
      { kind: 'slot', slot: 'Y2S1', label: 'Academic Year 2025-26 Semester 1' },
    ]);
  });

  it('with no plan at all, places blocks by their names', () => {
    const t = defaultTargets(null, [{ label: 'Year 1 Semester 1', rows: [] }, { label: 'Year 1 Semester 2', rows: [] }]);
    expect(t.map((x) => (x.kind === 'slot' ? x.slot : x.kind))).toEqual(['Y1S1', 'Y1S2']);
  });
});

describe('transcript import: applyTranscript', () => {
  const ids = () => new CounterIdGenerator();

  it('adds valid rows as completed modules in a new term and keeps terms in schedule order', () => {
    const plan = planOf([term('t2', 'Y1S2')]);
    const r = applyTranscript(plan, [{ rows: [row(), row({ code: 'CC0903', grade: 'B+', au: '2', type: 'ICC' })], target: { kind: 'slot', slot: 'Y1S1', label: 'Sem 1' } }], ids());
    expect(r.imported).toBe(2);
    expect(r.createdTerms).toBe(1);
    expect(r.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2']);
    expect(r.plan.terms[0]?.label).toBe('Sem 1');
    expect(r.plan.terms[0]?.modules[1]).toMatchObject({ code: 'CC0903', au: 2, type: 'ICC', grade: 'B+', status: 'completed', gradingType: 'letter' });
  });

  it('does not modify the plan it was given', () => {
    const plan = planOf([term('t1', 'Y1S1', [mod()])]);
    const before = JSON.stringify(plan);
    applyTranscript(plan, [{ rows: [row({ code: 'X1000' })], target: { kind: 'term', termId: 't1' } }], ids());
    expect(JSON.stringify(plan)).toBe(before);
  });

  it('skips unchecked rows silently and invalid rows with a reason', () => {
    const r = applyTranscript(
      planOf([term('t1', 'Y1S1')]),
      [{ rows: [row({ include: false }), row({ code: 'BAD', grade: '' }), row({ code: 'OK1000' })], target: { kind: 'term', termId: 't1' } }],
      ids(),
    );
    expect(r.imported).toBe(1);
    expect(r.skipped).toEqual([{ code: 'BAD', reason: 'grade is missing' }]);
  });

  it('maps Pass and Fail to pass-fail grading and an unknown type to General with the warning tag', () => {
    const r = applyTranscript(
      planOf([]),
      [{ rows: [row({ grade: 'Pass', code: 'UE1000' }), row({ type: 'Mystery', code: 'UE1001' })], target: { kind: 'slot', slot: 'Y1S1', label: 'x' } }],
      ids(),
    );
    const [a, b] = r.plan.terms[0]!.modules;
    expect(a).toMatchObject({ gradingType: 'pass-fail', grade: 'Pass' });
    expect(b).toMatchObject({ type: 'General', typeAssumed: true });
  });

  it('puts two blocks aimed at the same new slot into one term', () => {
    const r = applyTranscript(
      planOf([]),
      [
        { rows: [row({ code: 'A1000' })], target: { kind: 'slot', slot: 'Y1S1', label: 'a' } },
        { rows: [row({ code: 'B1000' })], target: { kind: 'slot', slot: 'Y1S1', label: 'b' } },
      ],
      ids(),
    );
    expect(r.plan.terms).toHaveLength(1);
    expect(r.plan.terms[0]?.modules.map((m) => m.code)).toEqual(['A1000', 'B1000']);
  });

  it('creates a special term after the last term', () => {
    const r = applyTranscript(planOf([term('t1', 'Y1S1')]), [{ rows: [row()], target: { kind: 'special', label: 'Special Term 1' } }], ids());
    expect(r.plan.terms[1]).toMatchObject({ kind: 'special', afterTermId: 't1', label: 'Special Term 1' });
  });

  it('reports rows aimed at a term that no longer exists', () => {
    const r = applyTranscript(planOf([]), [{ rows: [row()], target: { kind: 'term', termId: 'gone' } }], ids());
    expect(r.imported).toBe(0);
    expect(r.skipped[0]?.reason).toMatch(/no longer exists/);
  });

  it('works end to end from pasted text', () => {
    const groups = parseTranscriptText('Year 1 Semester 1\nQA1003 PROGRAMMING 3.0 A 5.00\nQA1004 ALGEBRA 4.0 F 0.00');
    const r = applyTranscript(planOf([]), groups.map((g) => ({ rows: g.rows, target: { kind: 'slot' as const, slot: 'Y1S1' as const, label: g.label } })), ids());
    expect(r.plan.terms[0]?.modules.map((m) => [m.code, m.grade])).toEqual([['QA1003', 'A'], ['QA1004', 'F']]);
  });
});

describe('ImportService transcript flow', () => {
  it('saves a transcript import and a later import adds to it', async () => {
    const { services } = setup();
    const groups = await services.imports.parseTranscript('Year 1 Semester 1\nQA1003 PROGRAMMING 3.0 A 5.00');
    const targets = services.imports.defaultTranscriptTargets(null, groups);
    const first = await services.imports.commitTranscript(null, groups.map((g, i) => ({ rows: g.rows, target: targets[i]! })));
    expect(first.saved.revision).toBe(1);
    expect(first.result.imported).toBe(1);

    const groups2 = await services.imports.parseTranscript('Year 1 Semester 2\nQA1007 DSA 3.0 B 3.50');
    const targets2 = services.imports.defaultTranscriptTargets(first.saved, groups2);
    const second = await services.imports.commitTranscript(first.saved, groups2.map((g, i) => ({ rows: g.rows, target: targets2[i]! })));
    expect(second.saved.revision).toBe(2);
    expect(second.saved.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2']);
  });

  it('rejects a stale commit', async () => {
    const { services } = setup();
    const entries = [{ rows: [row()], target: { kind: 'slot' as const, slot: 'Y1S1' as const, label: 'x' } }];
    await services.imports.commitTranscript(null, entries);
    await expect(services.imports.commitTranscript(null, entries)).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it('says PDFs are unavailable when no extractor is configured', async () => {
    const { services } = setup();
    expect(services.imports.canReadPdf).toBe(false);
    await expect(services.imports.extractPdfText(new ArrayBuffer(0))).rejects.toThrow(/not available/);
  });

  it('uses the extractor when one is configured', async () => {
    const repo = new MemoryRepository(clock);
    const s = composeServices({
      repo, catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator(),
      pdf: { extract: async () => 'QA1003 X 3.0 A' },
    });
    expect(s.imports.canReadPdf).toBe(true);
    expect(await s.imports.extractPdfText(new ArrayBuffer(0))).toBe('QA1003 X 3.0 A');
  });
});

describe('backup file (export / import)', () => {
  const plan = planOf([term('t1', 'Y1S1', [mod()])]);

  it('round-trips a plan and settings exactly', () => {
    const text = serializeBundle(buildBundle(plan, { theme: 'dark', auCapPerTerm: 26 }, '2026-01-02T00:00:00.000Z'));
    expect(detectFormat(text)).toBe('bundle');
    const b = parseBundle(text);
    expect(b.plan).toEqual(plan);
    expect(b.settings).toEqual({ theme: 'dark', auCapPerTerm: 26 });
    expect(b.exportedAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('rejects files that are not exports, are newer, or contain an invalid plan', () => {
    expect(() => parseBundle('{oops')).toThrow(BundleError);
    expect(() => parseBundle('{"app":"other"}')).toThrow(/not a Sem Mapper export/);
    expect(() => parseBundle(JSON.stringify({ app: 'sem-mapper', bundleVersion: 99, plan, settings: {} }))).toThrow(/format 99/);
    const bad = { ...plan, terms: [{ ...plan.terms[0], modules: [{ ...mod(), grade: 'Z' }] }] };
    try {
      parseBundle(JSON.stringify({ app: 'sem-mapper', bundleVersion: 1, plan: bad, settings: {} }));
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(BundleError);
      expect((e as BundleError).problems.join(' ')).toMatch(/grade/);
    }
  });

  it('detects the three kinds of file', () => {
    expect(detectFormat('{"semesters":[]}')).toBe('gpa-mapper');
    expect(detectFormat('{"hello":1}')).toBe('unknown');
    expect(detectFormat('[]')).toBe('unknown');
    expect(detectFormat('nope')).toBe('unknown');
  });

  it('Export then Import through the services restores plan and settings', async () => {
    const a = setup();
    await a.services.imports.commitTranscript(null, [{ rows: [row(), row({ code: 'QA1004', grade: 'B' })], target: { kind: 'slot', slot: 'Y1S1', label: 'Sem 1' } }]);
    await a.services.settings.setTheme('dark');
    const exported = await a.services.imports.buildExport();
    expect(exported.filename).toBe('sem-mapper-2026-03-04.json');

    const b = setup();
    const bundle = b.services.imports.parseBundle(exported.text);
    const saved = await b.services.imports.commitBundle(bundle, null);
    expect(saved.plan.terms[0]?.modules).toHaveLength(2);
    expect((await b.services.settings.load()).effective.theme).toBe('dark');
  });

  it('Export with no saved plan says so', async () => {
    await expect(setup().services.imports.buildExport()).rejects.toThrow(/no saved plan/);
  });
});

describe('plan validation', () => {
  it('accepts a good plan and names problems in a bad one', () => {
    expect(validatePlan(planOf([term('t1', 'Y1S1', [mod()])]))).toEqual([]);
    expect(validatePlan(null)).toEqual(['The plan is not an object.']);
    const bad = planOf([term('t1', 'Y1S1', [mod({ au: -1 }), mod({ id: 'm1', type: 'Nope' as never })]), term('t1', 'Y1S2')]);
    const problems = validatePlan(bad).join('\n');
    expect(problems).toMatch(/au must be a number/);
    expect(problems).toMatch(/not a valid type/);
    expect(problems).toMatch(/used twice/);
  });
  it('requires a slot on regular terms', () => {
    const t = { ...term('t1', 'Y1S1'), slot: undefined } as unknown as Term;
    expect(validatePlan(planOf([t])).join()).toMatch(/slot/);
  });
});

describe('term order, grade edits and settings', () => {
  it('orders regular terms by slot and keeps special terms after their anchor', () => {
    const terms = [term('b', 'Y2S1'), { ...term('s', undefined), afterTermId: 'b' }, term('a', 'Y1S1')];
    expect(orderTerms(terms).map((t) => t.id)).toEqual(['a', 'b', 's']);
  });
  it('keeps a special term whose anchor is missing', () => {
    expect(orderTerms([{ ...term('s', undefined), afterTermId: 'ghost' }, term('a', 'Y1S1')]).map((t) => t.id)).toEqual(['a', 's']);
  });

  it('withGrades changes only the named modules and updates grading type', () => {
    const plan = planOf([term('t1', 'Y1S1', [mod({ id: 'x' }), mod({ id: 'y', grade: 'B' })])]);
    const next = withGrades(plan, { x: 'Pass' });
    expect(next.terms[0]?.modules[0]).toMatchObject({ grade: 'Pass', gradingType: 'pass-fail' });
    expect(next.terms[0]?.modules[1]).toMatchObject({ grade: 'B', gradingType: 'letter' });
    expect(plan.terms[0]?.modules[0]?.grade).toBe('A'); // original untouched
  });

  it('resolveSettings overlays nested overrides on the programme defaults without changing either', () => {
    const d = syntheticProgramme.defaults;
    const before = JSON.stringify(d);
    const s = resolveSettings(d, { auCapPerTerm: 26, requirementOverrides: { specialisations: { minAU: 12 } }, theme: 'dark' });
    expect(s.auCapPerTerm).toBe(26);
    expect(s.requirementOverrides).toEqual({ specialisations: { minAU: 12 } });
    expect(s.fgo).toEqual(resolveSettings(d, null).fgo);
    expect(s.theme).toBe('dark');
    expect(JSON.stringify(d)).toBe(before);
    expect(resolveSettings(d, null)).toEqual({ ...d, fgo: s.fgo }); // only the old FGO default is brought up to date
  });

  it('mergeOverrides merges nested objects and replaces lists', () => {
    expect(mergeOverrides({ requirementOverrides: { specialisations: { minAU: 12 } }, theme: 'dark' }, { requirementOverrides: { specialisations: { minCourses: 4 } }, theme: null })).toEqual({
      requirementOverrides: { specialisations: { minAU: 12, minCourses: 4 } },
      theme: null,
    });
  });

  it('SettingsService saves overrides, merges patches, and reports defaults for what is unset', async () => {
    const { services } = setup();
    const first = await services.settings.load();
    expect(first.revision).toBeNull();
    expect(first.effective).toEqual(resolveSettings(syntheticProgramme.defaults, null));
    await services.settings.setTheme('dark');
    const after = await services.settings.update({ auCapPerTerm: 27 });
    expect(after.overrides).toEqual({ theme: 'dark', auCapPerTerm: 27 });
    expect(after.revision).toBe(2);
    expect(after.effective.auCapPerTerm).toBe(27);
    expect(after.effective.requirementOverrides).toEqual({});
  });
});

describe('GpaService', () => {
  const graded = (id: string, code: string, grade: PlanModule['grade'], au = 3, type: PlanModule['type'] = 'Core') => mod({ id, code, grade, au, type });

  it('summarises CGPA, FGO usage, terms, series and the estimate for a plan', async () => {
    const { services } = setup();
    const plan: Plan = {
      ...planOf([term('t1', 'Y1S1', [graded('a', 'A1', 'A'), graded('b', 'A2', 'S', 4)]), term('t2', 'Y1S2', [graded('c', 'A3', 'B')])]),
      gpa: { targetCGPA: 4.5, remainingAU: 30 },
    };
    const s = services.gpa.summarize(plan, syntheticProgramme.defaults);
    expect(s.cgpa).toBe((15 + 10.5) / 6);
    expect(s.overall.au).toBe(6);
    expect(s.fgo.map((u) => u.usedAU)).toEqual([4, 0]);
    expect(s.series.map((p) => p.cgpa)).toEqual([5, 4.25]);
    expect(s.estimate.required).toBe((4.5 * 36 - 25.5) / 30);
    expect(s.estimate.outcome.kind).toBe('needed');
  });

  it('applyOptimization converts the suggested modules to S and saves once', async () => {
    const { services } = setup();
    const plan = planOf([term('t1', 'Y1S1', [graded('lo', 'L1', 'D'), graded('hi', 'H1', 'A', 4)])]);
    const saved = await services.plans.save(plan, null);
    const opt = services.gpa.optimize(saved.plan, syntheticProgramme.defaults);
    expect(opt.suggestions.map((s) => s.moduleId)).toEqual(['lo']);
    const r = await services.gpa.applyOptimization(saved, opt);
    expect(r.changed).toBe(1);
    expect(r.saved.revision).toBe(2);
    expect(r.saved.plan.terms[0]?.modules[0]?.grade).toBe('S');
    expect(r.saved.plan.terms[0]?.modules[1]?.grade).toBe('A');
    // CGPA improved as promised
    expect(services.gpa.summarize(r.saved.plan, syntheticProgramme.defaults).cgpa).toBe(opt.optimizedCGPA);
  });

  it('applyOptimization skips a module whose grade changed since the suggestion was made', async () => {
    const { services } = setup();
    const saved = await services.plans.save(planOf([term('t1', 'Y1S1', [graded('lo', 'L1', 'D'), graded('hi', 'H1', 'A', 4)])]), null);
    const opt = services.gpa.optimize(saved.plan, syntheticProgramme.defaults);
    const changed = await services.plans.save(withGrades(saved.plan, { lo: 'B' }), saved.revision);
    const r = await services.gpa.applyOptimization(changed, opt);
    expect(r.changed).toBe(0);
    expect(r.saved.revision).toBe(changed.revision);
  });

  it('setEstimator saves the inputs and a stale save is rejected', async () => {
    const { services } = setup();
    const saved = await services.plans.save(planOf([]), null);
    const next = await services.gpa.setEstimator(saved, 4.2, 60);
    expect(next.plan.gpa).toEqual({ targetCGPA: 4.2, remainingAU: 60 });
    await expect(services.gpa.setEstimator(saved, 3, 3)).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it('estimate() reflects typed values without saving', () => {
    const { services } = setup();
    const plan = planOf([term('t1', 'Y1S1', [graded('a', 'A1', 'A')])]);
    expect(services.gpa.estimate(plan, null, 30).outcome.kind).toBe('incomplete');
    expect(services.gpa.estimate(plan, 5, 3000).outcome.kind).toBe('needed');
    expect(services.gpa.estimate(plan, 5, 3).outcome.kind).toBe('needed');
    expect(services.gpa.estimate(plan, 0, 3).outcome.kind).toBe('secured');
  });
});

describe('transcript row types', () => {
  const text = [
    'Year 1 Semester 1',
    'QA1007 DATA STRUCTURES 3.0 A 5.00',
    'QA1003 PROGRAMMING 3.0 A 5.00',
    'CC0903 ETHICS 2.0 B 3.50',
    'ML0904 CAREER DESIGN 2.0 A 5.00',
    'HW0988 MODULE HW0988 2.0 B+ 4.00',
    'QA4000 AN ELECTIVE 4.0 A 5.00',
    'XY9999 UNKNOWN ONE 2.0 A 5.00',
    'ML9999 NOT IN CATALOGUE 2.0 A 5.00',
  ].join('\n');

  it('uses the catalogue first, then the CC/ML/HW prefixes, then Core', async () => {
    const { services } = setup();
    const rows = (await services.imports.parseTranscript(text)).flatMap((g) => g.rows);
    const typeOf = (code: string) => rows.find((r) => r.code === code)?.type;
    expect(typeOf('QA1007')).toBe('Core');
    expect(typeOf('QA1003')).toBe('ICC'); // Professional Series in the (Oct 2026) sheet
    expect(typeOf('QA4000')).toBe('MPE');
    expect(typeOf('CC0903')).toBe('ICC');
    expect(typeOf('ML0904')).toBe('ICC');
    expect(typeOf('HW0988')).toBe('ICC');
    expect(typeOf('XY9999')).toBe('Core');
    expect(typeOf('ML9999')).toBe('ICC');
  });

  it('lets the student add their own type overrides in settings, without touching the sheet data', async () => {
    const { services } = setup();
    await services.settings.update({ typeOverrides: { QA1003: 'Core', QA1007: 'BDE' } }); // the table is saved whole
    const text = ['Year 1 Semester 1', 'QA1007 DSA 3.0 A 5.00', 'QA1003 PROG 3.0 A 5.00'].join('\n');
    const rows = (await services.imports.parseTranscript(text)).flatMap((g) => g.rows);
    expect(rows.map((r) => r.type)).toEqual(['BDE', 'Core']); // both entries of the table apply
    const qa1003 = (await services.catalogue.load()).find((m) => m.code === 'QA1003');
    expect(qa1003?.type).toBe('ICC'); // the catalogue still follows the sheet
  });
});
