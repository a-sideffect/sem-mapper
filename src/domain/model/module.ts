import type { Grade } from './grade';

/**
 * The module category used by the gpa mapper app and by FGO bucketing.
 * 'General' exists only for modules outside the programme buckets (kept for gpa mapper compatibility).
 */
export const MODULE_TYPES = ['Core', 'MPE', 'ICC', 'BDE', 'General'] as const;
export type ModuleType = (typeof MODULE_TYPES)[number];

export function isModuleType(value: unknown): value is ModuleType {
  return typeof value === 'string' && (MODULE_TYPES as readonly string[]).includes(value);
}

/** Whether a module is offered in a semester. 'unknown' = the source sheet gives no information. */
export type OfferingFlag = 'yes' | 'no' | 'tbc' | 'unknown';

export interface Offering {
  s1: OfferingFlag;
  s2: OfferingFlag;
}

/** Prerequisite text as written in the source. Parsed into an expression tree in Phase 4. */
export interface PrereqSpec {
  /** '' means no prerequisite ("Nil"). Whitespace is normalised; wording is otherwise untouched. */
  raw: string;
}

/** Where a module definition came from: a schedule table, an MPE list, typed in by hand ('ce-curriculum' is v1 data). */
export type ModuleSource = 'schedule' | 'ce-curriculum' | 'mpe-list' | 'manual';

/** One catalogue entry: what a module IS, independent of where a student plans it. */
export interface ModuleDef {
  code: string;
  title: string;
  /** Total AU of the module. Multi-part modules (SC4079) list the total; the programme template gives per-part AU. */
  au: number;
  /** Number of parts; omitted means 1. */
  parts?: number;
  type: ModuleType;
  /** Default programme bucket id (see Programme.buckets), or null when the module has no default. */
  bucketId: string | null;
  /** Type label exactly as printed in the source sheet (e.g. 'C-Core', 'P-Series'), if any. */
  sheetType: string | null;
  /** Thousands digit of the code (SC4015 -> 4), or null if the code has no such digit. */
  level: number | null;
  offering: Offering;
  prereq: PrereqSpec;
  /** True when the module is on the MPE list sheet (including "Other MPEs"). */
  mpeList: boolean;
  /** Specialisation ids whose list includes this module. Empty for "Other MPEs". */
  specialisations: string[];
  source: ModuleSource;
}

export type GradingType = 'letter' | 'pass-fail';
export type ModuleStatus = 'completed' | 'planned';

/** A module placed in a term of a plan. */
export interface PlanModule {
  id: string;
  /** May be '' for an unfilled slot. */
  code: string;
  title: string;
  au: number;
  type: ModuleType;
  gradingType: GradingType;
  status: ModuleStatus;
  /** Actual grade (completed modules). */
  grade?: Grade;
  /** Hypothetical grade (planned modules). */
  expectedGrade?: Grade;
  /**
   * The grade this module had before the FGO optimizer turned it into an S. Kept only so the optimizer can be reset; editing the
   * module clears it, and so does a reset.
   */
  fgoFrom?: Grade;
  /** Part number for multi-part modules (FYP, CSL). */
  part?: number;
  /**
   * True when `type` was set to 'General' only because an import had an unrecognised type.
   * The UI shows a warning tag until the student picks a real type.
   */
  typeAssumed?: boolean;
}

export type TermKind = 'regular' | 'special';
export type TermMode = 'normal' | 'internship' | 'exchange';

export const REGULAR_SLOTS = ['Y1S1', 'Y1S2', 'Y2S1', 'Y2S2', 'Y3S1', 'Y3S2', 'Y4S1', 'Y4S2'] as const;
export type RegularSlot = (typeof REGULAR_SLOTS)[number];

export function isRegularSlot(value: unknown): value is RegularSlot {
  return typeof value === 'string' && (REGULAR_SLOTS as readonly string[]).includes(value);
}

export interface Term {
  id: string;
  kind: TermKind;
  /** Set for regular terms. */
  slot?: RegularSlot;
  /** Set for special terms: the term this one is inserted after. */
  afterTermId?: string;
  label: string;
  mode: TermMode;
  overloadApproved: boolean;
  /** AU cap applying when overload is approved; null until the student sets one. */
  overloadCap: number | null;
  modules: PlanModule[];
}
