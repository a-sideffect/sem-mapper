import type { ModuleDef, Term } from './module';

export type ExchangeStatus = 'approved' | 'pending' | 'rejected';

/** Where an exchange (host) module counts in the NTU programme. */
export type ExchangeTarget =
  | { kind: 'equivalent'; code: string }
  | { kind: 'bucket'; bucket: 'core' | 'mpe' | 'generic-mpe' | 'bde' | 'icc' };

/** Exchange modules are Pass/Fail: they count toward AU and buckets, never toward CGPA. */
export interface ExchangeMapping {
  id: string;
  termId: string;
  hostCode: string;
  hostTitle: string;
  hostAU: number;
  target: ExchangeTarget;
  status: ExchangeStatus;
  /** The result once the exchange is done. Absent = still to do. A failed module earns no AU. */
  grade?: 'Pass' | 'Fail';
}

/** Target CGPA estimator inputs (ported from gpa mapper). null = not set. */
export interface GpaInputs {
  targetCGPA: number | null;
  remainingAU: number | null;
}

/**
 * A student's plan. A scenario is simply a named Plan, not a separate model.
 * Stored as data/plan.json (main) or data/scenarios/<id>.json.
 */
export interface Plan {
  id: string;
  name: string;
  programmeId: string;
  /** Ordered. Regular terms Y1S1..Y4S2 plus optional special terms. */
  terms: Term[];
  /** Catalogue entries the student typed in by hand. */
  manualModules: ModuleDef[];
  /** planModuleId -> programme bucket id; wins over automatic bucket assignment (Phase 5). */
  bucketOverrides: Record<string, string>;
  /** planModuleId -> specialisation id; manual pin (Phase 5). */
  specialisationOverrides: Record<string, string>;
  exchangeMappings: ExchangeMapping[];
  gpa: GpaInputs;
  /**
   * Specialisations the student has chosen to aim for (at most the number that can be awarded). Absent or empty = no choice
   * made yet; the audit then only SUGGESTS the best set. The student always makes the final call.
   */
  targetSpecialisations?: string[];
  /** Scenario lineage: id of the plan this one was copied from. */
  basedOn?: string;
}

export const PLAN_SCHEMA_VERSION = 1;
