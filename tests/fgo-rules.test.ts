import { describe, expect, it } from 'vitest';
import { composeServices } from '../src/app/services/compose';
import { GRADE_POINTS, fgoTotal, fgoUsage, optimizeFgo, overallStats, repeatedPasses } from '../src/domain/gpa';
import type { FgoAllowance, Grade, LetterGrade, ModuleType, Plan, Term } from '../src/domain/model';
import { emptyPlan, withFgoConversions, withoutFgoConversions } from '../src/domain/plan/edit';
import { fgoExcludedCodes } from '../src/domain/requirements/resolve';
import { projectCGPA } from '../src/domain/honours/honours';
import { resolveSettings, validateSettingsOverrides } from '../src/domain/settings/resolve';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';

/** NTU Academic Handbook (Undergraduate) AY2026-27, section 6.3: 24 AU in total, at most 12 AU of it on Core, MPE and ICC. */
const ALLOWANCES: FgoAllowance[] = [
  { id: 'fgo1', label: 'Core/MPE/ICC', types: ['Core', 'MPE', 'ICC'], capAU: 12 },
  { id: 'fgo2', label: 'BDE', types: ['BDE', 'General'], capAU: 24 },
];
const TOTAL = 24;

type Row = [code: string, grade: Grade, au: number, type?: ModuleType, part?: number];
let n = 0;
const terms = (...rows: Row[][]): Term[] =>
  rows.map((list, i) => ({
    id: `t${i}`, kind: 'regular', slot: `Y${1 + (i >> 1)}S${1 + (i % 2)}` as Term['slot'], label: `T${i + 1}`, mode: 'normal', overloadApproved: false, overloadCap: null,
    modules: list.map(([code, grade, au, type = 'Core', part]) => ({ id: `m${++n}`, code, title: code, au, type, gradingType: 'letter' as const, status: 'completed' as const, grade, ...(part ? { part } : {}) })),
  })) as Term[];
const planOf = (t: Term[]): Plan => ({ ...emptyPlan('main', syntheticProgramme.id), terms: t });
const sumAU = (l: readonly { au: number }[]) => l.reduce((s, m) => s + m.au, 0);

/** The best CGPA by trying every subset. Shares nothing with the optimiser but the grade table. */
function bruteForce(list: { grade: Grade; au: number; type: ModuleType }[]): number {
  const isLetter = (g: Grade): g is LetterGrade => g in GRADE_POINTS;
  const letter = list.filter((m) => isLetter(m.grade));
  const spent = list.filter((m) => m.grade === 'S' || m.grade === 'U');
  const major = (l: typeof list) => sumAU(l.filter((m) => m.type !== 'BDE' && m.type !== 'General'));
  const cgpa = (l: typeof list) => l.reduce((s, m) => s + GRADE_POINTS[m.grade as LetterGrade] * m.au, 0) / sumAU(l);
  let best = cgpa(letter);
  for (let mask = 1; mask < 1 << letter.length; mask++) {
    const conv = letter.filter((_, i) => mask & (1 << i));
    const keep = letter.filter((_, i) => !(mask & (1 << i)));
    if (keep.length === 0 || major(conv) > Math.max(0, 12 - major(spent)) || sumAU(conv) > Math.max(0, TOTAL - sumAU(spent))) continue;
    best = Math.max(best, cgpa(keep));
  }
  return best;
}

describe('FGO: independent cross-check', () => {
  it('matches a try-everything search on 150 random transcripts, and applying gives exactly the promised CGPA', () => {
    let seed = 7;
    const rnd = (k: number) => (seed = (seed * 48271) % 2147483647) % k;
    const grades = [...Object.keys(GRADE_POINTS), 'S', 'U'] as Grade[];
    const types: ModuleType[] = ['Core', 'MPE', 'ICC', 'BDE', 'BDE', 'General'];
    let totalBinds = 0;
    for (let c = 0; c < 150; c++) {
      const rows: Row[] = Array.from({ length: 5 + rnd(7) }, (_, i) => [`QA${c}X${i}`, grades[rnd(grades.length)]!, [1.5, 2, 3, 3, 4, 5][rnd(6)]!, types[rnd(6)]!]);
      if (!rows.some((r) => r[1] in GRADE_POINTS)) continue;
      const t = terms(rows);
      const mods = t[0]!.modules as { grade: Grade; au: number; type: ModuleType; id: string }[];
      const r = optimizeFgo(t, ALLOWANCES, { totalCapAU: TOTAL });
      expect(r.optimizedCGPA!).toBeCloseTo(bruteForce(mods), 9);

      const applied = withFgoConversions(planOf(t), r.suggestions.map((s) => s.moduleId)).terms;
      const o = overallStats(applied);
      expect(o.points / o.au).toBeCloseTo(r.optimizedCGPA!, 9);
      const before = fgoUsage(t, ALLOWANCES);
      const after = fgoUsage(applied, ALLOWANCES);
      after.forEach((u, i) => {
        expect(u.usedAU).toBe(before[i]!.usedAU + r.allowances[i]!.usedAU);
        if (!before[i]!.overCap) expect(u.overCap).toBe(false);
      });
      // converting never creates or loses earned AU: a pass keeps its AU, an F had none
      expect(o.completedAU).toBe(overallStats(t).completedAU);
      expect(withoutFgoConversions({ ...planOf(applied) }).plan.terms).toEqual(t);
      if (fgoTotal(after, TOTAL)!.usedAU > 20) totalBinds++;
    }
    expect(totalBinds).toBeGreaterThan(3); // guard: the total really is reached in some cases
  });
});

describe('FGO: the handbook rules', () => {
  it('BDE can use more than 12 AU, and the total stops at 24', () => {
    const bde = Array.from({ length: 7 }, (_, i): Row => [`QB${i}`, 'D', 4, 'BDE']);
    const t = terms([['QA1', 'A', 4], ...bde]);
    expect(sumAU(optimizeFgo(t, ALLOWANCES, { totalCapAU: TOTAL }).suggestions)).toBe(24);
    const mixed = terms([['QA1', 'A', 4], ['QA2', 'D', 4], ['QA3', 'D', 4], ['QA4', 'D', 4], ['QA5', 'D', 4], ...bde]);
    const r = optimizeFgo(mixed, ALLOWANCES, { totalCapAU: TOTAL });
    expect(sumAU(r.suggestions)).toBe(24);
    expect(r.allowances[0]!.usedAU).toBeLessThanOrEqual(12);
  });

  it('an F becomes U: it leaves the CGPA, earns no AU and uses the quota; a reset brings the F back', () => {
    const t = terms([['QA1', 'F', 3], ['QA2', 'A', 3]]);
    const r = optimizeFgo(t, ALLOWANCES, { totalCapAU: TOTAL });
    expect(r.suggestions.map((s) => [s.grade, s.becomes])).toEqual([['F', 'U']]);
    const plan = withFgoConversions(planOf(t), [r.suggestions[0]!.moduleId]);
    expect(plan.terms[0]!.modules[0]!.grade).toBe('U');
    expect(overallStats(plan.terms)).toEqual({ points: 15, au: 3, completedAU: 3 });
    expect(fgoUsage(plan.terms, ALLOWANCES)[0]!.usedAU).toBe(3);
    expect(withoutFgoConversions(plan)).toEqual({ plan: planOf(t), restored: 1 });
  });

  it('never suggests the final year project or the internship', () => {
    const codes = fgoExcludedCodes(syntheticProgramme, {});
    expect(codes.length).toBeGreaterThanOrEqual(2);
    const t = terms([['QA1', 'A', 4], ...codes.map((c): Row => [c.toLowerCase(), 'D', 4])]);
    expect(optimizeFgo(t, ALLOWANCES, { totalCapAU: TOTAL }).suggestions.length).toBeGreaterThan(0);
    expect(optimizeFgo(t, ALLOWANCES, { totalCapAU: TOTAL, excludedCodes: codes }).suggestions).toEqual([]);
  });

  it('two parts of one module are not a retake, so a failed part is neither dropped nor charged', () => {
    const t = terms([['QF1', 'F', 4, 'Core', 1]], [['QF1', 'A', 4, 'Core', 2]]);
    expect(overallStats(t)).toMatchObject({ points: 20, au: 8 });
    expect(fgoUsage(t, ALLOWANCES)[0]!.usedAU).toBe(0);
    expect(repeatedPasses(terms([['QF1', 'B', 4, 'Core', 1]], [['QF1', 'A', 4, 'Core', 2]]))).toEqual([]);
  });
});

describe('FGO: settings', () => {
  const old = { ...syntheticProgramme.defaults, fgo: { allowances: ALLOWANCES.map((a) => ({ ...a, capAU: 12 })) } };
  it('a programme saved with the old 12 + 12 default gets the total, and other figures are left alone', () => {
    const s = resolveSettings(old, null);
    expect(s.fgo.totalCapAU).toBe(24);
    expect(s.fgo.allowances.map((a) => a.capAU)).toEqual([12, 24]);
    expect(old.fgo.allowances[1]!.capAU).toBe(12);
    const own = { ...old, fgo: { allowances: ALLOWANCES.map((a) => ({ ...a, capAU: 9 })) } };
    expect(resolveSettings(own, null).fgo).toEqual(own.fgo);
    expect(resolveSettings(old, { fgo: { totalCapAU: 21 } }).fgo.totalCapAU).toBe(21);
  });
  it('checks the total', () => {
    expect(validateSettingsOverrides({ fgo: { totalCapAU: 21 } })).toEqual([]);
    expect(validateSettingsOverrides({ fgo: { totalCapAU: null } })).toEqual([]);
    expect(validateSettingsOverrides({ fgo: { totalCapAU: -1 } })).not.toEqual([]);
  });
});

describe('a passed module entered twice', () => {
  const clock = { now: () => '2026-12-01T00:00:00.000Z' };
  const s = composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
  const settings = resolveSettings(syntheticProgramme.defaults, null);

  it('is reported with the CGPA it would be if counted once', () => {
    const sum = s.gpa.summarize(planOf(terms([['QA1', 'C', 4], ['QB1', 'A+', 4, 'BDE']], [['qb1 ', 'A+', 4, 'BDE']])), settings);
    expect(sum.cgpa).toBe(4);
    expect(sum.repeated?.cgpaOnce).toBe(3.5);
    expect(sum.repeated?.modules.map((r) => [r.code, r.extras.length])).toEqual([['qb1', 1]]);
  });
  it('an F or U that is retaken is a normal retake, not a duplicate', () => {
    expect(s.gpa.summarize(planOf(terms([['QA1', 'F', 4], ['QA2', 'U', 4]], [['QA1', 'B', 4], ['QA2', 'B', 4]])), settings).repeated).toBeNull();
  });
  it('the worst case does not give the internship to FGO, and keeps to the total', () => {
    const intern = fgoExcludedCodes(syntheticProgramme, {}).at(-1)!;
    const planned = (rows: Row[]) => terms(rows).map((t) => ({ ...t, modules: t.modules.map(({ grade: _g, ...m }) => ({ ...m, status: 'planned' as const })) })) as Term[];
    expect(projectCGPA(planned([[intern, 'F', 10, 'ICC']]), syntheticProgramme, settings).worst.fgoAbsorbedAU).toBe(0);
    const many = planned([...Array.from({ length: 4 }, (_, i): Row => [`QC${i}`, 'F', 3]), ...Array.from({ length: 6 }, (_, i): Row => [`QB${i}`, 'F', 3, 'BDE'])]);
    expect(projectCGPA(many, syntheticProgramme, settings).worst.fgoAbsorbedAU).toBe(24);
  });
});
