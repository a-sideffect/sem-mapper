import {
  REGULAR_SLOTS,
  isGrade,
  isModuleType,
  type Grade,
  type ModuleType,
  type Plan,
  type PlanModule,
  type RegularSlot,
  type SettingsOverrides,
  type Term,
} from '../../domain/model';
import { suggestSlots, type SlotChoice, type SlotHow } from './slotSuggestion';

/**
 * Migrates the JSON exported by the old gpa mapper app:
 *   { semesters: [{ id, name, modules: [{ id, code, name, au, type, grade, isPlanned }] }],
 *     targetCGPA, remainingAU, darkMode }
 * into a Plan (plus settings overrides). Pure: no I/O, no clock, no randomness.
 *
 * Nothing is dropped silently: every module that cannot be imported, and every guess made, is reported.
 */

export interface MigrationOptions {
  planId: string;
  programmeId: string;
  planName?: string;
  /** The student's own slot choice per old semester id. Overrides every suggestion. */
  slotAssignments?: Record<string, SlotChoice>;
}

export type MigrationWarningCode =
  | 'term-slot-suggested'
  | 'term-slot-by-position'
  | 'term-slot-duplicate'
  | 'term-made-special'
  | 'module-skipped'
  | 'module-type-defaulted'
  | 'module-id-regenerated'
  | 'bad-semester'
  | 'bad-estimator-value';

export interface MigrationWarning {
  code: MigrationWarningCode;
  message: string;
}

export interface TermMapping {
  termId: string;
  label: string;
  slot: RegularSlot | null;
  how: SlotHow;
  /** Why this slot was chosen, in a sentence. */
  reason: string;
  /** False when the slot was guessed and the student should check it. */
  certain: boolean;
}

export interface MigrationResult {
  plan: Plan;
  settingsOverrides: SettingsOverrides;
  termMappings: TermMapping[];
  warnings: MigrationWarning[];
  stats: { terms: number; modules: number; planned: number; skipped: number };
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Same coercion as the old app's `Number(m.au) || 0`. */
function toAU(v: unknown): number {
  return Number(v) || 0;
}

function parseEstimator(v: unknown): number | null {
  const n = parseFloat(String(v ?? ''));
  return Number.isNaN(n) ? null : n;
}

/** Parses the text of an exported file and migrates it. */
export function migrateGpaMapperText(text: string, opts: MigrationOptions): MigrationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new MigrationError('The file is not valid JSON.');
  }
  return migrateGpaMapperExport(parsed, opts);
}

/**
 * Regular terms in schedule order (Y1S1 first). Each special term stays directly after the term it was
 * anchored to, wherever that term ends up.
 */
function orderTerms(terms: Term[]): Term[] {
  const regular = terms
    .filter((t) => t.kind === 'regular')
    .sort((a, b) => REGULAR_SLOTS.indexOf(a.slot as RegularSlot) - REGULAR_SLOTS.indexOf(b.slot as RegularSlot));
  const anchored = new Map<string, Term[]>();
  const loose: Term[] = [];
  for (const t of terms) {
    if (t.kind !== 'special') continue;
    if (t.afterTermId) anchored.set(t.afterTermId, [...(anchored.get(t.afterTermId) ?? []), t]);
    else loose.push(t);
  }
  const out: Term[] = [];
  const emit = (t: Term) => {
    out.push(t);
    for (const sp of anchored.get(t.id) ?? []) emit(sp);
  };
  loose.forEach(emit);
  regular.forEach(emit);
  return out;
}

export function migrateGpaMapperExport(input: unknown, opts: MigrationOptions): MigrationResult {
  if (!isRecord(input) || !Array.isArray(input.semesters)) {
    throw new MigrationError('This does not look like a gpa mapper export: it has no "semesters" list.');
  }

  const warnings: MigrationWarning[] = [];
  const warn = (code: MigrationWarningCode, message: string) => warnings.push({ code, message });

  interface RawSem {
    id: string;
    name: string;
    modules: unknown[];
  }
  const raws: RawSem[] = [];
  const usedTermIds = new Set<string>();
  input.semesters.forEach((s, index) => {
    if (!isRecord(s)) {
      warn('bad-semester', `Semester #${index + 1} is not an object and was skipped.`);
      return;
    }
    let id = typeof s.id === 'string' && s.id.trim() !== '' ? s.id : `term-${index + 1}`;
    while (usedTermIds.has(id)) id = `${id}-dup`;
    usedTermIds.add(id);
    const name = typeof s.name === 'string' && s.name.trim() !== '' ? s.name.trim() : `Semester ${index + 1}`;
    if (!Array.isArray(s.modules) && s.modules !== undefined) {
      warn('bad-semester', `Semester "${name}" has an invalid module list; treated as empty.`);
    }
    raws.push({ id, name, modules: Array.isArray(s.modules) ? s.modules : [] });
  });

  // ---- Decide a slot for every old semester --------------------------------------------------------------
  const suggestions = suggestSlots(raws, opts.slotAssignments ?? {});
  for (const r of raws) {
    const s = suggestions.get(r.id);
    if (!s || s.certain) {
      if (s?.conflict) warn('term-slot-duplicate', s.conflict);
      continue;
    }
    if (s.conflict) warn('term-slot-duplicate', s.conflict);
    if (s.exhausted) warn('term-made-special', `"${r.name}": ${s.reason}`);
    else if (s.how === 'position') warn('term-slot-by-position', `"${r.name}" was placed in ${s.choice} by its position. Check that this is right.`);
    else warn('term-slot-suggested', `"${r.name}" was placed in ${s.choice}: ${s.reason}`);
  }

  // ---- Build terms and modules -----------------------------------------------------------------------------
  const terms: Term[] = [];
  const termMappings: TermMapping[] = [];
  let skipped = 0;
  let planned = 0;
  let moduleCount = 0;

  for (const r of raws) {
    const sug = suggestions.get(r.id) as NonNullable<ReturnType<typeof suggestions.get>>;
    const slot = sug.choice === 'special' ? null : sug.choice;
    const prev = terms[terms.length - 1];
    const term: Term = {
      id: r.id,
      kind: slot ? 'regular' : 'special',
      label: r.name,
      mode: 'normal',
      overloadApproved: false,
      overloadCap: null,
      modules: [],
    };
    if (slot) term.slot = slot;
    else if (prev) term.afterTermId = prev.id;

    const usedModuleIds = new Set<string>();
    r.modules.forEach((raw, mi) => {
      const label = `"${r.name}" module #${mi + 1}`;
      if (!isRecord(raw)) {
        skipped++;
        warn('module-skipped', `${label} is not an object and was skipped.`);
        return;
      }
      const code = typeof raw.code === 'string' ? raw.code.trim() : '';
      const shown = code ? `${code} in "${r.name}"` : label;
      if (!isGrade(raw.grade)) {
        skipped++;
        warn('module-skipped', `${shown} was skipped: grade ${JSON.stringify(raw.grade)} is not a recognised grade.`);
        return;
      }
      const grade: Grade = raw.grade;
      let type: ModuleType;
      let typeAssumed = false;
      if (isModuleType(raw.type)) type = raw.type;
      else {
        type = 'General';
        typeAssumed = true;
        warn('module-type-defaulted', `${shown} has unknown type ${JSON.stringify(raw.type)}; set to General.`);
      }
      let id = typeof raw.id === 'string' && raw.id.trim() !== '' ? raw.id : '';
      if (!id || usedModuleIds.has(id)) {
        id = `${r.id}-m${mi + 1}`;
        warn('module-id-regenerated', `${shown} had a missing or duplicate id; a new one was assigned.`);
      }
      usedModuleIds.add(id);

      const isPlanned = raw.isPlanned === true;
      const mod: PlanModule = {
        id,
        code,
        title: typeof raw.name === 'string' ? raw.name.trim() : '',
        au: toAU(raw.au),
        type,
        gradingType: grade === 'Pass' || grade === 'Fail' ? 'pass-fail' : 'letter',
        status: isPlanned ? 'planned' : 'completed',
      };
      if (typeAssumed) mod.typeAssumed = true;
      if (isPlanned) {
        mod.expectedGrade = grade;
        planned++;
      } else {
        mod.grade = grade;
      }
      term.modules.push(mod);
      moduleCount++;
    });

    terms.push(term);
    termMappings.push({
      termId: term.id,
      label: term.label,
      slot,
      how: sug.how,
      reason: sug.reason,
      certain: sug.certain,
    });
  }

  // ---- Estimator inputs and theme --------------------------------------------------------------------------
  const targetCGPA = parseEstimator(input.targetCGPA);
  const remainingAU = parseEstimator(input.remainingAU);
  if (input.targetCGPA !== undefined && input.targetCGPA !== '' && input.targetCGPA !== null && targetCGPA === null) {
    warn('bad-estimator-value', `Target CGPA ${JSON.stringify(input.targetCGPA)} is not a number and was left blank.`);
  }
  if (input.remainingAU !== undefined && input.remainingAU !== '' && input.remainingAU !== null && remainingAU === null) {
    warn('bad-estimator-value', `Remaining AU ${JSON.stringify(input.remainingAU)} is not a number and was left blank.`);
  }

  const settingsOverrides: SettingsOverrides = {};
  if (typeof input.darkMode === 'boolean') settingsOverrides.theme = input.darkMode ? 'dark' : 'light';

  const plan: Plan = {
    id: opts.planId,
    name: opts.planName ?? 'Imported from gpa mapper',
    programmeId: opts.programmeId,
    terms: orderTerms(terms),
    manualModules: [],
    bucketOverrides: {},
    specialisationOverrides: {},
    exchangeMappings: [],
    gpa: { targetCGPA, remainingAU },
  };

  return {
    plan,
    settingsOverrides,
    termMappings,
    warnings,
    stats: { terms: terms.length, modules: moduleCount, planned, skipped },
  };
}
