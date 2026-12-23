import { fgoGrade } from '../gpa/fgo';
import type { Grade, Plan, PlanModule } from '../model';

export function emptyPlan(id: string, programmeId: string, name = 'My plan'): Plan {
  return {
    id,
    name,
    programmeId,
    terms: [],
    manualModules: [],
    bucketOverrides: {},
    specialisationOverrides: {},
    exchangeMappings: [],
    gpa: { targetCGPA: null, remainingAU: null },
  };
}

/** Sets the actual grade of the given completed modules. Returns a new plan; unknown ids are ignored. */
export function withGrades(plan: Plan, changes: Readonly<Record<string, Grade>>): Plan {
  return {
    ...plan,
    terms: plan.terms.map((t) => ({
      ...t,
      modules: t.modules.map((m): PlanModule => {
        const g = changes[m.id];
        if (g === undefined) return m;
        return { ...m, grade: g, gradingType: g === 'Pass' || g === 'Fail' ? 'pass-fail' : 'letter' };
      }),
    })),
  };
}

/**
 * Converts modules for the FGO optimizer (A to D becomes S, an F becomes U and earns no AU), remembering each one's grade before so the optimizer can be reset. A module that is
 * already remembered keeps its first grade.
 */
export function withFgoConversions(plan: Plan, ids: readonly string[]): Plan {
  const set = new Set(ids);
  return {
    ...plan,
    terms: plan.terms.map((t) => ({
      ...t,
      modules: t.modules.map((m): PlanModule => (set.has(m.id) && m.grade !== undefined ? { ...m, fgoFrom: m.fgoFrom ?? m.grade, grade: fgoGrade(m.fgoFrom ?? m.grade), gradingType: 'letter' } : m)),
    })),
  };
}

/** The module still has the grade the optimizer gave it. An F used to be stored as S, so that is recognised too. */
const stillConverted = (m: PlanModule): boolean => m.fgoFrom !== undefined && (m.grade === 'S' || m.grade === fgoGrade(m.fgoFrom));

/** The modules the optimizer changed that are still converted, so they can be put back. */
export function fgoConversions(plan: Plan): PlanModule[] {
  return plan.terms.flatMap((t) => t.modules).filter(stillConverted);
}

/**
 * Puts every module the optimizer changed back to the grade it had. A module whose grade the student has changed since is left as
 * it is (it just stops being remembered). Returns how many were put back.
 */
export function withoutFgoConversions(plan: Plan): { plan: Plan; restored: number } {
  let restored = 0;
  const terms = plan.terms.map((t) => ({
    ...t,
    modules: t.modules.map((m): PlanModule => {
      if (m.fgoFrom === undefined) return m;
      const { fgoFrom, ...rest } = m;
      if (!stillConverted(m)) return rest;
      restored++;
      return { ...rest, grade: fgoFrom, gradingType: fgoFrom === 'Pass' || fgoFrom === 'Fail' ? 'pass-fail' : 'letter' };
    }),
  }));
  return { plan: { ...plan, terms }, restored };
}

export function withEstimator(plan: Plan, targetCGPA: number | null, remainingAU: number | null): Plan {
  return { ...plan, gpa: { targetCGPA, remainingAU } };
}
