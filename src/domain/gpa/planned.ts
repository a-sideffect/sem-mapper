import type { Term } from '../model';
import { computeModuleStats, type GradedItem } from './stats';

/** What a term's planned modules would score if they got their expected grades. Same arithmetic as the gpa mapper's sandbox. */
export interface PlannedGpa {
  /** Planned modules in the term. */
  count: number;
  /** Planned modules that have an expected grade. */
  withExpectedGrade: number;
  /** GPA over the planned modules whose expected grade counts toward CGPA; null when none do. */
  gpa: number | null;
  gradedAU: number;
}

export function plannedGpa(term: Pick<Term, 'modules'>): PlannedGpa {
  const planned = term.modules.filter((m) => m.status === 'planned');
  const graded: GradedItem[] = planned.flatMap((m) => (m.expectedGrade ? [{ au: m.au, grade: m.expectedGrade }] : []));
  const s = computeModuleStats(graded);
  return { count: planned.length, withExpectedGrade: graded.length, gpa: s.au > 0 ? s.points / s.au : null, gradedAU: s.au };
}

export type PaceComparison =
  | { kind: 'no-target' }
  | { kind: 'no-planned' }
  | { kind: 'no-grades' }
  | { kind: 'no-points' }
  | { kind: 'on-track'; plannedGpa: number; required: number; margin: number }
  | { kind: 'behind'; plannedGpa: number; required: number; margin: number };

/** Planned GPA against the pace the target-CGPA estimator says is needed (same test as the gpa mapper: planned >= required). */
export function compareToPace(planned: PlannedGpa, required: number | null): PaceComparison {
  if (required === null) return { kind: 'no-target' };
  if (planned.count === 0) return { kind: 'no-planned' };
  if (planned.withExpectedGrade === 0) return { kind: 'no-grades' };
  if (planned.gpa === null) return { kind: 'no-points' };
  const margin = Math.abs(planned.gpa - required);
  return planned.gpa >= required
    ? { kind: 'on-track', plannedGpa: planned.gpa, required, margin }
    : { kind: 'behind', plannedGpa: planned.gpa, required, margin };
}
