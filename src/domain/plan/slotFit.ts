import type { ModuleDef, PlanModule, Programme, SlotDef } from '../model';
import { matchesPattern } from '../requirements/match';
import { patternLabel, ruleParams } from '../requirements/resolve';
import { levelOfCode } from './moduleInput';

/** The kinds of empty place a recommended schedule has: an MPE place, a BDE place, a part of the multi-part community module. */
export type PlaceholderKind = SlotDef['kind'];

/**
 * What kind of empty place a plan module is, read from the plan alone (an empty code with an MPE or BDE type, or with a part
 * number and an ICC type). null for a module that has a code. Nothing about any particular programme is assumed.
 */
export function placeholderKind(m: Pick<PlanModule, 'code' | 'type' | 'part'>): PlaceholderKind | null {
  if (m.code.trim() !== '') return null;
  if (m.type === 'MPE') return 'mpe';
  if (m.type === 'BDE') return 'bde';
  if (m.type === 'ICC' && m.part !== undefined) return 'csl';
  return null;
}

export interface SlotFit {
  fits: boolean;
  /** One sentence for the student: why it does not fit (empty when it does). Advice only: nothing is ever blocked. */
  reason: string;
}

const levelOf = (def: ModuleDef): number | null => def.level ?? levelOfCode(def.code);

/** Whether one place of the programme takes this module: its level and its code patterns. A place with no limits takes anything. */
export function slotAccepts(slot: SlotDef, def: ModuleDef): boolean {
  const level = levelOf(def);
  if (slot.allowedLevels && slot.allowedLevels.length > 0 && (level === null || !slot.allowedLevels.includes(level))) return false;
  if (slot.codePatterns && slot.codePatterns.length > 0 && !slot.codePatterns.some((p) => matchesPattern(def.code, p))) return false;
  return true;
}

/**
 * Whether a catalogue module belongs in an empty place of this kind, from the programme's own data: the places it defines (levels,
 * code patterns), the type table and the requirements. It is advice for the picker, and the audit has the final word.
 */
export function slotFit(programme: Programme, kind: PlaceholderKind, def: ModuleDef): SlotFit {
  const ok: SlotFit = { fits: true, reason: '' };
  const places = programme.slots.filter((s) => s.kind === kind);
  if (kind === 'mpe') {
    if (!def.mpeList && def.type !== 'MPE') return { fits: false, reason: 'It is not an MPE (it is not on an MPE list).' };
    if (places.length === 0 || places.some((s) => slotAccepts(s, def))) return ok;
    const levels = [...new Set(places.flatMap((s) => s.allowedLevels ?? []))].sort();
    const patterns = [...new Set(places.flatMap((s) => s.codePatterns ?? []))];
    const level = levelOf(def);
    if (levels.length > 0 && (level === null || !levels.includes(level))) return { fits: false, reason: `Its level${level === null ? '' : ` (${level})`} does not fit any MPE place (they take level ${levels.join(' or ')}).` };
    return { fits: false, reason: `It does not match what the MPE places take (${patterns.map(patternLabel).join(', ')}).` };
  }
  if (kind === 'bde') {
    if (def.type === 'Core' || def.type === 'ICC') return { fits: false, reason: `It is a ${def.type} module, which does not count as a broadening elective.` };
    return ok;
  }
  const cslBucket = ruleParams(programme, {}).csl?.bucket;
  if (cslBucket === undefined) return { fits: false, reason: 'The programme has no such module to pick.' };
  return def.bucketId === cslBucket ? ok : { fits: false, reason: 'It does not count in that part of the programme.' };
}

/** Catalogue modules that fit an empty place and are not already in the plan, in code order. */
export function suggestForPlaceholder(
  programme: Programme,
  kind: PlaceholderKind,
  catalogue: readonly ModuleDef[],
  planCodes: ReadonlySet<string>,
  limit = 8,
): ModuleDef[] {
  return catalogue
    .filter((m) => !planCodes.has(m.code.toUpperCase()) && slotFit(programme, kind, m).fits)
    .sort((a, b) => a.code.localeCompare(b.code))
    .slice(0, limit);
}
