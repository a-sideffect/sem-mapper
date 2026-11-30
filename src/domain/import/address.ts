/** Spreadsheet addresses: "A1" is row 0, column 0. */

/** Column letters to a 0-based index: A=0, Z=25, AA=26. Returns -1 for anything that is not letters. */
export function colToIndex(letters: string): number {
  if (!/^[A-Za-z]+$/.test(letters)) return -1;
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** 0-based column index to letters: 0=A, 26=AA. */
export function indexToCol(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export interface CellRef {
  row: number;
  col: number;
}

/** "B7" to { row: 6, col: 1 }, or null. A leading "$" is accepted. */
export function parseAddress(address: string): CellRef | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(address.trim());
  if (!m) return null;
  const col = colToIndex(m[1] as string);
  const row = Number(m[2]) - 1;
  return col >= 0 && row >= 0 ? { row, col } : null;
}

export const addressOf = (row: number, col: number): string => `${indexToCol(col)}${row + 1}`;

export interface RangeRef {
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

/** "B2:D4" (or a single "B2") to a range, or null. */
export function parseRange(ref: string): RangeRef | null {
  const [a, b] = ref.split(':');
  const first = parseAddress(a ?? '');
  const last = b === undefined ? first : parseAddress(b);
  if (!first || !last) return null;
  return { r0: Math.min(first.row, last.row), c0: Math.min(first.col, last.col), r1: Math.max(first.row, last.row), c1: Math.max(first.col, last.col) };
}
