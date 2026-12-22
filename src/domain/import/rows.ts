import type { Cell, CellGrid, CellKind, CellSource } from './grid';
import type { Locator } from './draft';
import { normaliseText } from './text';

/** One non-empty cell of a row, as the later stages see it. */
export interface RowCell {
  col: number;
  /** Last column the cell covers (a merged range covers several). */
  colEnd: number;
  /** Normalised text. */
  text: string;
  raw: string;
  kind: CellKind;
  source: CellSource;
  formula: boolean;
}

/** A row of a grid with only its real cells: empty cells and the copies a merged range leaves in its other cells are left out. */
export interface RowView {
  /** Position among all the rows of the file (grids in order). */
  index: number;
  grid: CellGrid;
  row: number;
  cells: RowCell[];
  /** No real cell of its own: empty, or only the copies a merged range from a row above leaves. */
  blank: boolean;
  /** Nothing at all in the row, not even a merged range's copy. Ends a list or a note. */
  empty: boolean;
}

export function locatorOf(file: string, grid: CellGrid, cell: Cell): Locator {
  const where = cell.source.type === 'xlsx' ? `${cell.source.sheet}!${cell.source.address}` : `page ${cell.source.page}, line ${cell.row + 1}`;
  return { file, where, source: cell.source };
}

export function rowViews(grids: readonly CellGrid[]): RowView[] {
  const out: RowView[] = [];
  for (const grid of grids) {
    for (const line of grid.cells) {
      const cells: RowCell[] = [];
      for (const c of line) {
        if (c.text.trim() === '') continue;
        if (c.span && !c.span.isOrigin) continue;
        cells.push({ col: c.col, colEnd: c.span ? c.span.originCol + c.span.colSpan - 1 : c.col, text: normaliseText(c.text), raw: c.text, kind: c.kind, source: c.source, formula: c.formula === true });
      }
      out.push({ index: out.length, grid, row: line[0]?.row ?? out.length, cells, blank: cells.length === 0, empty: line.every((c) => c.text.trim() === '') });
    }
  }
  return out;
}

export const locate = (file: string, row: RowView, cell: RowCell): Locator => ({
  file,
  where: cell.source.type === 'xlsx' ? `${cell.source.sheet}!${cell.source.address}` : `page ${cell.source.page}, line ${row.row + 1}`,
  source: cell.source,
});

/**
 * The row is the wrapped text of the last cell of the row above it. Only a PDF has these: one cell there may be several lines of
 * text, while a sheet keeps a cell whole. The table builder puts such a line in the same run as the table; any other lone line is
 * a run of its own.
 */
export function isWrappedLine(row: RowView): boolean {
  const runs = row.grid.pdf?.rowRun;
  return row.cells.length === 1 && runs !== undefined && row.row > 0 && runs[row.row] === runs[row.row - 1];
}

/** A cell's text that looks like an amount: 3, 0.5, "-", "35 / 36". */
export const NUMERIC_LIKE = /^(-|\d+(\.\d+)?(\s*\/\s*\d+(\.\d+)?)?)$/;
