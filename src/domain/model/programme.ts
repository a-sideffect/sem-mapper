import type { RequirementInstance } from '../requirements/types';
import type { ModuleDef, ModuleType, RegularSlot } from './module';
import type { Settings } from './settings';

export interface BucketDef {
  id: string;
  label: string;
  requiredAU: number;
  /** Sub-buckets. When present, their requiredAU sum to this bucket's requiredAU. */
  children?: BucketDef[];
}

/** Maps a sheet 'Type' label (e.g. 'C-Core') to a module type and a default bucket. */
export interface TypeMapping {
  type: ModuleType;
  bucketId: string;
}

/** One row of the recommended schedule. */
export type TemplateItem =
  | { kind: 'module'; code: string; au: number; part?: number }
  | { kind: 'mpe-slot'; slotId: string; au: number }
  | { kind: 'bde-slot'; au: number }
  | { kind: 'csl'; part: number; au: number };

export interface TermTemplate {
  slot: RegularSlot;
  items: TemplateItem[];
}

export interface MpeSlot {
  id: string;
  /** Allowed course levels (thousands digit): [3, 4] or [4]. */
  allowedLevels: number[];
}

/**
 * A place in the recommended schedule that is filled with a module the student chooses (an MPE, a BDE, a CSL part).
 * Slots are data: the import turns "SC3xxx/SC4xxx" or "BDE" rows into slots instead of modules.
 */
export interface SlotDef {
  id: string;
  kind: 'mpe' | 'bde' | 'csl';
  /** Leaf bucket the slot is filled from. */
  bucketId: string;
  au: number;
  /** Semester the recommended schedule puts it in. */
  termSlot: RegularSlot;
  /** Part number for multi-part slots (CSL). */
  part?: number;
  /** Levels (thousands digit) a module in the slot may have. Omitted = any. */
  allowedLevels?: number[];
  /** Code patterns a module in the slot must match, e.g. 'SC3xxx/SC4xxx'. Omitted = any. */
  codePatterns?: string[];
  /** The prerequisite written on the slot's row ("Year 3 Standing"), when it is one. */
  prereq?: string;
  /** A remark that is not a prerequisite ("Refer to MPE listing"). */
  remark?: string;
}

export interface SpecialisationDef {
  id: string;
  name: string;
  moduleCodes: string[];
}

export interface Programme {
  schemaVersion: number;
  id: string;
  name: string;
  cohort: string;
  catalogueId: string;
  totalAU: number;
  /** Provenance of the data, for display. */
  source: { files: string[]; lastUpdated: string };
  buckets: BucketDef[];
  typeMap: Record<string, TypeMapping>;
  template: TermTemplate[];
  /** v1 data only (the MPE slots as they were stored); the slots now live in `slots`. */
  mpe?: { slots: MpeSlot[] };
  specialisations: SpecialisationDef[];
  /** The slots of the recommended schedule as first-class data. */
  slots: SlotDef[];
  /** What this programme requires, as instances of registered requirement templates. */
  requirements: RequirementInstance[];
  /** v1 data only; the internship, CSL and final year project are now requirements. */
  special?: {
    internship: { code: string; au: number; graded: boolean; defaultSlot: RegularSlot; allowedTermKinds: string[]; prereq: string };
    fyp: { code: string; parts: { slot: RegularSlot; au: number }[]; prereq: string };
    csl: { totalAU: number; parts: { part: number; au: number }[]; consecutiveRegularTerms: boolean };
  };
  /** Free-text notes copied from the source sheets, for display. */
  notes: { curriculum: string[]; mpeList: string[] };
  defaults: Settings;
}

/** Shape of programmes/<id>/catalogue.json. */
export interface CatalogueFile {
  schemaVersion: number;
  id: string;
  source: { files: string[]; lastUpdated: string };
  modules: ModuleDef[];
}

/** Where a programme version came from. */
export interface ProgrammeVersionSource {
  fileNames: string[];
  /** ISO time of the import, or null for data that shipped with the app. */
  importedAt: string | null;
  /** The "Last updated" date printed in the document, as written, or null when it has none. */
  lastUpdated: string | null;
  /** The source document is marked "Classification: Restricted". */
  restricted?: boolean;
}

/** One saved version of a programme: its definition and its module catalogue. */
export interface ProgrammeVersion {
  id: string;
  /** 1, 2, 3... in the order versions were created. */
  number: number;
  createdAt: string | null;
  source: ProgrammeVersionSource;
  programme: Programme;
  modules: ModuleDef[];
}

/** What data/programmes/<id>.json stores. Different cohorts are different records: nothing links modules across them. */
export interface ProgrammeRecord {
  id: string;
  name: string;
  cohort: string;
  activeVersionId: string;
  versions: ProgrammeVersion[];
}

export const PROGRAMME_SCHEMA_VERSION = 2;
export const PROGRAMME_RECORD_SCHEMA_VERSION = 1;
export const CATALOGUE_SCHEMA_VERSION = 1;
