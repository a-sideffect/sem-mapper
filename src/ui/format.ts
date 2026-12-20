import { ALL_GRADES, type Grade, type GradingType } from '../domain/model';

/** Extracts a user-facing message from any thrown value. */
export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Formats an AU count without trailing ".0" (e.g. 3 -> "3", 1.5 -> "1.5"). */
export const fmtAU = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Formats a GPA / CGPA to 2 decimal places, or an em dash when absent. */
export const fmtGpa = (n: number | null | undefined): string =>
  n === null || n === undefined || Number.isNaN(n) ? '—' : n.toFixed(2);

/** Grades valid for the given grading type. */
export function gradeOptionsFor(gradingType: GradingType): Grade[] {
  return ALL_GRADES.filter((g) =>
    gradingType === 'pass-fail'
      ? g === 'Pass' || g === 'Fail' || g === 'LOA' || g === 'MC' || g === 'Exempted'
      : g !== 'Pass' && g !== 'Fail',
  );
}
