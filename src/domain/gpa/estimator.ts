import type { ModuleStats } from './stats';

/**
 * Average grade point needed across the remaining graded AU to reach the target CGPA:
 *   required = (target x (currentAU + remainingAU) - currentPoints) / remainingAU
 * Returns null when the inputs are missing or not usable (same conditions as the gpa mapper app).
 */
export function requiredAverage(
  stats: Pick<ModuleStats, 'points' | 'au'>,
  target: number | null,
  remainingAU: number | null,
): number | null {
  if (target === null || remainingAU === null || Number.isNaN(target) || Number.isNaN(remainingAU) || remainingAU <= 0) return null;
  const finalAU = stats.au + remainingAU;
  const requiredPoints = target * finalAU - stats.points;
  return requiredPoints / remainingAU;
}

export type EstimateOutcome =
  | { kind: 'incomplete' }
  | { kind: 'impossible'; required: number }
  | { kind: 'secured'; required: number }
  | { kind: 'needed'; required: number };

/** Maximum grade point available per AU. */
export const MAX_GRADE_POINT = 5.0;

/** What the estimator should tell the student: not enough input, impossible (> 5.00), already secured (<= 0), or a figure. */
export function classifyEstimate(required: number | null): EstimateOutcome {
  if (required === null) return { kind: 'incomplete' };
  if (required > MAX_GRADE_POINT) return { kind: 'impossible', required };
  if (required <= 0) return { kind: 'secured', required };
  return { kind: 'needed', required };
}
