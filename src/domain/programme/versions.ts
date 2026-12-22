import type { ModuleDef, Programme, ProgrammeRecord, ProgrammeVersion, ProgrammeVersionSource } from '../model';
import { PROGRAMME_RECORD_SCHEMA_VERSION } from '../model';
import { activeVersion, recordProblems } from './record';

/**
 * Versions of a programme and where a new file belongs. A programme is one cohort (AY2025 CE); another cohort is a completely
 * separate programme, with no link between their modules. A new file of the SAME cohort is never written over the old one: it
 * becomes a new version, through the changes screen.
 */

export type CohortRelation =
  /** Nothing stored has this code and cohort: it is a new programme. */
  | { kind: 'new' }
  /** The same programme and cohort is stored: show the changes. */
  | { kind: 'same-cohort'; record: ProgrammeRecord }
  /** The same programme in another cohort is stored: warn, and offer a new programme or compare only. */
  | { kind: 'different-cohort'; record: ProgrammeRecord; stored: string; incoming: string };

/** The id a programme gets: its code (or name) and cohort, "ce-ay2025". */
export const programmeKey = (record: Pick<ProgrammeRecord, 'id'>): string => record.id;

export function relateToStored(incoming: Pick<Programme, 'id' | 'cohort' | 'name'>, stored: readonly ProgrammeRecord[]): CohortRelation {
  const key = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
  // the same programme: the same id, or the same name (a PDF has a title but no sheet name to give a code)
  const sameProgramme = (r: ProgrammeRecord) => r.id === incoming.id || key(r.name) === key(incoming.name);
  const same = stored.find((r) => r.cohort === incoming.cohort && sameProgramme(r));
  if (same) return { kind: 'same-cohort', record: same };
  const other = stored.find((r) => r.cohort !== incoming.cohort && sameProgramme(r));
  if (other) return { kind: 'different-cohort', record: other, stored: other.cohort, incoming: incoming.cohort };
  // the id is "<programme>-<cohort>": the same stem with another cohort is the same programme too
  const stem = (id: string, cohort: string) => (id.endsWith(`-${cohort.toLowerCase()}`) ? id.slice(0, -(cohort.length + 1)) : id);
  const incomingStem = stem(incoming.id, incoming.cohort);
  const byStem = stored.find((r) => r.cohort !== incoming.cohort && stem(r.id, r.cohort) === incomingStem);
  return byStem ? { kind: 'different-cohort', record: byStem, stored: byStem.cohort, incoming: incoming.cohort } : { kind: 'new' };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "05 Oct 2026" or "05-Oct-26" to a sortable number (20261005), or null when the text is not a date. */
export function dateRank(text: string | null | undefined): number | null {
  const m = /^(\d{1,2})[\s-]+([A-Za-z]{3})[a-z]*[\s-]+(\d{4}|\d{2})$/.exec((text ?? '').trim());
  if (!m) return null;
  const mon = MONTHS.indexOf((m[2] as string).toLowerCase());
  return mon < 0 ? null : (Number(m[3]) + ((m[3] as string).length === 2 ? 2000 : 0)) * 10000 + (mon + 1) * 100 + Number(m[1]);
}

/** Which of two versions is newer, judged by the "Last updated" printed in each. "ask" when either has none or they are equal. */
export function newerOf(stored: string | null, incoming: string | null): 'incoming' | 'stored' | 'ask' {
  const a = dateRank(stored);
  const b = dateRank(incoming);
  if (a === null || b === null || a === b) return 'ask';
  return b > a ? 'incoming' : 'stored';
}

export function newRecord(programme: Programme, modules: ModuleDef[], source: ProgrammeVersionSource, createdAt: string | null): ProgrammeRecord {
  const vid = `${programme.id}-v1`;
  return {
    id: programme.id,
    name: programme.name,
    cohort: programme.cohort,
    activeVersionId: vid,
    versions: [{ id: vid, number: 1, createdAt, source, programme, modules }],
  };
}

/** The record with one more version, which becomes the active one. Earlier versions are kept exactly as they were. */
export function addVersion(record: ProgrammeRecord, programme: Programme, modules: ModuleDef[], source: ProgrammeVersionSource, createdAt: string | null): ProgrammeRecord {
  const number = Math.max(0, ...record.versions.map((v) => v.number)) + 1;
  const id = `${record.id}-v${number}`;
  const version: ProgrammeVersion = { id, number, createdAt, source, programme, modules };
  return { ...record, activeVersionId: id, versions: [...record.versions, version] };
}

/** Makes an earlier version the active one again. No version is removed or changed. */
export function restoreVersion(record: ProgrammeRecord, versionId: string): ProgrammeRecord {
  if (!record.versions.some((v) => v.id === versionId)) throw new Error(`The programme has no version "${versionId}".`);
  return { ...record, activeVersionId: versionId };
}

export const activeContent = (record: ProgrammeRecord): { programme: Programme; modules: ModuleDef[] } | null => {
  const v = activeVersion(record);
  return v ? { programme: v.programme, modules: v.modules } : null;
};

// ---- setup sharing -------------------------------------------------------------------------------------------------------

/** What a shared setup file holds: a programme (modules, slots, confirmed requirements). Never a plan or a grade. */
export interface SetupBundle {
  app: 'sem-mapper';
  kind: 'programme-setup';
  bundleVersion: 1;
  exportedAt: string;
  /** A source document was marked Restricted: warn before sharing. */
  restricted: boolean;
  record: ProgrammeRecord;
}

export const RESTRICTED_WARNING = 'This programme was made from a document marked "Classification: Restricted". Share the setup file only with people who may see the original files.';

export function buildSetupBundle(record: ProgrammeRecord, exportedAt: string): SetupBundle {
  return { app: 'sem-mapper', kind: 'programme-setup', bundleVersion: 1, exportedAt, restricted: record.versions.some((v) => v.source.restricted === true), record };
}

/** The version of a record that is exported: all of them are kept, so the history travels with the programme. */
export function parseSetupBundle(text: string): { ok: true; bundle: SetupBundle } | { ok: false; problems: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, problems: ['The file is not valid JSON.'] };
  }
  const b = value as Partial<SetupBundle> | null;
  if (!b || typeof b !== 'object' || b.app !== 'sem-mapper' || b.kind !== 'programme-setup') return { ok: false, problems: ['This is not a Sem Mapper programme setup file.'] };
  if (b.bundleVersion !== 1) return { ok: false, problems: [`This setup file is format ${String(b.bundleVersion)}, which this version does not read.`] };
  const problems = recordProblems(b.record);
  if (problems.length > 0) return { ok: false, problems };
  // a setup file must never carry plan or grade data
  const stray = JSON.stringify(b.record).match(/"(gradingType|expectedGrade|terms|exchangeMappings)"/);
  if (stray) return { ok: false, problems: [`The file holds plan data ("${stray[1]}"), which a setup file must not.`] };
  return { ok: true, bundle: b as SetupBundle };
}

export { PROGRAMME_RECORD_SCHEMA_VERSION };
