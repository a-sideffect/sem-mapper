import type { ModuleType } from './module';

/** One FGO allowance. Modules whose `type` is listed draw from this allowance. */
export interface FgoAllowance {
  id: string;
  label: string;
  types: ModuleType[];
  capAU: number;
}

export interface HonoursBand {
  label: string;
  /** Inclusive lower bound of CGPA. */
  minCGPA: number;
}

/**
 * Every threshold the rules use. Defaults ship in the programme file; the user overrides them in Settings.
 * null means "not set by the user": rules treat it as unknown, never as a guess.
 */
export interface Settings {
  /** Soft AU cap per regular semester; going above is a warning. */
  auCapPerTerm: number;
  /** Soft AU cap for a Special Term. null until the student fills it in (no value is assumed). */
  auCapPerSpecialTerm: number | null;
  fgo: { allowances: FgoAllowance[] };
  mpe: {
    /** Number of MPE courses required. */
    count: number;
    /** How many of them must be at the 4000 level. */
    minLevel4000: number;
  };
  specialisation: {
    minCourses: number;
    minAU: number;
    /** Most specialisations a student can be awarded. */
    maxAwarded: number;
    maxGenericMPEs: number;
    maxGenericMPEsPerSpecialisation: number;
    /** Exchange: P/F MPEs (incl. equivalent and generic) that may count toward a specialisation. */
    maxPassFailMPEsPerSpecialisation: number;
  };
  honours: {
    /** Classification bands, highest first. Empty until confirmed with the user (Phase 7). */
    bands: HonoursBand[];
    highestDistinction: { minCGPA: number; minFypGrade: string };
  };
  exchange: {
    /** Left blank on purpose: the user fills these in. */
    minCGPA: number | null;
    minYearOfStudy: number | null;
    minAUCompleted: number | null;
  };
  /**
   * Module code -> the type this student treats it as, when that differs from the sheet (for example SC1003, which
   * the CE sheet files under Professional Series but this student counts as Core). Used for the default type of
   * imported and newly added modules. Does not change the sheet's bucket totals.
   */
  typeOverrides: Record<string, ModuleType>;
  backups: { keep: number };
  theme: 'light' | 'dark' | null;
}

export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** What data/settings.json stores: only what the user changed. */
export type SettingsOverrides = DeepPartial<Settings>;

export const SETTINGS_SCHEMA_VERSION = 1;
