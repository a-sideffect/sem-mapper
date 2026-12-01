import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { classify, fypGrade, gradeFor, honoursRules, projectCGPA, roundCgpa, whatItTakes } from '../src/domain/honours';
import { emptyPlan } from '../src/domain/plan/edit';
import { orderTerms } from '../src/domain/plan/termOrder';
import { createRuleContext } from '../src/domain/rules/Rule';
import { createDefaultRegistry } from '../src/domain/rules/registrations';
import type { Grade, HonoursBand, ModuleDef, Plan, PlanModule, Settings, Term } from '../src/domain/model';

const settings = syntheticProgramme.defaults;
const hr = honoursRules(syntheticProgramme, settings);
const bands = hr.bands;
const bandsOf = (s: Settings) => honoursRules(syntheticProgramme, s).bands;
let uid = 0;
const mod = (code: string, over: Partial<PlanModule> = {}): PlanModule => ({ id: `h${++uid}-${code}`, code, title: code, au: 3, type: 'Core', gradingType: 'letter', status: 'planned', ...over });
const done = (code: string, grade: Grade, au = 3, over: Partial<PlanModule> = {}) => mod(code, { status: 'completed', grade, au, ...over });
const plan = (slot: 'Y1S1' | 'Y4S1' | 'Y4S2', ...modules: PlanModule[]): Term => ({ id: `t-${slot}`, kind: 'regular', slot, label: slot, mode: 'normal', overloadApproved: false, overloadCap: null, modules });
const fyp = (part: number, au = 4, over: Partial<PlanModule> = {}) => mod('QA4079', { part, au, ...over });
/** The student's edit to the honours bands, as the requirement override the Settings screen saves. */
const withS = (honours: { bands: HonoursBand[] }): Settings => ({ ...settings, requirementOverrides: { 'honours-bands': { bands: honours.bands } } });

describe('the confirmed honours bands', () => {
  it('ship as the student confirmed them', () => {
    expect(bands.map((b) => [b.label, b.minCGPA])).toEqual([['Highest Distinction', 4.5], ['Distinction', 4.0], ['Merit', 3.5], ['Honours', 3.0], ['Pass', 2.0]]);
    expect(hr.highestDistinction).toEqual({ minCGPA: 4.5, minFypGrade: 'B+' });
  });
});

describe('gradeFor', () => {
  it('names the lowest grade that reaches an average', () => {
    expect(gradeFor(5)).toBe('A');
    expect(gradeFor(4.75)).toBe('A');
    expect(gradeFor(4.5)).toBe('A-');
    expect(gradeFor(3.9)).toBe('B+');
    expect(gradeFor(3.05)).toBe('B');
    expect(gradeFor(0.5)).toBe('D');
    expect(gradeFor(5.1)).toBeNull();
  });
});

describe('FYP grade: the AU-weighted average of its parts', () => {
  const grade = (modules: PlanModule[], assume?: 'A' | 'D') => fypGrade([plan('Y4S1', ...modules)], syntheticProgramme, assume);

  it('averages the two parts by AU (equal AU: a plain average)', () => {
    const g = grade([done('QA4079', 'B+', 4, { part: 1 }), done('QA4079', 'A-', 4, { part: 2 })]);
    expect(g).toMatchObject({ partsGraded: 2, complete: true });
    expect(g.average).toBe(4.25);
    expect(grade([done('QA4079', 'A', 4, { part: 1 }), done('QA4079', 'B', 2, { part: 2 })]).average).toBe((20 + 7) / 6);
  });

  it('uses expected grades for planned parts, and says where each grade came from', () => {
    const g = grade([done('QA4079', 'A', 4, { part: 1 }), fyp(2, 4, { expectedGrade: 'B' })]);
    expect(g.average).toBe(4.25);
    expect(g.parts.map((p) => p.source)).toEqual(['completed', 'expected']);
  });

  it('is incomplete while a part has no grade, and can be filled with an assumed grade for best and worst cases', () => {
    const g = grade([done('QA4079', 'A', 4, { part: 1 }), fyp(2)]);
    expect(g).toMatchObject({ partsGraded: 1, complete: false, average: 5 });
    expect(grade([done('QA4079', 'A', 4, { part: 1 }), fyp(2)], 'D')).toMatchObject({ complete: true, average: 3 });
  });

  it('ignores letter-less grades and other modules', () => {
    expect(grade([done('QA4079', 'S', 4, { part: 1 }), done('QA9999', 'A')]).partsGraded).toBe(0);
    expect(grade([]).average).toBeNull();
  });
});

describe('classification', () => {
  const okFyp = fypGrade([plan('Y4S1', done('QA4079', 'A', 4, { part: 1 }), done('QA4079', 'A-', 4, { part: 2 }))], syntheticProgramme);
  const lowFyp = fypGrade([plan('Y4S1', done('QA4079', 'A', 4, { part: 1 }), done('QA4079', 'C', 4, { part: 2 }))], syntheticProgramme);
  const partFyp = fypGrade([plan('Y4S1', done('QA4079', 'A', 4, { part: 1 }))], syntheticProgramme);
  const cls = (cgpa: number | null, f: ReturnType<typeof fypGrade> | null = okFyp) => classify(cgpa, bands, hr.highestDistinction, f);

  it('puts a CGPA in the highest band it reaches, at the boundaries', () => {
    expect(cls(4.5)?.band?.label).toBe('Highest Distinction');
    expect(cls(4.4949)?.band?.label).toBe('Distinction');
    expect(cls(4.0)?.band?.label).toBe('Distinction');
    expect(cls(3.9949)?.band?.label).toBe('Merit');
    expect(cls(3.5)?.band?.label).toBe('Merit');
    expect(cls(3.0)?.band?.label).toBe('Honours');
    expect(cls(2.0)?.band?.label).toBe('Pass');
    expect(cls(1.9949)?.band).toBeNull();
    expect(cls(null)).toEqual({ band: null, highestDistinction: 'unknown' });
  });

  it('rounds the CGPA to 2 decimals first, as a transcript shows it', () => {
    expect(cls(4.496)?.band?.label).toBe('Highest Distinction'); // 4.496 shows as 4.50
    expect(cls(4.4949)?.band?.label).toBe('Distinction'); // 4.4949 shows as 4.49
    expect(cls(1.996)?.band?.label).toBe('Pass'); // 1.996 shows as 2.00
    expect(roundCgpa(3.994)).toBe(3.99);
    expect(roundCgpa(3.995)).toBe(4);
  });

  it('Highest Distinction needs the CGPA AND an FYP of B+ or better; otherwise the next class', () => {
    expect(cls(4.8)).toEqual({ band: bands[0], highestDistinction: 'yes' });
    expect(cls(4.8, lowFyp)).toEqual({ band: bands[1], highestDistinction: 'no' }); // FYP average 3.5 < 4.0
    expect(cls(4.3)).toEqual({ band: bands[1], highestDistinction: 'no' }); // CGPA below 4.5
  });

  it('with the FYP not decided yet, Highest Distinction is "unknown" and the class is the next one down', () => {
    expect(cls(4.8, partFyp)).toEqual({ band: bands[1], highestDistinction: 'unknown' });
    expect(cls(4.8, null)).toEqual({ band: bands[1], highestDistinction: 'unknown' });
  });

  it('exactly B+ is enough (4.0), and the thresholds come from settings', () => {
    const exact = fypGrade([plan('Y4S1', done('QA4079', 'B+', 4, { part: 1 }), done('QA4079', 'B+', 4, { part: 2 }))], syntheticProgramme);
    expect(cls(4.6, exact).highestDistinction).toBe('yes');
    expect(classify(4.6, bands, { minCGPA: 4.5, minFypGrade: 'A-' }, exact).highestDistinction).toBe('no');
    const custom: HonoursBand[] = [{ label: 'Gold', minCGPA: 3 }, { label: 'Silver', minCGPA: 2 }];
    expect(classify(2.5, custom, hr.highestDistinction, null).band?.label).toBe('Silver');
    expect(classify(2.5, [], hr.highestDistinction, null).band).toBeNull();
  });
});

describe('projected CGPA with best and worst case', () => {
  // Completed: A (5.0) x 3 AU and B (3.5) x 4 AU = 29 points over 7 AU = 4.142857
  const terms = (): Term[] => [
    plan('Y1S1', done('AA1000', 'A', 3), done('AA1001', 'B', 4)),
    plan('Y4S2', mod('BB1000', { au: 3, expectedGrade: 'A' }), mod('BB1001', { au: 3, expectedGrade: 'B+' }), mod('BB1002', { au: 4 })),
  ];

  it('the current CGPA uses completed modules only', () => {
    const p = projectCGPA(terms(), syntheticProgramme, settings);
    expect(p.current.cgpa).toBe(29 / 7);
    expect(p.current.au).toBe(7);
  });

  it('projected adds the planned modules that have an expected grade', () => {
    const p = projectCGPA(terms(), syntheticProgramme, settings);
    // + A x 3 (15) + B+ x 3 (12) = 56 points over 13 AU
    expect(p.projected.cgpa).toBe(56 / 13);
    expect(p.projected.au).toBe(13);
    expect([p.plannedGradedAU, p.plannedWithExpectedAU, p.plannedWithoutExpectedAU]).toEqual([10, 6, 4]);
  });

  const noFgo: Settings = { ...settings, fgo: { allowances: settings.fgo.allowances.map((a) => ({ ...a, capAU: 0 })) } };

  it('best gives the rest an A, and worst fails them (F) when no FGO allowance is left', () => {
    const p = projectCGPA(terms(), syntheticProgramme, noFgo);
    expect(p.best.cgpa).toBe(76 / 17); // + A x 4 = 20
    expect(p.worst.cgpa).toBe(56 / 17); // + F x 4 = 0, the 4 AU still count
    expect(p.worst.fgoAbsorbedAU).toBe(0);
    expect(p.worst.cgpa as number).toBeLessThan(p.projected.cgpa as number);
    expect(p.best.cgpa as number).toBeGreaterThan(p.projected.cgpa as number);
    expect(p.best.classification.band?.label).toBe('Distinction'); // 4.47 is just under 4.50
    expect(p.worst.classification.band?.label).toBe('Honours'); // 3.29
  });

  it('the free FGO allowance takes over the failed modules first, so a failure that fits does not count', () => {
    const p = projectCGPA(terms(), syntheticProgramme, settings); // 12 AU free in the Core/MPE/ICC allowance
    expect(p.worst.fgoAbsorbedAU).toBe(4);
    expect(p.worst.cgpa).toBe(56 / 13); // the F is turned into a U: no points, no AU
    expect(p.worst.au).toBe(13);
  });

  it('only what fits is absorbed; the rest stays as an F, choosing the combination that covers the most AU', () => {
    const t: Term[] = [plan('Y1S1', done('AA1000', 'A', 3)), plan('Y4S2', mod('BB1', { au: 3 }), mod('BB2', { au: 3 }), mod('BB3', { au: 4 }))];
    const tight = (cap: number): Settings => ({ ...settings, fgo: { allowances: settings.fgo.allowances.map((a, i) => (i === 0 ? { ...a, capAU: cap } : a)) } });
    // capacity 6: take 3 + 3 (6 AU), leave the 4 AU module failed
    const six = projectCGPA(t, syntheticProgramme, tight(6));
    expect(six.worst.fgoAbsorbedAU).toBe(6);
    expect(six.worst.cgpa).toBe(15 / 7); // AA1000 (15 points, 3 AU) + the failed 4 AU module (0 points)
    // capacity 4: the single 4 AU module fits exactly (4 > 3 + nothing better than 4)
    expect(projectCGPA(t, syntheticProgramme, tight(4)).worst.fgoAbsorbedAU).toBe(4);
    // capacity 7: 3 + 4 = 7 beats 3 + 3
    expect(projectCGPA(t, syntheticProgramme, tight(7)).worst.fgoAbsorbedAU).toBe(7);
    // capacity 2: nothing fits
    expect(projectCGPA(t, syntheticProgramme, tight(2)).worst.fgoAbsorbedAU).toBe(0);
  });

  it('allowance already used by S/U grades is not available, and BDE modules draw from their own allowance', () => {
    const t: Term[] = [
      plan('Y1S1', done('AA1000', 'S', 10), done('AA1001', 'A', 3)), // 10 AU of the Core allowance already used
      plan('Y4S2', mod('BB1', { au: 3 }), mod('BB2', { au: 3, type: 'BDE' })),
    ];
    const w = projectCGPA(t, syntheticProgramme, settings).worst;
    // Core allowance has 2 AU left: the 3 AU Core module cannot be absorbed. The BDE allowance is free: the BDE module is.
    expect(w.fgoAbsorbedAU).toBe(3);
    expect(w.cgpa).toBe(15 / 6); // A x 3 (15) + F x 3 (0) over 6 AU
  });

  it('the FYP is never given to FGO: a failed FYP part stays an F', () => {
    const t: Term[] = [plan('Y1S1', done('AA1000', 'A', 3)), plan('Y4S1', fyp(1)), plan('Y4S2', fyp(2))];
    const w = projectCGPA(t, syntheticProgramme, settings).worst;
    expect(w.fgoAbsorbedAU).toBe(0);
    expect(w.fypAverage).toBe(0);
    expect(w.cgpa).toBe(15 / 11);
  });

  it('pass/fail, S/U expected grades and completed-code duplicates never enter the projection', () => {
    const t: Term[] = [
      plan('Y1S1', done('AA1000', 'A', 3)),
      plan('Y4S2', mod('AA1000', { expectedGrade: 'F' }), mod('CC1900', { gradingType: 'pass-fail', expectedGrade: 'Pass' }), mod('DD1000', { expectedGrade: 'S' }), mod('EE1000', { au: 2, expectedGrade: 'B' })),
    ];
    const p = projectCGPA(t, syntheticProgramme, settings);
    expect(p.projected.cgpa).toBe((15 + 7) / 5); // AA1000 (done) + EE1000 B x 2; the repeat, the pass/fail module and the S add nothing
    expect(p.plannedGradedAU).toBe(5); // DD1000 (3, letter-graded though expected S) + EE1000 (2); the repeated AA1000 and pass/fail are excluded
  });

  it('applies the retake rule to completed modules, as the Tracker does', () => {
    const t: Term[] = [plan('Y1S1', done('AA1000', 'F', 3)), plan('Y4S1', done('AA1000', 'B', 3))];
    expect(projectCGPA(t, syntheticProgramme, settings).current.cgpa).toBe(3.5); // the failed attempt is dropped from CGPA
  });

  it('carries the FYP into the classification: Highest Distinction can be reached in the best case only', () => {
    const t: Term[] = [
      plan('Y1S1', done('AA1000', 'A', 20)),
      plan('Y4S1', done('QA4079', 'A', 4, { part: 1 })),
      plan('Y4S2', fyp(2), mod('ZZ1000', { au: 4 })),
    ];
    const p = projectCGPA(t, syntheticProgramme, settings);
    expect(p.projected.classification.highestDistinction).toBe('unknown'); // FYP part 2 has no expected grade yet
    expect(p.best.classification).toEqual({ band: bands[0], highestDistinction: 'yes' });
    expect(p.worst.classification.highestDistinction).toBe('no'); // (5 + 0) / 2 = 2.5 < 4
    expect(p.worst.fypAverage).toBe(2.5);
  });

  it('an empty plan has no CGPA and no error', () => {
    const p = projectCGPA([], syntheticProgramme, settings);
    expect([p.current.cgpa, p.projected.cgpa, p.best.cgpa, p.worst.cgpa]).toEqual([null, null, null, null]);
    expect(p.plannedGradedAU).toBe(0);
  });
});

describe('what it takes', () => {
  const terms = (): Term[] => [
    plan('Y1S1', done('AA1000', 'A', 3), done('AA1001', 'B', 4)), // 29 points over 7 AU
    plan('Y4S2', mod('BB1000'), mod('BB1001'), mod('BB1002', { au: 4 })), // 10 AU still to be graded
  ];
  const rows = (s: Settings = settings) => whatItTakes(terms(), bandsOf(s));

  it('works out the average needed on the remaining graded AU for each class (hand-computed)', () => {
    const r = rows();
    expect(r.remainingAU).toBe(10);
    expect(r.current).toBe(29 / 7);
    const by = Object.fromEntries(r.rows.map((x) => [x.band.label, x]));
    expect(by['Highest Distinction']).toMatchObject({ mode: 'reach', outcome: 'needed', grade: 'A' });
    expect(by['Highest Distinction']?.required).toBeCloseTo((4.495 * 17 - 29) / 10, 10); // 4.7415: 4.495 still shows as 4.50
    expect(by['Distinction']).toMatchObject({ mode: 'keep', outcome: 'needed', grade: 'B+' }); // 4.14 >= 4.0 now: the average needed to KEEP it
    expect(by['Distinction']?.required).toBeCloseTo((3.995 * 17 - 29) / 10, 10); // 3.8915
    expect(by['Merit']?.required).toBeCloseTo((3.495 * 17 - 29) / 10, 10); // 3.0415
    expect(by['Merit']?.grade).toBe('B');
    expect(by['Pass']?.required).toBeCloseTo((1.995 * 17 - 29) / 10, 10);
    expect(by['Pass']?.grade).toBe('D');
  });

  it('is the same arithmetic as the target-CGPA estimator', () => {
    const s = services();
    const p: Plan = { ...emptyPlan('main', 'x'), terms: terms() };
    // the class minimum is aimed at as the lowest CGPA that still rounds to it
    const est = s.gpa.estimate(p, 3.995, 10);
    expect(est.required).toBe(rows().rows.find((x) => x.band.minCGPA === 4.0)?.required);
  });

  it('"keep" and "reach" follow the rounded CGPA', () => {
    // 29 / 7 = 4.1428: shows as 4.14, so Distinction (4.00) is "keep" and Highest Distinction (4.50) is "reach"
    const by = Object.fromEntries(rows().rows.map((x) => [x.band.label, x.mode]));
    expect(by).toMatchObject({ 'Highest Distinction': 'reach', Distinction: 'keep' });
    // 15.5 / 4 = 3.875 shows as 3.88: a class at 3.88 is already reached ("keep"); one at 3.89 is not ("reach")
    const near: Term[] = [plan('Y1S1', done('AA1000', 'A', 1), done('AA1001', 'B', 1), done('AA1002', 'B', 1), done('AA1003', 'B', 1)), plan('Y4S2', mod('BB1'))];
    const modes = (min: number) => whatItTakes(near, bandsOf(withS({ bands: [{ label: 'X', minCGPA: min }] }))).rows[0]?.mode;
    expect(whatItTakes(near, bands).current).toBe(3.875);
    expect(modes(3.88)).toBe('keep');
    expect(modes(3.89)).toBe('reach');
  });

  it('says "secured" when any passing average keeps the class, and "impossible" above 5.00', () => {
    const low = rows(withS({ bands: [{ label: 'Floor', minCGPA: 1 }, { label: 'Dream', minCGPA: 5 }] }));
    expect(low.rows.find((x) => x.band.label === 'Floor')).toMatchObject({ outcome: 'secured', mode: 'keep', grade: null });
    expect(low.rows.find((x) => x.band.label === 'Dream')).toMatchObject({ outcome: 'impossible', mode: 'reach' });
    expect(low.rows.find((x) => x.band.label === 'Dream')?.required).toBeCloseTo((4.995 * 17 - 29) / 10, 10);
  });

  it('with nothing left to grade the CGPA is what it is', () => {
    const t: Term[] = [plan('Y1S1', done('AA1000', 'A', 3), done('AA1001', 'B', 4))];
    const r = whatItTakes(t, bands);
    expect(r.remainingAU).toBe(0);
    expect(r.rows.find((x) => x.band.label === 'Distinction')).toMatchObject({ outcome: 'secured', required: null });
    expect(r.rows.find((x) => x.band.label === 'Highest Distinction')).toMatchObject({ outcome: 'impossible', required: null });
  });

  it('counts only planned letter-graded modules as remaining (pass/fail and exchange are not graded)', () => {
    const t: Term[] = [plan('Y1S1', done('AA1000', 'A', 3)), plan('Y4S2', mod('BB1000'), mod('CSL', { gradingType: 'pass-fail', au: 3 }))];
    expect(whatItTakes(t, bands).remainingAU).toBe(3);
  });

  it('no bands, no rows', () => {
    expect(rows(withS({ bands: [] })).rows).toEqual([]);
  });
});

function services() {
  const clock = { now: () => '2026-03-04T05:06:07.000Z' };
  return composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
}

describe('rule: honours standing', () => {
  const catalogue: ModuleDef[] = [];
  const run = async (p: Plan, s: Settings = settings) => {
    if (catalogue.length === 0) catalogue.push(...(await syntheticCatalogueSource().load()));
    return createDefaultRegistry().run(createRuleContext({ plan: p, programme: syntheticProgramme, settings: s, catalogue }), 'audit').filter((r) => r.ruleId === 'honours-standing');
  };
  const withTerms = (t: Term[]): Plan => ({ ...emptyPlan('main', 'x'), terms: orderTerms(t) });

  it('is a plain pass with no grades yet, and a warning when no bands are set', async () => {
    expect((await run(withTerms([plan('Y1S1', mod('AA1000'))])))[0]).toMatchObject({ severity: 'pass', message: 'No graded modules yet, so there is no CGPA to classify.' });
    expect((await run(withTerms([plan('Y1S1', done('AA1000', 'A'))]), withS({ bands: [] })))[0]).toMatchObject({ severity: 'warn' });
  });

  it('states the projected class, and warns below the lowest class', async () => {
    expect((await run(withTerms([plan('Y1S1', done('AA1000', 'A'))])))[0]?.message).toBe('Projected CGPA 5.00: Distinction. Highest Distinction also needs the grade of QA4079, which is not decided yet.');
    const r = await run(withTerms([plan('Y1S1', done('AA1000', 'D'))]));
    expect(r[0]).toMatchObject({ severity: 'warn' });
    expect(r[0]?.message).toBe('Projected CGPA 1.00 is below the lowest class (Pass, 2.00).');
  });
});

describe('Graduation Check', () => {
  it('runs every registered rule, planning and audit, and groups them in registration order', async () => {
    const s = services();
    const { saved } = await s.planner.applyTemplate(null);
    const report = await s.graduation.run(saved.plan, settings);
    expect(report.rulesRun).toBe(createDefaultRegistry().all().length);
    const ids = report.groups.flatMap((g) => g.results.map((r) => r.ruleId));
    for (const rule of createDefaultRegistry().all()) expect(ids, rule.id).toContain(rule.id);
    expect(report.groups.map((g) => g.group).slice(0, 4)).toEqual(['AU load', 'Offering', 'Prerequisites', 'Degree audit']);
    expect(report.counts.pass + report.counts.warn + report.counts.fail).toBe(ids.length);
  });

  it('the recommended schedule is ready to graduate: nothing fails', async () => {
    const s = services();
    const { saved } = await s.planner.applyTemplate(null);
    const report = await s.graduation.run(saved.plan, settings);
    expect(report.counts.fail).toBe(0);
    expect(report.ready).toBe(true);
  });

  it('an empty plan is not ready: every bucket minimum fails, with a reason and a fix hint', async () => {
    const report = await services().graduation.run(emptyPlan('main', 'x'), settings);
    expect(report.ready).toBe(false);
    const fails = report.groups.flatMap((g) => g.results).filter((r) => r.severity === 'fail');
    expect(fails.length).toBeGreaterThanOrEqual(7);
    expect(fails.every((r) => r.message.length > 10 && (r.fixHint ?? '').length > 5)).toBe(true);
  });

  it('warnings alone do not stop graduation', async () => {
    const s = services();
    let cur = (await s.planner.applyTemplate(null)).saved;
    cur = await s.planner.setTermMode(cur, cur.plan.terms.find((t) => t.slot === 'Y4S2')!.id, 'exchange'); // warns: delays graduation
    const report = await s.graduation.run(cur.plan, settings);
    expect(report.counts.warn).toBeGreaterThan(0);
    expect(report.ready).toBe(report.counts.fail === 0);
  });

  it('stamps when it ran, and the honours figures are available without running the check', async () => {
    const s = services();
    const { saved } = await s.planner.applyTemplate(null);
    expect((await s.graduation.run(saved.plan, settings)).ranAt).toBe('2026-03-04T05:06:07.000Z');
    const h = s.graduation.honours(saved.plan, settings);
    expect(h.projection.current.cgpa).toBeNull();
    expect(h.whatItTakes.remainingAU).toBeGreaterThan(100); // the whole schedule still to be graded, minus pass/fail
    expect(h.fypNow.partsGraded).toBe(0);
  });
});
