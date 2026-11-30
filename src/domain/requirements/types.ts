import type { Grade, GradingType, RegularSlot, TermKind, TermMode } from '../model';

/** One saved requirement: a template id plus its parameters. This is data; nothing here is programme-specific code. */
export interface RequirementInstance {
  /** Stable within a programme version, e.g. 'bucket-core'. Other instances (spill) may refer to it. */
  id: string;
  /** Id of a registered RequirementTemplate. */
  template: string;
  /** Shown to the student. Optional: the template can describe itself. */
  label?: string;
  params: unknown;
}

/** One course as the requirements see it: a plain fact, already placed in a bucket. Built by the audit layer. */
export interface CourseFact {
  /** PlanModule id (or exchange mapping id). */
  id: string;
  /** '' for an empty placeholder slot. */
  code: string;
  title?: string;
  au: number;
  /** Leaf bucket id, or null when the course counts in no bucket. */
  bucketId: string | null;
  /** earned = completed and passed; planned = still to do. */
  state: 'earned' | 'planned';
  gradingType: GradingType;
  /** The grade that counts: the real grade when completed, the expected grade when planned. */
  grade?: Grade;
  part?: number;
  termId: string;
  termKind: TermKind;
  termMode: TermMode;
  /** Slot of a regular term. */
  slot?: RegularSlot;
  /** 0-based position among the regular terms; null in a special term. */
  regularIndex: number | null;
  /** Specialisation (award list) ids this course may count for. Optional: derived from the award lists when absent. */
  specs?: readonly string[];
  pinned?: string;
  /** The bucket this course came from when the audit already moved it to another one (a spilled extra course). */
  spilledFrom?: string;
  passFail?: boolean;
  generic?: boolean;
}

/** A semester as the requirements see it. */
export interface TermFact {
  id: string;
  kind: TermKind;
  mode: TermMode;
  label: string;
  slot?: RegularSlot;
  /** 0-based position among the regular terms; null in a special term. */
  regularIndex: number | null;
  /** Codes of exchange host modules mapped to this term. */
  hostCodes: string[];
  /** Marked as an exchange semester, or holding host modules. */
  isExchange: boolean;
  /** Marked as an internship semester, or holding the internship module. */
  isInternship: boolean;
}

/** One finding of a template that reports several things at once (a list in `detail.issues`). */
export interface RequirementIssue {
  severity: 'warn' | 'fail';
  message: string;
  fixHint?: string;
  courseIds: string[];
  termIds: string[];
}

/** Everything a template may read. Pure data, no plan or programme objects. */
export interface RequirementContext {
  courses: readonly CourseFact[];
  /** Semesters, in schedule order. Only the term constraints need them. */
  terms?: readonly TermFact[];
  /** Leaf bucket ids at or under a bucket id ('*' means every bucket). */
  leavesOf(bucketId: string): readonly string[];
  /** CGPA used for honours, rounded by the caller. null when no graded module exists. */
  cgpa: number | null;
}

export type OutcomeSeverity = 'pass' | 'warn' | 'fail';

export interface RequirementProgress {
  have: number;
  need: number;
  unit: 'AU' | 'courses';
}

export interface RequirementOutcome {
  instanceId: string;
  template: string;
  severity: OutcomeSeverity;
  message: string;
  fixHint?: string;
  progress?: RequirementProgress;
  /** CourseFact ids this outcome is about. */
  courseIds: string[];
  /** Template-specific extra data (spilled courses, awarded lists, honours class...). */
  detail?: Record<string, unknown>;
}

/** What a template may use while evaluating: the instance it runs for, earlier outcomes, and a way to evaluate nested instances. */
export interface EvaluateEnv {
  instance: RequirementInstance;
  /** Outcomes of instances evaluated earlier in the same run, by instance id. */
  outcomes: ReadonlyMap<string, RequirementOutcome>;
  /** Evaluate a nested instance (alternativePaths). */
  evaluateNested(instance: RequirementInstance): RequirementOutcome;
}

/** One kind of requirement. Adding one means adding a file and one registration line. */
export interface RequirementTemplate<P = unknown> {
  readonly id: string;
  readonly label: string;
  /** Human-readable summary of one instance. */
  describe(params: P): string;
  /** Problems with the parameters, or an empty list when they are usable. Never throws. */
  validate(params: unknown): string[];
  evaluate(ctx: RequirementContext, params: P, env: EvaluateEnv): RequirementOutcome;
}

export function outcome(
  env: EvaluateEnv,
  severity: OutcomeSeverity,
  message: string,
  extra: Partial<Omit<RequirementOutcome, 'instanceId' | 'template' | 'severity' | 'message'>> = {},
): RequirementOutcome {
  return { instanceId: env.instance.id, template: env.instance.template, severity, message, courseIds: [], ...extra };
}
