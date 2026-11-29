import { describe, expect, it } from 'vitest';
import {
  GRADE_POINTS,
  analyseRetakes,
  classifyEstimate,
  computeModuleStats,
  cumulativeCGPA,
  fgoUsage,
  gpaSeries,
  isCgpaGrade,
  optimizeFgo,
  overallStats,
  requiredAverage,
  termSummaries,
} from '../src/domain/gpa';
import type { FgoAllowance, Grade, ModuleType, Term } from '../src/domain/model';

const ALLOWANCES: FgoAllowance[] = [
  { id: 'fgo1', label: 'Bucket 1', types: ['Core', 'MPE', 'ICC'], capAU: 12 },
  { id: 'fgo2', label: 'Bucket 2', types: ['BDE', 'General'], capAU: 12 },
];

let n = 0;
const mod = (code: string, grade: Grade | undefined, au = 3, type: ModuleType = 'Core', status: 'completed' | 'planned' = 'completed') => ({
  id: `m${++n}`,
  code,
  title: `${code} title`,
  au,
  type,
  gradingType: 'letter' as const,
  status,
  ...(grade === undefined ? {} : status === 'planned' ? { expectedGrade: grade } : { grade }),
});
const term = (label: string, modules: ReturnType<typeof mod>[], i = n): Term => ({
  id: `t${i}-${label}`,
  kind: 'regular',
  slot: 'Y1S1',
  label,
  mode: 'normal',
  overloadApproved: false,
  overloadCap: null,
  modules,
});

describe('grade scale', () => {
  it('has the NTU points', () => {
    expect(GRADE_POINTS).toEqual({ 'A+': 5, A: 5, 'A-': 4.5, 'B+': 4, B: 3.5, 'B-': 3, 'C+': 2.5, C: 2, 'D+': 1.5, D: 1, F: 0 });
  });
  it('only letter grades count toward CGPA', () => {
    for (const g of ['A+', 'F']) expect(isCgpaGrade(g)).toBe(true);
    for (const g of ['S', 'U', 'Pass', 'Fail', 'LOA', 'MC', 'Exempted', '', 'a', undefined]) expect(isCgpaGrade(g)).toBe(false);
  });
});

describe('computeModuleStats (hand-checked)', () => {
  it('weights grade points by AU', () => {
    // A (5.0) x 3 + B+ (4.0) x 4 = 31 points over 7 AU
    const s = computeModuleStats([{ au: 3, grade: 'A' }, { au: 4, grade: 'B+' }]);
    expect(s).toEqual({ points: 31, au: 7, completedAU: 7 });
  });
  it('S and Pass earn AU but are outside CGPA; U, Fail, LOA, MC, Exempted earn nothing', () => {
    const s = computeModuleStats([
      { au: 3, grade: 'S' }, { au: 2, grade: 'Pass' }, { au: 3, grade: 'U' }, { au: 3, grade: 'Fail' },
      { au: 3, grade: 'LOA' }, { au: 3, grade: 'MC' }, { au: 3, grade: 'Exempted' },
    ]);
    expect(s).toEqual({ points: 0, au: 0, completedAU: 5 });
  });
  it('an F counts in the CGPA denominator but earns no AU toward graduation', () => {
    expect(computeModuleStats([{ au: 3, grade: 'F' }, { au: 3, grade: 'A' }])).toEqual({ points: 15, au: 6, completedAU: 3 });
  });
  it('treats a non-numeric AU as 0', () => {
    expect(computeModuleStats([{ au: Number.NaN, grade: 'A' }])).toEqual({ points: 0, au: 0, completedAU: 0 });
  });
});

describe('planned and ungraded modules never count', () => {
  it('ignores planned modules and completed modules without a grade', () => {
    const t = term('T1', [mod('A1', 'A'), mod('A2', 'F', 3, 'Core', 'planned'), mod('A3', undefined)]);
    expect(overallStats([t])).toEqual({ points: 15, au: 3, completedAU: 3 });
  });
});

describe('retakes: earlier F (user rule)', () => {
  const t1 = () => term('T1', [mod('QA1003', 'F'), mod('QA1004', 'A', 4)], 1);
  const t2 = () => term('T2', [mod('QA1003', 'B')], 2);

  it('drops the failed attempt from CGPA once it is retaken; the retake counts normally', () => {
    const terms = [t1(), t2()];
    // After term 1: F(0x3) + A(5x4) = 20 points / 7 AU
    expect(cumulativeCGPA(terms, 0)).toBe(20 / 7);
    // After term 2 the F is dropped: B(3.5x3) + A(5x4) = 30.5 points / 7 AU
    expect(cumulativeCGPA(terms, 1)).toBe(30.5 / 7);
    expect(overallStats(terms)).toMatchObject({ points: 30.5, au: 7 });
  });

  it('charges the failed attempt AU to the FGO allowance of its type', () => {
    const [u1, u2] = fgoUsage([t1(), t2()], ALLOWANCES);
    expect(u1?.usedAU).toBe(3);
    expect(u2?.usedAU).toBe(0);
    const bde = term('T1', [mod('GE1000', 'F', 2, 'BDE'), mod('GE1000', 'B', 2, 'BDE')], 3); // same term: not a retake
    expect(fgoUsage([bde], ALLOWANCES).map((u) => u.usedAU)).toEqual([0, 0]);
    const bde2 = [term('T1', [mod('GE1000', 'F', 2, 'BDE')], 4), term('T2', [mod('GE1000', 'A', 2, 'BDE')], 5)];
    expect(fgoUsage(bde2, ALLOWANCES).map((u) => u.usedAU)).toEqual([0, 2]);
  });

  it('flags the retake and records what happened to the earlier attempt', () => {
    const terms = [t1(), t2()];
    const a = analyseRetakes(terms);
    expect([...a.retakeIds]).toEqual([terms[1]!.modules[0]!.id]);
    expect(a.superseded.get(terms[0]!.modules[0]!.id)).toBe('failed-to-fgo');
  });

  it('before the retake exists, the F still counts and nothing is charged', () => {
    expect(fgoUsage([t1()], ALLOWANCES).map((u) => u.usedAU)).toEqual([0, 0]);
    expect(overallStats([t1()]).au).toBe(7);
  });

  it('charges every failed attempt that is later replaced (F, F, then a pass)', () => {
    const terms = [term('T1', [mod('X1', 'F')], 6), term('T2', [mod('X1', 'F')], 7), term('T3', [mod('X1', 'C')], 8)];
    expect(fgoUsage(terms, ALLOWANCES)[0]?.usedAU).toBe(6);
    expect(overallStats(terms)).toMatchObject({ points: 6, au: 3 });
  });

  it('does not treat a planned retake as a replacement', () => {
    const terms = [term('T1', [mod('X1', 'F')], 9), term('T2', [mod('X1', 'A', 3, 'Core', 'planned')], 10)];
    expect(overallStats(terms)).toMatchObject({ points: 0, au: 3 });
    expect(fgoUsage(terms, ALLOWANCES)[0]?.usedAU).toBe(0);
    expect(analyseRetakes(terms).superseded.size).toBe(0);
  });

  it('matches codes ignoring case and surrounding spaces', () => {
    const terms = [term('T1', [mod('qa1003 ', 'F')], 11), term('T2', [mod('QA1003', 'A')], 12)];
    expect(overallStats(terms)).toMatchObject({ points: 15, au: 3 });
  });

  it('reports an allowance as over its cap when charges push it past', () => {
    const terms = [
      term('T1', [mod('A', 'F', 4), mod('B', 'F', 4), mod('C', 'F', 4), mod('D', 'F', 4)], 13),
      term('T2', [mod('A', 'B', 4), mod('B', 'B', 4), mod('C', 'B', 4), mod('D', 'B', 4)], 14),
    ];
    expect(fgoUsage(terms, ALLOWANCES)[0]).toMatchObject({ usedAU: 16, overCap: true });
  });
});

describe('retakes: earlier MC (user rule)', () => {
  it('an MC attempt is not counted and uses no FGO; the retake counts normally', () => {
    const terms = [term('T1', [mod('QA1003', 'MC')], 20), term('T2', [mod('QA1003', 'A')], 21)];
    expect(overallStats(terms)).toEqual({ points: 15, au: 3, completedAU: 3 });
    expect(fgoUsage(terms, ALLOWANCES).map((u) => u.usedAU)).toEqual([0, 0]);
    expect(analyseRetakes(terms).superseded.get(terms[0]!.modules[0]!.id)).toBe('medical');
  });
});

describe('retakes: cases the rules do not cover are left as they were', () => {
  it('a passed module taken again keeps both attempts (no special handling)', () => {
    const terms = [term('T1', [mod('QA1003', 'C')], 30), term('T2', [mod('QA1003', 'B+')], 31)];
    expect(overallStats(terms)).toMatchObject({ points: 6 + 12, au: 6 });
    expect(analyseRetakes(terms).superseded.get(terms[0]!.modules[0]!.id)).toBe('kept');
  });

  it('a U (already an FGO use) that is retaken is not charged twice', () => {
    const terms = [term('T1', [mod('QA1003', 'U')], 32), term('T2', [mod('QA1003', 'B')], 33)];
    expect(fgoUsage(terms, ALLOWANCES)[0]?.usedAU).toBe(3);
  });

  it('two attempts in the same term are not retakes', () => {
    const t = term('T1', [mod('QA1003', 'F'), mod('QA1003', 'A')], 34);
    expect(analyseRetakes([t]).retakeIds.size).toBe(0);
    expect(overallStats([t])).toMatchObject({ points: 15, au: 6 });
  });
});

describe('term summaries and chart series', () => {
  it('reports GPA per term, CGPA as it stood, and rounds the series to 2 dp', () => {
    const terms = [term('T1', [mod('A1', 'A', 3), mod('A2', 'B', 3)], 40), term('T2', [mod('A3', 'C+', 3)], 41), term('T3', [mod('A4', 'S')], 42)];
    const s = termSummaries(terms);
    expect(s.map((x) => x.gpa)).toEqual([4.25, 2.5, null]);
    expect(s[1]?.cgpa).toBe((15 + 10.5 + 7.5) / 9);
    expect(s[2]?.cgpa).toBe((15 + 10.5 + 7.5) / 9);
    expect(gpaSeries(terms).map((p) => p.cgpa)).toEqual([4.25, 3.67, 3.67]);
    expect(s[0]).toMatchObject({ gradedAU: 6, completedModules: 2, plannedModules: 0 });
  });
});

describe('FGO optimizer', () => {
  it('returns nothing to optimise when there are no graded modules', () => {
    const r = optimizeFgo([term('T1', [mod('A1', 'S')], 50)], ALLOWANCES);
    expect(r.currentCGPA).toBeNull();
    expect(r.optimizedCGPA).toBeNull();
    expect(r.suggestions).toEqual([]);
  });

  it('converts the weakest modules within the cap and improves CGPA', () => {
    // Core: C(3AU), D(3AU), A(4AU), B(3AU) = 39.5 points / 13 AU. The 12 AU allowance fits C, D and B (9 AU),
    // leaving only the A: 20 points / 4 AU = 5.00, the best reachable.
    const t = term('T1', [mod('C1', 'C'), mod('C2', 'D'), mod('C3', 'A', 4), mod('C4', 'B')], 51);
    const r = optimizeFgo([t], ALLOWANCES);
    expect(r.currentCGPA).toBe((6 + 3 + 20 + 10.5) / 13);
    expect(r.suggestions.map((s) => s.code).sort()).toEqual(['C1', 'C2', 'C4']);
    expect(r.optimizedCGPA).toBe(20 / 4);
    expect(r.allowances[0]?.usedAU).toBe(9);
  });

  it('stays within the cap even when more would help', () => {
    // Four 4-AU D's (16 AU) and one 4-AU A: only 12 AU (three D's) can be converted.
    const t = term('T1', [mod('D1', 'D', 4), mod('D2', 'D', 4), mod('D3', 'D', 4), mod('D4', 'D', 4), mod('A1', 'A', 4)], 60);
    const r = optimizeFgo([t], ALLOWANCES);
    expect(r.suggestions).toHaveLength(3);
    expect(r.allowances[0]?.usedAU).toBe(12);
    expect(r.optimizedCGPA).toBe((4 + 20) / 8);
  });

  it('never suggests a conversion that would lower CGPA', () => {
    const t = term('T1', [mod('A1', 'A'), mod('A2', 'A+'), mod('A3', 'A')], 52);
    const r = optimizeFgo([t], ALLOWANCES);
    expect(r.suggestions).toEqual([]);
    expect(r.optimizedCGPA).toBe(r.currentCGPA);
  });

  it('respects AU already used by S/U grades', () => {
    // 10 AU already used in bucket 1 -> only 2 AU left; a 3 AU module cannot be converted, a 2 AU one can.
    const t = term('T1', [mod('S1', 'S', 10), mod('L1', 'D', 3), mod('L2', 'D', 2), mod('H1', 'A', 4)], 53);
    const r = optimizeFgo([t], ALLOWANCES);
    expect(r.suggestions.map((s) => s.code)).toEqual(['L2']);
  });

  it('respects AU charged by a failed-then-retaken module (retake rule)', () => {
    // 12-AU Core allowance minus 9 AU charged for retaken F's leaves 3 AU.
    const t1 = term('T1', [mod('F1', 'F'), mod('F2', 'F'), mod('F3', 'F')], 54);
    const t2 = term('T2', [mod('F1', 'A'), mod('F2', 'A'), mod('F3', 'A'), mod('W1', 'D'), mod('W2', 'D'), mod('H1', 'A', 4)], 55);
    const r = optimizeFgo([t1, t2], ALLOWANCES);
    expect(fgoUsage([t1, t2], ALLOWANCES)[0]?.usedAU).toBe(9);
    expect(r.suggestions).toHaveLength(1);
    expect(r.allowances[0]?.alreadyUsedAU).toBe(9);
  });

  it('never suggests converting an attempt the retake rule already dropped', () => {
    const t1 = term('T1', [mod('F1', 'F')], 56);
    const t2 = term('T2', [mod('F1', 'A'), mod('Z', 'C')], 57);
    const r = optimizeFgo([t1, t2], ALLOWANCES);
    expect(r.suggestions.every((s) => s.moduleId !== t1.modules[0]!.id)).toBe(true);
  });

  it('keeps the two allowances independent', () => {
    const t = term('T1', [mod('C1', 'D', 12), mod('B1', 'D', 12, 'BDE'), mod('A1', 'A', 4)], 58);
    const r = optimizeFgo([t], ALLOWANCES);
    expect(r.allowances.map((a) => a.suggestions.map((s) => s.code))).toEqual([['C1'], ['B1']]);
  });

  it('handles half-AU modules exactly', () => {
    const t = term('T1', [mod('H1', 'D', 0.5), mod('H2', 'D', 1.5), mod('H3', 'A', 4)], 59);
    const r = optimizeFgo([t], ALLOWANCES);
    expect(r.suggestions.map((s) => s.au).sort()).toEqual([0.5, 1.5]);
  });
});

describe('target CGPA estimator (hand-checked)', () => {
  it('(target x (currentAU + remaining) - currentPoints) / remaining', () => {
    // (4.5 x 55 - 100) / 30
    expect(requiredAverage({ points: 100, au: 25 }, 4.5, 30)).toBe((4.5 * 55 - 100) / 30);
  });
  it('is null when inputs are missing or unusable', () => {
    for (const [t, r] of [[null, 30], [4, null], [Number.NaN, 30], [4, 0], [4, -5]] as const) {
      expect(requiredAverage({ points: 0, au: 0 }, t, r)).toBeNull();
    }
  });
  it('classifies: impossible above 5.00, secured at or below 0, otherwise needed', () => {
    expect(classifyEstimate(null).kind).toBe('incomplete');
    expect(classifyEstimate(5.0001).kind).toBe('impossible');
    expect(classifyEstimate(5).kind).toBe('needed');
    expect(classifyEstimate(0).kind).toBe('secured');
    expect(classifyEstimate(-1.2).kind).toBe('secured');
    expect(classifyEstimate(3.2)).toEqual({ kind: 'needed', required: 3.2 });
  });
});
