import type { Programme, Settings } from '../model';
import type { AwardParams } from './templates/award';
import type { ConsecutivePartsConstraint, ExclusiveTermConstraint, FixedSlotsConstraint, NoExchangeConstraint, TermConstraintParams } from './templates/termConstraint';
import type { BandDef, DistinctionParams } from './templates/honours';
import type { RequirementInstance } from './types';

type WithOverrides = { requirementOverrides?: Settings['requirementOverrides'] };

/** The programme's requirements with the student's edits laid over their parameters (top-level keys replace). */
export function effectiveRequirements(programme: Pick<Programme, 'requirements'>, settings: WithOverrides): RequirementInstance[] {
  const overrides = settings.requirementOverrides ?? {};
  return programme.requirements.map((r) => {
    const o = overrides[r.id];
    if (!o || typeof r.params !== 'object' || r.params === null) return r;
    return { ...r, params: { ...(r.params as Record<string, unknown>), ...o } };
  });
}

const paramsOf = <P>(r: RequirementInstance): P => r.params as P;

/** The first instance of a template, with its parameters. */
export function firstOf<P>(reqs: readonly RequirementInstance[], template: string, pick?: (p: P) => boolean): { instance: RequirementInstance; params: P } | null {
  for (const r of reqs) {
    if (r.template !== template) continue;
    const p = paramsOf<P>(r);
    if (!pick || pick(p)) return { instance: r, params: p };
  }
  return null;
}

/** How many MPE-style courses are needed and how many of them must match a level pattern, for the bucket that has MPE slots. */
export interface SlotRule {
  bucketId: string;
  count: number;
  countInstanceId: string;
  /** "At least n courses matching pattern", e.g. 4 of SC4*. */
  levels: { instanceId: string; pattern: string; n: number }[];
  /** Bucket that extra courses count in once the count is met, from a spill requirement. */
  spillTo: string | null;
}

/** The rules the audit, suggestions and graduation check read. Everything comes from requirement instances. */
export interface RuleParams {
  requirements: RequirementInstance[];
  /**
   * Minimum AU by leaf or parent bucket id; '*' is the whole programme. Where a bucket can be met in more than one way (a choice
   * whose every path sets an AU minimum for it, such as 135 or 136 AU) this is the LOWEST figure, the least that can be enough.
   */
  minimumAU: Map<string, number>;
  /** The figures a choice allows for a bucket, lowest first (only where there is more than one). */
  alternativeAU: Map<string, number[]>;
  slotRule: SlotRule | null;
  award: AwardParams | null;
  awardInstanceId: string | null;
  honours: { bands: BandDef[]; distinction: DistinctionParams | null; distinctionLabel: string | null };
  internship: (ExclusiveTermConstraint & { instanceId: string }) | null;
  csl: (ConsecutivePartsConstraint & { instanceId: string }) | null;
  fyp: (FixedSlotsConstraint & { instanceId: string }) | null;
  /** What cannot be done on exchange (buckets and codes), or null when the programme names nothing. */
  noExchange: (NoExchangeConstraint & { instanceId: string }) | null;
}

export function ruleParams(programme: Pick<Programme, 'requirements' | 'slots'>, settings: WithOverrides): RuleParams {
  const requirements = effectiveRequirements(programme, settings);
  const minimumAU = new Map<string, number>();
  for (const r of requirements) {
    if (r.template !== 'minAU') continue;
    const p = paramsOf<{ bucket: string; n: number }>(r);
    minimumAU.set(p.bucket, p.n);
  }
  // a choice between ways to meet a bucket's minimum: every path must set an AU minimum for that bucket
  const alternativeAU = new Map<string, number[]>();
  for (const r of requirements) {
    if (r.template !== 'alternativePaths') continue;
    const paths = (paramsOf<{ paths?: { requirements?: RequirementInstance[] }[] }>(r).paths ?? []).map((p) =>
      (p.requirements ?? []).filter((x) => x.template === 'minAU').map((x) => paramsOf<{ bucket: string; n: number }>(x)),
    );
    const buckets = paths[0]?.map((x) => x.bucket) ?? [];
    for (const bucket of buckets) {
      const figures = paths.map((list) => list.find((x) => x.bucket === bucket)?.n);
      if (!figures.every((n): n is number => typeof n === 'number' && Number.isFinite(n))) continue;
      const sorted = [...new Set(figures)].sort((a, b) => a - b);
      if (!minimumAU.has(bucket)) minimumAU.set(bucket, sorted[0] as number);
      if (sorted.length > 1 && !alternativeAU.has(bucket)) alternativeAU.set(bucket, sorted);
    }
  }

  let slotRule: SlotRule | null = null;
  const slotBucket = programme.slots.find((s) => s.kind === 'mpe')?.bucketId;
  if (slotBucket !== undefined) {
    const count = firstOf<{ bucket: string; n: number }>(requirements, 'slotCount', (p) => p.bucket === slotBucket);
    if (count) {
      const levels = requirements
        .filter((r) => r.template === 'minCount' && paramsOf<{ bucket: string }>(r).bucket === slotBucket)
        .map((r) => ({ instanceId: r.id, pattern: paramsOf<{ codePattern: string }>(r).codePattern, n: paramsOf<{ n: number }>(r).n }));
      const spill = firstOf<{ fromBucket: string; toBucket: string }>(requirements, 'spill', (p) => p.fromBucket === slotBucket);
      slotRule = { bucketId: slotBucket, count: count.params.n, countInstanceId: count.instance.id, levels, spillTo: spill?.params.toBucket ?? null };
    }
  }

  const award = firstOf<AwardParams>(requirements, 'award');
  const bands = firstOf<{ bands: BandDef[] }>(requirements, 'honoursBand');
  const dist = firstOf<DistinctionParams>(requirements, 'distinction');
  const constraint = <T extends TermConstraintParams['kind']>(kind: T) => {
    const hit = firstOf<TermConstraintParams>(requirements, 'termConstraint', (p) => p.kind === kind);
    return hit ? ({ ...hit.params, instanceId: hit.instance.id } as Extract<TermConstraintParams, { kind: T }> & { instanceId: string }) : null;
  };
  return {
    requirements,
    minimumAU,
    alternativeAU,
    slotRule,
    award: award?.params ?? null,
    awardInstanceId: award?.instance.id ?? null,
    honours: { bands: bands?.params.bands ?? [], distinction: dist?.params ?? null, distinctionLabel: dist?.instance.label ?? null },
    internship: constraint('exclusive-term'),
    csl: constraint('consecutive-parts'),
    fyp: constraint('fixed-slots'),
    noExchange: constraint('no-exchange'),
  };
}

/** Codes FGO cannot be used on: the final year project and the internship (NTU Academic Handbook, 6.3.6). */
export function fgoExcludedCodes(programme: Pick<Programme, 'requirements' | 'slots'>, settings: WithOverrides): string[] {
  const rp = ruleParams(programme, settings);
  return [rp.fyp?.code, rp.honours.distinction?.moduleCode, rp.internship?.code].filter((c): c is string => typeof c === 'string' && c.trim() !== '');
}

/** Renders a code pattern the way curriculum sheets write it: SC4* becomes SC4xxx. */
export function patternLabel(pattern: string): string {
  return pattern.replace(/(\d)\*/g, (_, d: string) => `${d}xxx`);
}
