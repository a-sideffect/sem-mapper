import type { BucketDef, CatalogueFile, HonoursBand, ModuleDef, Programme, ProgrammeRecord, Settings, SlotDef } from '../model';
import { PROGRAMME_SCHEMA_VERSION } from '../model';
import type { RequirementInstance } from '../requirements/types';

/** The v1 settings defaults: v2 Settings plus the three groups that became requirement parameters. */
export type SettingsV1 = Omit<Settings, 'requirementOverrides'> & {
  mpe: { count: number; minLevel4000: number };
  specialisation: { minCourses: number; minAU: number; maxAwarded: number; maxGenericMPEs: number; maxGenericMPEsPerSpecialisation: number; maxPassFailMPEsPerSpecialisation: number };
  honours: { bands: HonoursBand[]; highestDistinction: { minCGPA: number; minFypGrade: string } };
};

/** The v1 programme file: everything in Programme except the v2 additions, with v1 settings defaults. */
export type ProgrammeV1 = Omit<Programme, 'slots' | 'requirements' | 'schemaVersion' | 'defaults' | 'mpe' | 'special'> & {
  schemaVersion: number;
  defaults: SettingsV1;
  mpe: NonNullable<Programme['mpe']>;
  special: NonNullable<Programme['special']>;
};

function walk(buckets: readonly BucketDef[], visit: (b: BucketDef) => void): void {
  for (const b of buckets) {
    visit(b);
    if (b.children) walk(b.children, visit);
  }
}

function findLabel(buckets: readonly BucketDef[], id: string): string {
  let found = id;
  walk(buckets, (b) => {
    if (b.id === id) found = b.label;
  });
  return found;
}

/** The letters before the digits of the most common MPE-list code (SC for SC4015), used to write a level pattern like SC4*. */
function mpePrefix(modules: readonly ModuleDef[]): string {
  const counts = new Map<string, number>();
  for (const m of modules) {
    if (!m.mpeList) continue;
    const p = /^[A-Za-z]+/.exec(m.code)?.[0]?.toUpperCase();
    if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  let best = '';
  let n = 0;
  for (const [p, c] of counts) if (c > n) [best, n] = [p, c];
  return best;
}

/** Slots as data, read from the v1 schedule: MPE places, BDE places and CSL parts. */
export function slotsFromTemplate(p: ProgrammeV1): SlotDef[] {
  const out: SlotDef[] = [];
  let bde = 0;
  const cslBucket = p.typeMap['CSL']?.bucketId ?? 'icc.csl';
  for (const term of p.template) {
    for (const item of term.items) {
      if (item.kind === 'mpe-slot') {
        const levels = p.mpe.slots.find((s) => s.id === item.slotId)?.allowedLevels;
        out.push({ id: item.slotId, kind: 'mpe', bucketId: 'mpe', au: item.au, termSlot: term.slot, ...(levels ? { allowedLevels: levels } : {}) });
      } else if (item.kind === 'bde-slot') {
        bde++;
        out.push({ id: `BDE-${bde}`, kind: 'bde', bucketId: 'bde', au: item.au, termSlot: term.slot });
      } else if (item.kind === 'csl') {
        out.push({ id: `CSL-${item.part}`, kind: 'csl', bucketId: cslBucket, au: item.au, termSlot: term.slot, part: item.part });
      }
    }
  }
  return out;
}

/** The v1 fixed parameters (Settings.mpe, Settings.specialisation, Programme.special, honours) written as requirement instances. */
export function requirementsFromV1(p: ProgrammeV1, modules: readonly ModuleDef[]): RequirementInstance[] {
  const d = p.defaults;
  const out: RequirementInstance[] = [];
  out.push({ id: 'total', template: 'minAU', label: 'Total', params: { bucket: '*', n: p.totalAU } });
  walk(p.buckets, (b) => out.push({ id: `bucket-${b.id}`, template: 'minAU', label: b.label, params: { bucket: b.id, n: b.requiredAU } }));
  const prefix = mpePrefix(modules);
  out.push({ id: 'mpe-count', template: 'slotCount', label: 'MPE courses', params: { bucket: 'mpe', n: d.mpe.count } });
  out.push({ id: 'mpe-level-4', template: 'minCount', label: 'MPE courses at level 4', params: { bucket: 'mpe', codePattern: `${prefix}4*`, n: d.mpe.minLevel4000 } });
  out.push({ id: 'mpe-spill', template: 'spill', label: 'Extra MPEs count as BDE', params: { fromBucket: 'mpe', toBucket: 'bde', whenSatisfied: 'mpe-count' } });
  out.push({
    id: 'specialisations',
    template: 'award',
    label: 'Specialisations',
    params: {
      lists: p.specialisations.map((s) => ({ id: s.id, name: s.name, codes: s.moduleCodes })),
      minCourses: d.specialisation.minCourses,
      minAU: d.specialisation.minAU,
      maxAwards: d.specialisation.maxAwarded,
      noDoubleCount: true,
      maxPassFailPerList: d.specialisation.maxPassFailMPEsPerSpecialisation,
      maxGenericPerList: d.specialisation.maxGenericMPEsPerSpecialisation,
      maxGenericTotal: d.specialisation.maxGenericMPEs,
      countedBuckets: ['mpe', 'bde'],
    },
  });
  const i = p.special.internship;
  out.push({ id: 'internship', template: 'termConstraint', label: 'Professional internship', params: { kind: 'exclusive-term', name: 'the internship', code: i.code, requireLetterGrade: i.graded, allowedTermKinds: i.allowedTermKinds } });
  const csl = p.special.csl;
  const cslBucketLabel = findLabel(p.buckets, p.typeMap['CSL']?.bucketId ?? 'icc.csl');
  const cslName = /\(([^)]+)\)\s*$/.exec(cslBucketLabel)?.[1] ?? cslBucketLabel;
  // v1 counted all CSL AU in part 1. v2 makes it a setting (requirement "csl", parameter countedInPart); the default is part 2.
  out.push({
    id: 'csl',
    template: 'termConstraint',
    label: 'Community Service Learning',
    params: { kind: 'consecutive-parts', name: cslName, bucket: p.typeMap['CSL']?.bucketId ?? 'icc.csl', partCount: csl.parts.length, totalAU: csl.totalAU, countedInPart: 2, forbiddenModes: ['internship', 'exchange'], regularOnly: true },
  });
  out.push({ id: 'fyp', template: 'termConstraint', label: 'Final year project', params: { kind: 'fixed-slots', code: p.special.fyp.code, parts: p.special.fyp.parts.map((x) => ({ slot: x.slot, au: x.au })) } });
  out.push({ id: 'honours-bands', template: 'honoursBand', label: 'Honours', params: { bands: d.honours.bands.map((b) => ({ label: b.label, minCGPA: b.minCGPA })) } });
  out.push({
    id: 'distinction',
    template: 'distinction',
    label: 'Highest Distinction',
    params: { minCGPA: d.honours.highestDistinction.minCGPA, moduleCode: p.special.fyp.code, minGrade: d.honours.highestDistinction.minFypGrade },
  });
  return out;
}

/**
 * Wraps the v1 CE files as a v2 programme record (one version). Used while v1 data is still built in; after the import pipeline
 * can produce the programme from the user's files, this is only needed to read older data.
 */
export function programmeFromV1(v1: ProgrammeV1, catalogue: Pick<CatalogueFile, 'modules'>): ProgrammeRecord {
  const { mpe: _mpe, specialisation: _spec, honours: _honours, ...defaults } = v1.defaults;
  const programme: Programme = {
    ...v1,
    defaults: { ...defaults, requirementOverrides: {} },
    schemaVersion: PROGRAMME_SCHEMA_VERSION,
    slots: slotsFromTemplate(v1),
    requirements: requirementsFromV1(v1, catalogue.modules),
  };
  return {
    id: v1.id,
    name: v1.name,
    cohort: v1.cohort,
    activeVersionId: `${v1.id}-v1`,
    versions: [
      {
        id: `${v1.id}-v1`,
        number: 1,
        createdAt: null,
        source: { fileNames: v1.source.files, importedAt: null, lastUpdated: v1.source.lastUpdated },
        programme,
        modules: [...catalogue.modules],
      },
    ],
  };
}
