import type { Settings, SettingsOverrides } from '../model';

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function merge(base: unknown, over: unknown): unknown {
  if (over === undefined) return base;
  if (isPlainObject(base) && isPlainObject(over)) {
    const out: Record<string, unknown> = { ...base };
    for (const key of Object.keys(over)) out[key] = merge(base[key], over[key]);
    return out;
  }
  // Primitives, null and arrays in the overrides replace the default wholesale.
  return over;
}

/**
 * Settings that are a table the student edits as a whole (add AND remove entries). A patch replaces the table
 * instead of merging into it, otherwise a default entry could never be removed.
 */
const WHOLESALE_KEYS = ['typeOverrides'] as const;

/** `patch` laid over saved overrides (nested objects merge; everything else is replaced). */
export function mergeOverrides(saved: SettingsOverrides | null | undefined, patch: SettingsOverrides): SettingsOverrides {
  const out = merge(saved ?? {}, patch) as Record<string, unknown>;
  for (const k of WHOLESALE_KEYS) if (patch[k] !== undefined) out[k] = patch[k];
  return out as SettingsOverrides;
}

/** Programme defaults overlaid with the student's overrides. Pure; neither input is modified. */
export function resolveSettings(defaults: Settings, overrides: SettingsOverrides | null | undefined): Settings {
  const out = merge(structuredCloneJson(defaults), overrides ?? {}) as unknown as Record<string, unknown>;
  for (const k of WHOLESALE_KEYS) if (overrides?.[k] !== undefined) out[k] = structuredCloneJson(overrides[k]);
  return out as unknown as Settings;
}

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
