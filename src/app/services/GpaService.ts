import {
  analyseRetakes,
  cgpaOf,
  classifyEstimate,
  cgpaAfterConversions,
  fgoTotal,
  fgoUsage,
  repeatedPasses,
  gpaSeries,
  optimizeFgo,
  overallStats,
  compareToPace,
  plannedGpa,
  type PaceComparison,
  type PlannedGpa,
  requiredAverage,
  termSummaries,
  type EstimateOutcome,
  type FgoOptimization,
  type FgoTotal,
  type FgoUsage,
  type RepeatedPass,
  type ModuleStats,
  type RetakeAnalysis,
  type SeriesPoint,
  type TermSummary,
} from '../../domain/gpa';
import type { Plan, Programme, Settings } from '../../domain/model';
import { fgoConversions, withEstimator, withFgoConversions, withoutFgoConversions } from '../../domain/plan/edit';
import { fgoExcludedCodes } from '../../domain/requirements/resolve';
import type { LoadedPlan, PlanService } from './PlanService';

export interface GpaSummary {
  overall: ModuleStats;
  cgpa: number | null;
  fgo: FgoUsage[];
  /** Use of the overall FGO limit, or null when the settings have none. */
  fgoTotal: FgoTotal | null;
  /** Modules passed in more than one term (probably entered twice), and the CGPA if each counted once; null when there are none. */
  repeated: { modules: RepeatedPass[]; cgpaOnce: number | null } | null;
  terms: TermSummary[];
  series: SeriesPoint[];
  retakes: RetakeAnalysis;
  estimate: { required: number | null; outcome: EstimateOutcome };
}

/** CGPA, FGO, estimator and chart figures for a plan. The calculations are pure; only the apply methods write. */
export class GpaService {
  constructor(
    private readonly plans: PlanService,
    private readonly programme: Pick<Programme, 'requirements' | 'slots'>,
  ) {}

  summarize(plan: Plan, settings: Settings): GpaSummary {
    const overall = overallStats(plan.terms);
    const required = requiredAverage(overall, plan.gpa.targetCGPA, plan.gpa.remainingAU);
    const fgo = fgoUsage(plan.terms, settings.fgo.allowances);
    const repeated = repeatedPasses(plan.terms);
    return {
      overall,
      cgpa: cgpaOf(overall),
      fgo,
      fgoTotal: fgoTotal(fgo, settings.fgo.totalCapAU),
      repeated: repeated.length === 0 ? null : { modules: repeated, cgpaOnce: cgpaAfterConversions(plan.terms, new Set(repeated.flatMap((r) => r.extras.map((a) => a.id)))) },
      terms: termSummaries(plan.terms),
      series: gpaSeries(plan.terms),
      retakes: analyseRetakes(plan.terms),
      estimate: { required, outcome: classifyEstimate(required) },
    };
  }

  /**
   * What-if per term: the GPA the term's planned modules would earn at their expected grades, against the pace the
   * target-CGPA estimator says is needed. Keyed by term id; terms without planned modules are left out.
   */
  paceByTerm(plan: Plan): Map<string, { planned: PlannedGpa; pace: PaceComparison }> {
    const required = requiredAverage(overallStats(plan.terms), plan.gpa.targetCGPA, plan.gpa.remainingAU);
    const out = new Map<string, { planned: PlannedGpa; pace: PaceComparison }>();
    for (const t of plan.terms) {
      const planned = plannedGpa(t);
      if (planned.count > 0) out.set(t.id, { planned, pace: compareToPace(planned, required) });
    }
    return out;
  }

  /** The estimator verdict for target/remaining values typed in (not yet saved). */
  estimate(plan: Plan, targetCGPA: number | null, remainingAU: number | null): { required: number | null; outcome: EstimateOutcome } {
    const required = requiredAverage(overallStats(plan.terms), targetCGPA, remainingAU);
    return { required, outcome: classifyEstimate(required) };
  }

  optimize(plan: Plan, settings: Settings): FgoOptimization {
    return optimizeFgo(plan.terms, settings.fgo.allowances, { totalCapAU: settings.fgo.totalCapAU, excludedCodes: fgoExcludedCodes(this.programme, settings) });
  }

  /**
   * Converts the optimizer's suggestions (to S, or to U for an F). Only modules that still hold the letter grade the optimizer saw
   * are changed, so a suggestion made before an edit can't overwrite something newer.
   */
  async applyOptimization(current: LoadedPlan, result: FgoOptimization): Promise<{ saved: LoadedPlan; changed: number }> {
    const byId = new Map(current.plan.terms.flatMap((t) => t.modules.map((m) => [m.id, m] as const)));
    const ids: string[] = [];
    for (const s of result.suggestions) {
      const m = byId.get(s.moduleId);
      if (m && m.status === 'completed' && m.grade === s.grade) ids.push(s.moduleId);
    }
    if (ids.length === 0) return { saved: current, changed: 0 };
    return { saved: await this.plans.save(withFgoConversions(current.plan, ids), current.revision), changed: ids.length };
  }

  /** How many modules the optimizer has converted that could be put back. */
  optimizerChanges(plan: Plan): number {
    return fgoConversions(plan).length;
  }

  /** Puts the modules the optimizer changed back to their earlier grades. */
  async resetOptimization(current: LoadedPlan): Promise<{ saved: LoadedPlan; restored: number }> {
    const { plan, restored } = withoutFgoConversions(current.plan);
    const changed = plan.terms.some((t, i) => t.modules.some((m, j) => m !== current.plan.terms[i]?.modules[j]));
    if (!changed) return { saved: current, restored: 0 };
    return { saved: await this.plans.save(plan, current.revision), restored };
  }

  setEstimator(current: LoadedPlan, targetCGPA: number | null, remainingAU: number | null): Promise<LoadedPlan> {
    return this.plans.save(withEstimator(current.plan, targetCGPA, remainingAU), current.revision);
  }
}
