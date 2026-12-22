import type { ReviewFlag } from './draft';
import { FIELD_IDS, labelKey, matchesAny, type CompiledProfile } from './profile';
import { NUMERIC_LIKE, isWrappedLine, locate, type RowCell, type RowView } from './rows';

/**
 * Stage 2, Classify: finds the blocks in a document: its title and cohort, the AU summary table, each "YEAR N SEMESTER N"
 * schedule table with its TOTAL, the year and grand totals, the MPE structure table, lists of modules (specialisations) and
 * notes. It looks at the text of rows, never at fixed row or column numbers, so a layout that moves a label to another column
 * (or adds a row) is still read. It does not read the tables' contents: that is Map and Normalise.
 */

export interface Titled {
  row: RowView;
  cell: RowCell;
}

export type Block =
  | { kind: 'summary'; title: RowView; /** Single-text rows between the title and the header (a group label). */ pre: RowView[]; header: RowView[]; rows: RowView[] }
  | { kind: 'semester'; year: number; semester: number; heading: RowView; header: RowView[]; rows: RowView[]; totalRow: RowView | null; totalLabelled: boolean }
  | { kind: 'mpe-structure'; title: RowView; header: RowView[]; rows: RowView[]; totalRow: RowView | null }
  | { kind: 'list'; name: string; heading: RowView; header: RowView[]; rows: RowView[] }
  | { kind: 'notes'; heading: string; headingRow: RowView | null; lines: RowView[] };

export interface TotalRow {
  row: RowView;
  year?: number;
  /** The rightmost amount in the row. */
  value: RowCell | null;
}

export interface Classified {
  lastUpdated: { label: Titled; value: RowCell | null } | null;
  cohort: { found: Titled; years: [string, string] } | null;
  programmeTitle: { found: Titled; text: string } | null;
  blocks: Block[];
  yearTotals: TotalRow[];
  grandTotal: TotalRow | null;
  /** Rows that belong to no block and are not plain text. */
  stray: RowView[];
  flags: ReviewFlag[];
}

const lastAmount = (row: RowView): RowCell | null => [...row.cells].reverse().find((c) => NUMERIC_LIKE.test(c.text) && c !== row.cells[0]) ?? null;

export function classify(rows: readonly RowView[], profile: CompiledProfile, file: string): Classified {
  const out: Classified = { lastUpdated: null, cohort: null, programmeTitle: null, blocks: [], yearTotals: [], grandTotal: null, stray: [], flags: [] };
  const fieldOf = (text: string) => FIELD_IDS.find((f) => profile.headerLabels[f].has(labelKey(text)));
  const isHeader = (row: RowView): boolean => new Set(row.cells.map((c) => fieldOf(c.text)).filter((f) => f !== undefined)).size >= profile.data.headerMinFields;
  const nextNonBlank = (from: number): RowView | undefined => rows.slice(from + 1).find((r) => !r.blank);
  const numericOnly = (row: RowView) => row.cells.some((c) => NUMERIC_LIKE.test(c.text));
  const flag = (code: string, severity: ReviewFlag['severity'], message: string, row?: RowView) =>
    out.flags.push({ code, severity, message, ...(row?.cells[0] ? { at: locate(file, row, row.cells[0]) } : {}) });

  let cur: Block | null = null;
  const close = () => {
    if (cur) out.blocks.push(cur);
    cur = null;
  };
  const notesFor = (heading: string, headingRow: RowView | null): Extract<Block, { kind: 'notes' }> => {
    const last = out.blocks[out.blocks.length - 1];
    if (!cur && last?.kind === 'notes' && last.heading === heading && headingRow === null) return last;
    return { kind: 'notes', heading, headingRow, lines: [] };
  };

  let inTitle = false; // the row before this one was the programme title, or a further line of it
  for (const row of rows) {
    if (row.blank) {
      if (row.empty && cur && (cur.kind === 'list' || cur.kind === 'notes') && (cur.kind === 'notes' ? cur.lines.length > 0 : cur.rows.length > 0)) close();
      continue;
    }
    const first = row.cells[0] as RowCell;
    const single = row.cells.length === 1;

    if (inTitle && single && out.programmeTitle && matchesAny(first.text, profile.programmeTitleMore)) {
      out.programmeTitle.text += ` ${first.text}`;
      continue;
    }
    inTitle = false;

    // ---- document facts, found wherever they are -------------------------------------------------------------------
    let isMeta = false;
    for (const c of row.cells) {
      if (!out.lastUpdated && matchesAny(c.text, profile.lastUpdated)) {
        out.lastUpdated = { label: { row, cell: c }, value: row.cells.find((x) => x.col > c.colEnd) ?? null };
        isMeta = true;
      }
      const co = !out.cohort ? matchesAny(c.text, profile.cohort) : null;
      if (co) {
        out.cohort = { found: { row, cell: c }, years: [co[1] as string, co[2] as string] };
        isMeta = true;
      }
      const pt = !out.programmeTitle ? matchesAny(c.text, profile.programmeTitle) : null;
      if (pt) {
        out.programmeTitle = { found: { row, cell: c }, text: pt[1] as string };
        inTitle = single;
        isMeta = true;
      }
    }
    if (isMeta && !cur) continue; // a title, cohort or date line is a fact about the document, not a table or a note

    // ---- headings --------------------------------------------------------------------------------------------------
    const wrapped = cur !== null && isWrappedLine(row);
    if (single && !wrapped) {
      const t = first.text;
      const sem = matchesAny(t, profile.blocks.semesterHeading);
      if (matchesAny(t, profile.blocks.summaryTitle)) {
        close();
        cur = { kind: 'summary', title: row, pre: [], header: [], rows: [] };
        continue;
      }
      if (matchesAny(t, profile.blocks.scheduleTitle)) {
        close();
        continue;
      }
      if (sem) {
        close();
        cur = { kind: 'semester', year: Number(sem[1]), semester: Number(sem[2]), heading: row, header: [], rows: [], totalRow: null, totalLabelled: true };
        continue;
      }
      if (matchesAny(t, profile.blocks.notesTitle)) {
        close();
        cur = { kind: 'notes', heading: t.replace(/:$/, ''), headingRow: row, lines: [] };
        continue;
      }
      if (matchesAny(t, profile.blocks.mpeStructureTitle)) {
        close();
        cur = { kind: 'mpe-structure', title: row, header: [], rows: [], totalRow: null };
        continue;
      }
      // a list: a heading followed by a table header
      const next = nextNonBlank(row.index);
      if (next && isHeader(next) && !(cur && cur.kind === 'summary' && cur.header.length === 0)) {
        close();
        cur = { kind: 'list', name: t, heading: row, header: [], rows: [] };
        continue;
      }
    }

    // ---- totals ----------------------------------------------------------------------------------------------------
    const yt = matchesAny(first.text, profile.blocks.yearTotal);
    if (yt && row.cells.length >= 2) {
      out.yearTotals.push({ row, year: Number(yt[1]), value: lastAmount(row) });
      continue;
    }
    if (matchesAny(first.text, profile.blocks.grandTotal) && row.cells.length >= 2) {
      out.grandTotal = { row, value: lastAmount(row) };
      close();
      continue;
    }

    // ---- inside a block --------------------------------------------------------------------------------------------
    const block = cur as Block | null;
    if (block && block.kind === 'summary') {
      if (block.header.length === 0) {
        if (matchesAny(first.text, profile.summary.yearHeader)) block.header.push(row);
        else if (single) block.pre.push(row);
        else if (!numericOnly(row)) block.header.push(row); // group headings on a line above "Year of Study"
        else out.stray.push(row);
      } else if (block.rows.length === 0 && !numericOnly(row)) {
        block.header.push(row); // a second header line (sub-headings)
      } else if (matchesAny(first.text, profile.summary.yearRow) || matchesAny(first.text, profile.summary.totalRow)) {
        block.rows.push(row);
        if (matchesAny(first.text, profile.summary.totalRow)) close();
      } else {
        out.stray.push(row);
        close();
      }
      continue;
    }
    if (block && (block.kind === 'semester' || block.kind === 'mpe-structure' || block.kind === 'list')) {
      if (block.header.length === 0) {
        if (isHeader(row)) block.header.push(row);
        else if (block.kind === 'list') {
          close();
          out.stray.push(row);
        } else out.stray.push(row);
        continue;
      }
      if (block.rows.length === 0 && !numericOnly(row) && block.header.length < 3 && !(block.kind !== 'list' && matchesAny(first.text, profile.blocks.semesterTotal))) {
        block.header.push(row); // a wrapped or two-level header
        continue;
      }
      if (block.kind !== 'list' && matchesAny(first.text, profile.blocks.semesterTotal)) {
        block.totalRow = row;
        close();
        continue;
      }
      if (block.kind === 'semester' && single && NUMERIC_LIKE.test(first.text) && block.rows.length > 0) {
        // a bare number under the table: the semester's total, written without a label (as in the PDF)
        block.totalRow = row;
        block.totalLabelled = false;
        close();
        continue;
      }
      if (block.kind === 'list' && single && !wrapped) {
        // a footnote under a list ends it
        close();
        const n = notesFor('Other text', null);
        n.lines.push(row);
        if (!out.blocks.includes(n)) out.blocks.push(n);
        continue;
      }
      block.rows.push(row);
      continue;
    }
    if (block && block.kind === 'notes') {
      block.lines.push(row);
      continue;
    }

    // ---- outside any block -----------------------------------------------------------------------------------------
    if (single) {
      const n = notesFor('Other text', null);
      n.lines.push(row);
      if (!out.blocks.includes(n)) out.blocks.push(n);
    } else out.stray.push(row);
  }
  close();

  for (const s of out.stray) flag('unclassified-row', 'warn', `This row is not part of any table the importer recognises: "${s.cells.map((c) => c.text).join(' | ').slice(0, 80)}".`, s);
  for (const b of out.blocks) {
    if (b.kind === 'semester' && b.header.length === 0) flag('no-header', 'error', `YEAR ${b.year} SEMESTER ${b.semester} has no column header row, so its columns cannot be read.`, b.heading);
    if (b.kind === 'semester' && !b.totalRow) flag('no-total', 'warn', `YEAR ${b.year} SEMESTER ${b.semester} has no TOTAL row to check its modules against.`, b.heading);
    if (b.kind === 'summary' && b.header.length === 0) flag('no-header', 'error', 'The AU summary table has no header row, so its columns cannot be read.', b.title);
    if (b.kind === 'list' && b.header.length === 0) flag('no-header', 'error', `The list "${b.name}" has no column header row.`, b.heading);
  }
  return out;
}
