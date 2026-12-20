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

/** Validates a saved/imported SettingsOverrides object. Returns problem messages (empty when valid). */
export function validateSettingsOverrides(value: unknown): string[] {
  if (!isPlainObject(value)) return ['Settings must be an object.'];
  const errors: string[] = [];
  const need = (cond: boolean, msg: string) => {
    if (!cond) errors.push(msg);
  };
  if (value.auCapPerTerm !== undefined) {
    need(typeof value.auCapPerTerm === 'number' && Number.isFinite(value.auCapPerTerm) && value.auCapPerTerm >= 0, 'settings.auCapPerTerm must be a finite number >= 0');
  }
  if (value.auCapPerSpecialTerm !== undefined) {
    need(
      value.auCapPerSpecialTerm === null || (typeof value.auCapPerSpecialTerm === 'number' && Number.isFinite(value.auCapPerSpecialTerm) && value.auCapPerSpecialTerm >= 0),
      'settings.auCapPerSpecialTerm must be a finite number >= 0 or null',
    );
  }
  if (value.theme !== undefined) {
    need(value.theme === null || value.theme === 'light' || value.theme === 'dark', 'settings.theme must be "light", "dark", or null');
  }
  if (value.fgo !== undefined) {
    need(isPlainObject(value.fgo), 'settings.fgo must be an object');
    if (isPlainObject(value.fgo) && value.fgo.allowances !== undefined) {
      need(Array.isArray(value.fgo.allowances), 'settings.fgo.allowances must be a list');
    }
  }
  if (value.exchange !== undefined) {
    need(isPlainObject(value.exchange), 'settings.exchange must be an object');
  }
  if (value.typeOverrides !== undefined) {
    need(isPlainObject(value.typeOverrides), 'settings.typeOverrides must be an object');
  }
  if (value.requirementOverrides !== undefined) {
    need(isPlainObject(value.requirementOverrides), 'settings.requirementOverrides must be an object');
  }
  if (value.backups !== undefined) {
    need(isPlainObject(value.backups), 'settings.backups must be an object');
  }
  return errors;
}

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
