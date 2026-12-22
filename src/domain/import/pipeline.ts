import { coverageChecks } from './coverage';
import { classify, type Block } from './classify';
import type { CellGrid, ExtractResult, StrippedLine } from './grid';
import type { ImportDraft, ListDraft, MpeStructureDraft, NotesDraft, ProgrammeMeta, ReviewFlag, SemesterDraft, SummaryDraft } from './draft';
import { normaliseList, normaliseMpeStructure, normaliseNotes, normaliseSemester, normaliseSummary, numberParts, parseAu, programmeName, type NormaliseContext } from './normalise';
import { matchesAny, type CompiledProfile } from './profile';
import { locate, rowViews, type RowCell } from './rows';
import { normaliseText } from './text';
import { validateDraft } from './validate';

export interface DraftInput {
  file: string;
  /** The sheet name of a workbook; null for a PDF. */
  sheet: string | null;
  grids: readonly CellGrid[];
  stripped: readonly StrippedLine[];
}

const SEVERITY_ORDER = { error: 0, warn: 1, info: 2 } as const;

/**
 * Runs Classify, Map, Normalise and Validate over one file (or one sheet). Nothing is saved or changed: the result is a draft for the
 * review screen, with every value next to where it came from and everything that needs a look in `flags` and `checks`.
 */
export function buildImportDraft(input: DraftInput, profile: CompiledProfile): ImportDraft {
  const rows = rowViews(input.grids);
  const classified = classify(rows, profile, input.file);
  const flags: ReviewFlag[] = [...classified.flags];
  const ctx: NormaliseContext = { file: input.file, profile, flags, counters: { bde: 0, mpe: 0, csl: 0 }, unknownTypes: new Map() };

  let summary: SummaryDraft | null = null;
  let mpeStructure: MpeStructureDraft | null = null;
  const semesters: SemesterDraft[] = [];
  const lists: ListDraft[] = [];
  const notes: NotesDraft[] = [];
  for (const b of classified.blocks as Block[]) {
    if (b.kind === 'summary') {
      if (summary) flags.push({ code: 'second-summary', severity: 'warn', message: 'The document has more than one AU summary table; the first is used.' });
      else summary = normaliseSummary(ctx, b);
    } else if (b.kind === 'semester') {
      if (semesters.some((s) => s.year === b.year && s.semester === b.semester)) flags.push({ code: 'duplicate-semester', severity: 'warn', message: `YEAR ${b.year} SEMESTER ${b.semester} appears twice.`, at: locate(input.file, b.heading, b.heading.cells[0] as RowCell) });
      semesters.push(normaliseSemester(ctx, b));
    } else if (b.kind === 'mpe-structure') {
      if (!mpeStructure) mpeStructure = normaliseMpeStructure(ctx, b);
    } else if (b.kind === 'list') {
      lists.push(normaliseList(ctx, b));
    } else if (b.lines.length > 0) {
      notes.push(normaliseNotes(ctx, b));
    }
  }

  numberParts(ctx, semesters);

  // ---- document facts -----------------------------------------------------------------------------------------------------
  const cohortCell = classified.cohort;
  const cohortRaw = cohortCell ? normaliseText(cohortCell.found.cell.text).match(/^AY\s?\d{4}\s*-\s*(?:\d{4}|\d{2})(?!\d)/i)?.[0]?.replace(/\s+/g, '') ?? null : null;
  const sheetMatch = input.sheet !== null ? profile.sheetName.exec(input.sheet) : null;
  const hint = sheetMatch ? `AY20${sheetMatch[1]}` : null;
  const docCohort = cohortCell ? `AY${cohortCell.years[0]}` : null;
  if (docCohort && hint && docCohort !== hint) {
    flags.push({ code: 'cohort-mismatch', severity: 'warn', message: `The document says ${cohortRaw} but its sheet name "${input.sheet}" suggests ${hint}. The document's own text is used.` });
  }
  const lu = classified.lastUpdated;
  const meta: ProgrammeMeta = {
    code: sheetMatch ? ((sheetMatch[2] as string).match(/^[A-Za-z]+/)?.[0]?.toUpperCase() ?? null) : null,
    name: classified.programmeTitle ? programmeName(classified.programmeTitle.text) : null,
    cohort: docCohort ?? hint,
    cohortSource: docCohort ? 'document' : hint ? 'sheet-name' : null,
    cohortRaw,
    lastUpdated: lu?.value ? normaliseText(lu.value.text) : null,
    lastUpdatedAt: lu?.value ? locate(input.file, lu.label.row, lu.value) : null,
    restricted: input.stripped.some((s) => matchesAny(s.text, profile.restricted)) || rows.some((r) => r.cells.some((c) => matchesAny(c.text, profile.restricted))),
  };
  if (!meta.lastUpdated) flags.push({ code: 'no-last-updated', severity: 'info', message: 'The document has no "Last updated" date, so it cannot be told from an older or newer version by date.' });
  if (!meta.cohort) flags.push({ code: 'no-cohort', severity: 'info', message: 'The document does not say which cohort (AY2025-2026) it is for.' });
  if (meta.restricted) flags.push({ code: 'restricted', severity: 'info', message: 'The document is marked "Classification: Restricted". Be careful about sharing a programme made from it.' });

  const yearTotals = classified.yearTotals.flatMap((t) => (t.year !== undefined && t.value ? [{ year: t.year, value: parseAu(t.value.text), at: locate(input.file, t.row, t.value) }] : []));
  const grandTotal = classified.grandTotal?.value ? { value: parseAu(classified.grandTotal.value.text), at: locate(input.file, classified.grandTotal.row, classified.grandTotal.value) } : null;

  const draft: ImportDraft = { file: input.file, sheet: input.sheet, profileId: profile.data.id, meta, summary, semesters, yearTotals, grandTotal, mpeStructure, lists, notes, flags: [], checks: [] };
  draft.checks = [...coverageChecks(draft), ...validateDraft(draft)];
  for (const c of draft.checks) if (!c.ok) flags.push({ code: c.kind === 'coverage' ? 'not-read' : 'check-failed', severity: 'error', message: c.message, ...(c.at ? { at: c.at } : {}) });
  draft.flags = flags.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return draft;
}

/**
 * The drafts for one extracted file: one per visible sheet of a workbook, or one for a whole PDF (all its pages are one
 * document). A hidden sheet is skipped.
 */
export function importDrafts(extract: ExtractResult, profile: CompiledProfile): ImportDraft[] {
  if (extract.kind === 'pdf') return [buildImportDraft({ file: extract.file, sheet: null, grids: extract.grids, stripped: extract.stripped }, profile)];
  return extract.grids.filter((g) => !g.hidden).map((g) => buildImportDraft({ file: extract.file, sheet: g.name, grids: [g], stripped: extract.stripped }, profile));
}
