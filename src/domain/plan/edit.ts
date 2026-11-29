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

export function withEstimator(plan: Plan, targetCGPA: number | null, remainingAU: number | null): Plan {
  return { ...plan, gpa: { targetCGPA, remainingAU } };
}
