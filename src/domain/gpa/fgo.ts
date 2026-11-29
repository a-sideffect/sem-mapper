import { isCgpaGrade, GRADE_POINTS } from './grades';
import { analyseRetakes, attemptsOf, droppedIds, type Attempt } from './retakes';
import { cgpaOf, computeModuleStats } from './stats';
import type { FgoAllowance, LetterGrade, Term } from '../model';

/**
 * FGO (Flexible Grading Option) handling, ported from the gpa mapper app and generalised to the allowances
 * in Settings (the two 12 AU allowances are data, not code).
 */

export interface FgoUsage {
  allowance: FgoAllowance;
  usedAU: number;
  overCap: boolean;
}

const allowanceOf = (allowances: readonly FgoAllowance[], type: string): FgoAllowance | undefined =>
  allowances.find((a) => (a.types as readonly string[]).includes(type));

/**
 * AU used per allowance. Counts: modules graded S or U, plus (retake rule) an F that a later attempt replaced.
 * Planned modules never count.
 */
export function fgoUsage(terms: readonly Term[], allowances: readonly FgoAllowance[]): FgoUsage[] {
  const used = new Map<string, number>(allowances.map((a) => [a.id, 0]));
  const analysis = analyseRetakes(terms);
  for (const m of attemptsOf(terms)) {
    const charged = m.grade === 'S' || m.grade === 'U' || analysis.superseded.get(m.id) === 'failed-to-fgo';
    if (!charged) continue;
    const a = allowanceOf(allowances, m.type);
    if (a) used.set(a.id, (used.get(a.id) ?? 0) + (Number(m.au) || 0));
  }
  return allowances.map((a) => ({ allowance: a, usedAU: used.get(a.id) ?? 0, overCap: (used.get(a.id) ?? 0) > a.capAU }));
}

// ---- Optimizer ---------------------------------------------------------------------------------------------

export interface FgoCandidate {
  termId: string;
  moduleId: string;
  code: string;
  title: string;
  au: number;
  grade: LetterGrade;
  type: string;
  termLabel: string;
}

export interface FgoAllowanceResult {
  allowance: FgoAllowance;
  alreadyUsedAU: number;
  suggestions: FgoCandidate[];
  /** AU converted by the suggestions. */
  usedAU: number;
}

export interface FgoOptimization {
  currentCGPA: number | null;
  optimizedCGPA: number | null;
  /** One entry per allowance, in settings order. */
  allowances: FgoAllowanceResult[];
  /** All suggestions, allowance by allowance. */
  suggestions: FgoCandidate[];
}

interface KnapsackItem {
  index: number;
  weightUnits: number;
  points: number;
}

/**
 * 0/1 knapsack: for every exactly-achievable total weight up to capacityUnits, the MINIMUM total grade points
 * removable and which items achieve it. (AU are scaled x2 so half-AU modules are integer weights.)
 * Identical to the gpa mapper's knapsackMinPoints.
 */
function knapsackMinPoints(items: readonly KnapsackItem[], capacityUnits: number) {
  const dp: number[] = new Array<number>(capacityUnits + 1).fill(Infinity);
  const picks: (number[] | null)[] = new Array<number[] | null>(capacityUnits + 1).fill(null);
  dp[0] = 0;
  picks[0] = [];
  for (const item of items) {
    for (let w = capacityUnits; w >= item.weightUnits; w--) {
      const prev = w - item.weightUnits;
      if (dp[prev] !== Infinity && (dp[prev] as number) + item.points < (dp[w] as number)) {
        dp[w] = (dp[prev] as number) + item.points;
        picks[w] = (picks[prev] as number[]).concat(item.index);
      }
    }
  }
  return { dp, picks };
}

/**
 * Finds the set of letter-graded modules to convert to S that maximises CGPA without exceeding any allowance
 * (AU already used by S/U grades, and by failed-then-retaken attempts, is subtracted first).
 *
 * Converting a module to S removes it from the CGPA numerator and denominator, so only modules below the
 * resulting CGPA are worth converting. Each allowance is an independent knapsack; the allowances' results are
 * combined by trying every reachable combination of AU used, keeping a strict improvement only, so ties favour
 * using less of the allowance.
 */
export function optimizeFgo(terms: readonly Term[], allowances: readonly FgoAllowance[]): FgoOptimization {
  const analysis = analyseRetakes(terms);
  const dropped = droppedIds(analysis);
  const all: Attempt[] = attemptsOf(terms);
  const overall = computeModuleStats(all, dropped);
  const usage = fgoUsage(terms, allowances);

  if (overall.au === 0) {
    return {
      currentCGPA: null,
      optimizedCGPA: null,
      allowances: usage.map((u) => ({ allowance: u.allowance, alreadyUsedAU: u.usedAU, suggestions: [], usedAU: 0 })),
      suggestions: [],
    };
  }
  const currentCGPA = overall.points / overall.au;

  const candidates = all.filter((a) => !dropped.has(a.id) && isCgpaGrade(a.grade));
  const perAllowance = usage.map((u) => {
    const cands = candidates.filter((c) => (u.allowance.types as readonly string[]).includes(c.type));
    const availUnits = Math.max(0, Math.round((u.allowance.capAU - u.usedAU) * 2));
    const items: KnapsackItem[] = cands.map((c, i) => ({
      index: i,
      weightUnits: Math.round(c.au * 2),
      points: GRADE_POINTS[c.grade as LetterGrade] * c.au,
    }));
    return { cands, availUnits, ks: knapsackMinPoints(items, availUnits) };
  });

  let best: { cgpa: number; picks: number[][] } = { cgpa: currentCGPA, picks: perAllowance.map(() => []) };

  const search = (k: number, removedPoints: number, removedUnits: number, picks: number[][]): void => {
    if (k === perAllowance.length) {
      const removedAU = removedUnits / 2;
      const newAU = overall.au - removedAU;
      if (newAU <= 0) return;
      const newCgpa = (overall.points - removedPoints) / newAU;
      if (newCgpa > best.cgpa + 1e-9) best = { cgpa: newCgpa, picks };
      return;
    }
    const p = perAllowance[k] as (typeof perAllowance)[number];
    for (let w = 0; w <= p.availUnits; w++) {
      const cost = p.ks.dp[w] as number;
      if (cost === Infinity) continue;
      search(k + 1, removedPoints + cost, removedUnits + w, [...picks, p.ks.picks[w] as number[]]);
    }
  };
  search(0, 0, 0, []);

  const toCandidate = (a: Attempt): FgoCandidate => ({
    termId: a.termId,
    moduleId: a.id,
    code: a.code,
    title: a.title,
    au: a.au,
    grade: a.grade as LetterGrade,
    type: a.type,
    termLabel: a.termLabel,
  });
  const results: FgoAllowanceResult[] = usage.map((u, k) => {
    const chosen = ((best.picks[k] ?? []) as number[]).map((i) => toCandidate((perAllowance[k] as (typeof perAllowance)[number]).cands[i] as Attempt));
    return {
      allowance: u.allowance,
      alreadyUsedAU: u.usedAU,
      suggestions: chosen,
      usedAU: chosen.reduce((s, c) => s + c.au, 0),
    };
  });

  return {
    currentCGPA,
    optimizedCGPA: best.cgpa,
    allowances: results,
    suggestions: results.flatMap((r) => r.suggestions),
  };
}

/** CGPA if every conversion in `result` were applied (what the optimizer promises). */
export function cgpaAfterConversions(terms: readonly Term[], moduleIds: ReadonlySet<string>): number | null {
  const analysis = analyseRetakes(terms);
  const dropped = droppedIds(analysis);
  const remaining = attemptsOf(terms).filter((a) => !moduleIds.has(a.id));
  return cgpaOf(computeModuleStats(remaining, dropped));
}
