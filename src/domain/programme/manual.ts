import type { BucketDef, ModuleType, Programme, Settings, TypeMapping } from '../model';
import type { RequirementInstance } from '../requirements/types';
import { slugify } from '../import/text';

/**
 * A programme made by hand instead of from a file: a name, a cohort and the buckets with their minimum AU. Everything else
 * (modules, requirements) is added in the same editors an imported programme uses. It has no recommended schedule until one
 * is built, which the planner does not need.
 */

export interface ManualBucket {
  label: string;
  requiredAU: number;
  /** What a module counted here is: Core, MPE, ICC or BDE (the types the GPA tools know). */
  kind: ModuleType;
  /** Label of a group this bucket sits under ("ICC" over "Common Core"); empty for a top-level bucket. */
  group?: string;
}

export interface ManualProgrammeInput {
  name: string;
  cohort: string;
  buckets: ManualBucket[];
}

export interface ManualProblem {
  field: 'name' | 'cohort' | 'buckets';
  message: string;
}

export function manualProblems(input: ManualProgrammeInput): ManualProblem[] {
  const out: ManualProblem[] = [];
  if (input.name.trim() === '') out.push({ field: 'name', message: 'Give the programme a name.' });
  if (!/^[A-Za-z]{2}\d{4}$/.test(input.cohort.trim())) out.push({ field: 'cohort', message: 'The cohort looks like AY2025 (two letters and the start year).' });
  if (input.buckets.length === 0) out.push({ field: 'buckets', message: 'Add at least one bucket.' });
  const labels = input.buckets.map((b) => b.label.trim().toLowerCase());
  if (labels.some((l) => l === '')) out.push({ field: 'buckets', message: 'Every bucket needs a name.' });
  if (new Set(labels).size !== labels.length) out.push({ field: 'buckets', message: 'Two buckets have the same name.' });
  if (input.buckets.some((b) => !Number.isFinite(b.requiredAU) || b.requiredAU < 0)) out.push({ field: 'buckets', message: 'Each minimum is a number of AU, 0 or more.' });
  return out;
}

/** Builds a Repository-safe programme id (<= 64 chars) preserving the cohort suffix. */
export const manualId = (input: Pick<ManualProgrammeInput, 'name' | 'cohort'>): string => {
  const cohortSlug = slugify(input.cohort);
  const maxPrefix = Math.max(1, 64 - (cohortSlug ? cohortSlug.length + 1 : 0));
  const prefix = slugify(input.name).slice(0, maxPrefix).replace(/-+$/, '') || 'programme';
  return cohortSlug ? `${prefix}-${cohortSlug}` : prefix.slice(0, 64);
};

export function manualProgramme(input: ManualProgrammeInput, defaults: Settings): Programme {
  const cohort = input.cohort.trim().toUpperCase();
  const id = manualId({ name: input.name, cohort });
  const groups = new Map<string, BucketDef>();
  const top: BucketDef[] = [];
  const typeMap: Record<string, TypeMapping> = {};
  const used = new Set<string>();
  const unique = (base: string) => {
    let n = base || 'bucket';
    for (let i = 2; used.has(n); i++) n = `${base}-${i}`;
    used.add(n);
    return n;
  };
  for (const b of input.buckets) {
    const group = (b.group ?? '').trim();
    const leafId = unique(group ? `${slugify(group)}.${slugify(b.label)}` : slugify(b.label));
    const leaf: BucketDef = { id: leafId, label: b.label.trim(), requiredAU: b.requiredAU };
    typeMap[b.label.trim()] = { type: b.kind, bucketId: leafId };
    if (!group) {
      top.push(leaf);
      continue;
    }
    let g = groups.get(group.toLowerCase());
    if (!g) {
      g = { id: unique(slugify(group)), label: group, requiredAU: 0, children: [] };
      groups.set(group.toLowerCase(), g);
      top.push(g);
    }
    (g.children as BucketDef[]).push(leaf);
    g.requiredAU += b.requiredAU;
  }
  // a plain type name ("Core", "ICC") resolves to the first bucket of that kind
  for (const kind of ['Core', 'MPE', 'ICC', 'BDE'] as const) {
    const first = input.buckets.find((b) => b.kind === kind);
    const entry = first ? typeMap[first.label.trim()] : undefined;
    if (entry) typeMap[kind] ??= entry;
  }
  const flat = (bs: BucketDef[]): BucketDef[] => bs.flatMap((b) => [b, ...flat(b.children ?? [])]);
  const requirements: RequirementInstance[] = [
    { id: 'total', template: 'minAU', label: 'Total', params: { bucket: '*', n: top.reduce((a, b) => a + b.requiredAU, 0) } },
    ...flat(top).map((b): RequirementInstance => ({ id: `bucket-${b.id}`, template: 'minAU', label: b.label, params: { bucket: b.id, n: b.requiredAU } })),
  ];
  return {
    schemaVersion: 2,
    id,
    name: input.name.trim(),
    cohort,
    catalogueId: id,
    totalAU: top.reduce((a, b) => a + b.requiredAU, 0),
    source: { files: [], lastUpdated: '' },
    buckets: top,
    typeMap,
    template: [],
    specialisations: [],
    slots: [],
    requirements,
    notes: { curriculum: [], mpeList: [] },
    defaults: { ...defaults, requirementOverrides: {} },
  };
}
