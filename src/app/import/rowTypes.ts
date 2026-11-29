import type { ModuleDef, ModuleType } from '../../domain/model';
import type { TranscriptGroup } from './transcriptParser';

/**
 * Code prefixes that always mean an Interdisciplinary Collaborative Core module: CC (common core),
 * ML (career/professional learning, e.g. ML0004) and HW (engineering communication, e.g. HW0288).
 * Used only when the catalogue does not know the code.
 */
export const ICC_PREFIXES = ['CC', 'ML', 'HW'] as const;

/**
 * Type for an imported transcript row: the student's own override (Settings.typeOverrides), then the catalogue's type when the code is known, otherwise the prefix rule,
 * otherwise Core. The transcript parser itself keeps the old app's simpler rule (it is covered by golden tests);
 * this refines its default.
 */
export function defaultTypeForCode(
  code: string,
  byCode: ReadonlyMap<string, ModuleDef>,
  typeOverrides: Readonly<Record<string, ModuleType>> = {},
): ModuleType {
  const c = code.trim().toUpperCase();
  const own = typeOverrides[c];
  if (own) return own;
  const known = byCode.get(c);
  if (known && known.type !== 'General') return known.type;
  if (ICC_PREFIXES.some((p) => c.startsWith(p))) return 'ICC';
  return 'Core';
}

/** Returns the groups with each row's type refined from the catalogue. Rows the student already retyped are not passed through here. */
export function withDefaultTypes(
  groups: readonly TranscriptGroup[],
  catalogue: readonly ModuleDef[],
  typeOverrides: Readonly<Record<string, ModuleType>> = {},
): TranscriptGroup[] {
  const byCode = new Map(catalogue.map((m) => [m.code.toUpperCase(), m]));
  return groups.map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, type: defaultTypeForCode(r.code, byCode, typeOverrides) })) }));
}
