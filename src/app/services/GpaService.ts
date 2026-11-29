import {
  analyseRetakes,
  cgpaOf,
  classifyEstimate,
  fgoUsage,
  gpaSeries,
  optimizeFgo,
  overallStats,
  requiredAverage,
  termSummaries,
  type EstimateOutcome,
  type FgoOptimization,
  type FgoUsage,
  type ModuleStats,
  type RetakeAnalysis,
  type SeriesPoint,
  type TermSummary,
} from '../../domain/gpa';
import type { Plan, Settings } from '../../domain/model';
import { withEstimator, withGrades } from '../../domain/plan/edit';
import type { LoadedPlan, PlanService } from './PlanService';

export interface GpaSummary {
  overall: ModuleStats;
  cgpa: number | null;
  fgo: FgoUsage[];
  terms: TermSummary[];
  series: SeriesPoint[];
  retakes: RetakeAnalysis;
  estimate: { required: number | null; outcome: EstimateOutcome };
}

/** CGPA, FGO, estimator and chart figures for a plan. The calculations are pure; only the apply methods write. */
export class GpaService {
  constructor(private readonly plans: PlanService) {}

  summarize(plan: Plan, settings: Settings): GpaSummary {
    const overall = overallStats(plan.terms);
    const required = requiredAverage(overall, plan.gpa.targetCGPA, plan.gpa.remainingAU);
    return {
      overall,
      cgpa: cgpaOf(overall),
      fgo: fgoUsage(plan.terms, settings.fgo.allowances),
      terms: termSummaries(plan.terms),
      series: gpaSeries(plan.terms),
      retakes: analyseRetakes(plan.terms),
      estimate: { required, outcome: classifyEstimate(required) },
    };
  }

  /** The estimator verdict for target/remaining values typed in (not yet saved). */
  estimate(plan: Plan, targetCGPA: number | null, remainingAU: number | null): { required: number | null; outcome: EstimateOutcome } {
    const required = requiredAverage(overallStats(plan.terms), targetCGPA, remainingAU);
    return { required, outcome: classifyEstimate(required) };
  }

  optimize(plan: Plan, settings: Settings): FgoOptimization {
    return optimizeFgo(plan.terms, settings.fgo.allowances);
  }

  /**
   * Converts the optimizer's suggestions to S. Only modules that still hold the letter grade the optimizer saw
   * are changed, so a suggestion made before an edit can't overwrite something newer.
   */
  async applyOptimization(current: LoadedPlan, result: FgoOptimization): Promise<{ saved: LoadedPlan; changed: number }> {
    const byId = new Map(current.plan.terms.flatMap((t) => t.modules.map((m) => [m.id, m] as const)));
    const changes: Record<string, 'S'> = {};
    for (const s of result.suggestions) {
      const m = byId.get(s.moduleId);
      if (m && m.status === 'completed' && m.grade === s.grade) changes[s.moduleId] = 'S';
    }
    const changed = Object.keys(changes).length;
    if (changed === 0) return { saved: current, changed: 0 };
    return { saved: await this.plans.save(withGrades(current.plan, changes), current.revision), changed };
  }

  setEstimator(current: LoadedPlan, targetCGPA: number | null, remainingAU: number | null): Promise<LoadedPlan> {
    return this.plans.save(withEstimator(current.plan, targetCGPA, remainingAU), current.revision);
  }
}
