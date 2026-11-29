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

/** `patch` laid over saved overrides (nested objects merge; everything else is replaced). */
export function mergeOverrides(saved: SettingsOverrides | null | undefined, patch: SettingsOverrides): SettingsOverrides {
  return merge(saved ?? {}, patch) as SettingsOverrides;
}

/** Programme defaults overlaid with the student's overrides. Pure; neither input is modified. */
export function resolveSettings(defaults: Settings, overrides: SettingsOverrides | null | undefined): Settings {
  return merge(structuredCloneJson(defaults), overrides ?? {}) as Settings;
}

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
