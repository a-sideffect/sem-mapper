/**
 * What the Extract stage produces: a list of cell grids. A grid keeps EVERY cell, empty ones included, so rows and columns line
 * up with the source. Each cell says where it came from, so every later value can be shown next to its source location.
 */

export type ImportFileKind = 'xlsx' | 'pdf';

/** A box on a PDF page, in PDF points (origin bottom-left). */
export interface PdfBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type CellSource =
  | { type: 'xlsx'; file: string; sheet: string; address: string }
  | { type: 'pdf'; file: string; page: number; bbox: PdfBox };

export type CellKind = 'empty' | 'text' | 'number' | 'boolean' | 'error';

/** Where a cell sits in a merged range (xlsx) or spans several columns (pdf). */
export interface CellSpan {
  /** 0-based row and column of the top-left cell of the range. */
  originRow: number;
  originCol: number;
  rowSpan: number;
  colSpan: number;
  /** True for the top-left cell. The others carry a copy of its value, so every cell of the range reads the same. */
  isOrigin: boolean;
}

export interface Cell {
  /** 0-based, equal to the position in the grid. For a sheet, row 0 / col 0 is A1. */
  row: number;
  col: number;
  /** The value as stored in the file: text exactly as written, numbers as the file stores them, '' for an empty cell. */
  text: string;
  kind: CellKind;
  source: CellSource;
  /** Set when the cell is part of a merged range or spans columns. */
  span?: CellSpan;
  /** True when the stored value was calculated by a formula. The formula is never run: this is the value the file saved. */
  formula?: boolean;
}

/** Extra facts about a PDF page grid, for the stages after Extract. */
export interface PdfGridInfo {
  page: number;
  width: number;
  height: number;
  /** Baseline y of each row (PDF points, larger = higher on the page). */
  rowY: number[];
  /** Rows with two or more cells that sit together share a run: they are one table and share one set of columns. */
  rowRun: number[];
  /** For each run, its column intervals along x. A cell's column number is its index in this list. */
  runColumns: { x0: number; x1: number }[][];
}

export interface CellGrid {
  /** Unique within an extraction, e.g. "AY2025_CE.xlsx#U25_CE" or "plan.pdf#page-1". */
  id: string;
  file: string;
  kind: ImportFileKind;
  /** The sheet name, or "page N". */
  name: string;
  rows: number;
  cols: number;
  /** Dense: cells[row][col], every position present. */
  cells: Cell[][];
  /** A sheet that is hidden in the workbook. Still extracted; later stages decide. */
  hidden?: boolean;
  pdf?: PdfGridInfo;
}

export interface ExtractWarning {
  code: string;
  message: string;
  /** Where, e.g. "U25_CE!B7" or "page 2". */
  location?: string;
}

/** A page header or footer line removed because it repeats on every page. Shown to the student so nothing disappears silently. */
export interface StrippedLine {
  page: number;
  text: string;
  y: number;
}

export interface ExtractResult {
  file: string;
  kind: ImportFileKind;
  grids: CellGrid[];
  warnings: ExtractWarning[];
  stripped: StrippedLine[];
}

export type ExtractErrorCode = 'unsupported-file' | 'scanned-pdf' | 'corrupt-file' | 'too-large' | 'encrypted' | 'unsupported-format';

export class ExtractError extends Error {
  readonly code: ExtractErrorCode;
  constructor(code: ExtractErrorCode, message: string) {
    super(message);
    this.name = 'ExtractError';
    this.code = code;
  }
}

/** One non-empty cell as a text line, for logs and tests: "B7=Core". */
export const cellLabel = (c: Cell): string => (c.source.type === 'xlsx' ? c.source.address : `p${c.source.page}:r${c.row}c${c.col}`) + '=' + c.text;
