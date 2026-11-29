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
  mpe: { slots: MpeSlot[] };
  specialisations: SpecialisationDef[];
  special: {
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

export const PROGRAMME_SCHEMA_VERSION = 1;
export const CATALOGUE_SCHEMA_VERSION = 1;
