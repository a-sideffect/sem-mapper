import type { Grade, Term } from '../model';
import { GRADE_POINTS, isCgpaGrade } from './grades';
import { analyseRetakes, attemptsOf, droppedIds } from './retakes';

export interface ModuleStats {
  /** sum(gradePoint x AU) over CGPA-counting grades. */
  points: number;
  /** sum(AU) over CGPA-counting grades: the CGPA denominator. */
  au: number;
  /**
   * AU earned toward graduation: letter grades other than F, plus S and Pass.
   * (The gpa mapper app also counted the AU of an F here; it never displayed this figure, so it is corrected.)
   */
  completedAU: number;
}

export interface GradedItem {
  id?: string;
  au: number;
  grade: Grade;
}

/** Same arithmetic, in the same order, as the gpa mapper's computeModuleStats. */
export function computeModuleStats(modules: readonly GradedItem[], dropped?: ReadonlySet<string>): ModuleStats {
  let points = 0;
  let au = 0;
  let completedAU = 0;
  for (const m of modules) {
    if (dropped && m.id !== undefined && dropped.has(m.id)) continue;
    const auVal = Number(m.au) || 0;
    if (isCgpaGrade(m.grade)) {
      points += GRADE_POINTS[m.grade] * auVal;
      au += auVal;
      if (m.grade !== 'F') completedAU += auVal;
    } else if (m.grade === 'S' || m.grade === 'Pass') {
      completedAU += auVal; // AU banked, but no effect on CGPA
    }
    // 'U', 'Fail', LOA, MC, Exempted contribute nothing
  }
  return { points, au, completedAU };
}

/** Stats over every completed module in the given terms, applying the retake rules within those terms. */
export function statsForTerms(terms: readonly Term[]): ModuleStats {
  const dropped = droppedIds(analyseRetakes(terms));
  return computeModuleStats(attemptsOf(terms), dropped);
}

/** Overall stats across all terms. */
export function overallStats(terms: readonly Term[]): ModuleStats {
  return statsForTerms(terms);
}

export const cgpaOf = (s: ModuleStats): number | null => (s.au > 0 ? s.points / s.au : null);

/** GPA of one term, counting only that term's own completed modules. */
export function termGPA(term: Term): number | null {
  return cgpaOf(statsForTerms([term]));
}

/** CGPA after terms[0..index], as it stood then (a later retake does not change an earlier CGPA). */
export function cumulativeCGPA(terms: readonly Term[], index: number): number | null {
  return cgpaOf(statsForTerms(terms.slice(0, index + 1)));
}

export interface TermSummary {
  termId: string;
  label: string;
  slot: string | null;
  gpa: number | null;
  cgpa: number | null;
  /** Graded AU in this term (the GPA denominator). */
  gradedAU: number;
  completedModules: number;
  plannedModules: number;
}

export function termSummaries(terms: readonly Term[]): TermSummary[] {
  return terms.map((t, i) => ({
    termId: t.id,
    label: t.label,
    slot: t.slot ?? null,
    gpa: termGPA(t),
    cgpa: cumulativeCGPA(terms, i),
    gradedAU: statsForTerms([t]).au,
    completedModules: attemptsOf([t]).length,
    plannedModules: t.modules.filter((m) => m.status === 'planned').length,
  }));
}

export interface SeriesPoint {
  termId: string;
  label: string;
  /** Rounded to 2 decimals, as plotted by the gpa mapper chart. */
  gpa: number | null;
  cgpa: number | null;
}

const round2 = (n: number | null): number | null => (n === null ? null : Number(n.toFixed(2)));

/** Data for the GPA / CGPA progression chart. */
export function gpaSeries(terms: readonly Term[]): SeriesPoint[] {
  return termSummaries(terms).map((s) => ({ termId: s.termId, label: s.label, gpa: round2(s.gpa), cgpa: round2(s.cgpa) }));
}
