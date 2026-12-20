import type { Plan, SettingsOverrides } from '../../domain/model';
import { validatePlan } from '../../domain/plan/validate';
import { validateSettingsOverrides } from '../../domain/settings/resolve';

/** The file written by "Export" and read by "Import". One plan plus the student's saved settings. */
export const BUNDLE_VERSION = 1;

export interface Bundle {
  app: 'sem-mapper';
  bundleVersion: number;
  exportedAt: string;
  plan: Plan;
  settings: SettingsOverrides;
}

export class BundleError extends Error {
  readonly problems: string[];
  constructor(message: string, problems: string[] = []) {
    super(message);
    this.name = 'BundleError';
    this.problems = problems;
  }
}

export function buildBundle(plan: Plan, settings: SettingsOverrides, exportedAt: string): Bundle {
  return { app: 'sem-mapper', bundleVersion: BUNDLE_VERSION, exportedAt, plan, settings };
}

export function serializeBundle(bundle: Bundle): string {
  return JSON.stringify(bundle, null, 2) + '\n';
}

export type JsonFormat = 'bundle' | 'gpa-mapper' | 'unknown';

/** Which kind of file this is, without fully validating it. */
export function detectFormat(text: string): JsonFormat {
  try {
    const v = JSON.parse(text) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return 'unknown';
    const r = v as Record<string, unknown>;
    if (r.app === 'sem-mapper' && 'plan' in r) return 'bundle';
    if (Array.isArray(r.semesters)) return 'gpa-mapper';
  } catch {
    /* not JSON */
  }
  return 'unknown';
}

export function parseBundle(text: string): Bundle {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new BundleError('The file is not valid JSON.');
  }
  if (typeof v !== 'object' || v === null || (v as Record<string, unknown>).app !== 'sem-mapper') {
    throw new BundleError('This is not a Sem Mapper export.');
  }
  const b = v as Record<string, unknown>;
  if (typeof b.bundleVersion !== 'number' || !Number.isInteger(b.bundleVersion) || b.bundleVersion < 1 || b.bundleVersion > BUNDLE_VERSION) {
    throw new BundleError(`This export uses format ${String(b.bundleVersion)}, which this version of the app cannot read.`);
  }
  const problems = validatePlan(b.plan);
  if (problems.length > 0) throw new BundleError(`The plan in this file is not valid (${problems.length} problem${problems.length === 1 ? '' : 's'}).`, problems);
  const settings = b.settings;
  if (settings !== undefined) {
    const settingsProblems = validateSettingsOverrides(settings);
    if (settingsProblems.length > 0) throw new BundleError(`The settings in this file are not valid: ${settingsProblems[0]}`, settingsProblems);
  }
  return {
    app: 'sem-mapper',
    bundleVersion: b.bundleVersion,
    exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : '',
    plan: b.plan as Plan,
    settings: (settings ?? {}) as SettingsOverrides,
  };
}
