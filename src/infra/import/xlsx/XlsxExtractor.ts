import type { ExtractInput, Extractor } from '../../../app/import/extract/Extractor';
import { addressOf, parseAddress, parseRange } from '../../../domain/import/address';
import { ExtractError, type Cell, type CellGrid, type CellKind, type ExtractResult, type ExtractWarning } from '../../../domain/import/grid';
import { MAX_ENTRY_BYTES, readZipDirectory, readZipText, type ZipEntry } from './zip';
import { child, childrenNamed, decodeOoxmlEscapes, parseXml, type XmlNode } from './xml';

/** Most cells a sheet may hold once empty cells are counted (rows x columns). Curriculum sheets are a few thousand. */
const MAX_CELLS = 2_000_000;
/** A merged range larger than this is almost certainly a whole-sheet style block, not a table cell. */
const MAX_MERGE_CELLS = 100_000;
/** Cumulative inflated byte limit across all XML parts read from one workbook. */
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;

interface Stored {
  text: string;
  kind: CellKind;
  formula: boolean;
}

/** Text of a shared-string item or an inline string: all text runs, without phonetic guides. */
function stringItemText(si: XmlNode): string {
  let out = '';
  for (const c of si.children) {
    if (c.name === 't') out += c.text;
    else if (c.name === 'r') for (const t of childrenNamed(c, 't')) out += t.text;
  }
  return decodeOoxmlEscapes(out);
}

function resolveTarget(target: string): string {
  const norm = target.replace(/\\/g, '/');
  const parts = (norm.startsWith('/') ? norm.slice(1) : `xl/${norm}`).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

/**
 * Reads an .xlsx workbook into cell grids, one per sheet. Only STORED values are read: a formula cell gives the value Excel last
 * saved, the formula itself is never evaluated, and macros (.xlsm) are never touched. Every cell of the sheet's used area is
 * kept, empty ones included; a merged range's value is copied across all of its cells.
 */
export class XlsxExtractor implements Extractor {
  readonly id = 'xlsx';

  accepts(input: ExtractInput): boolean {
    const b = input.bytes;
    const zip = b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
    return zip && /\.(xlsx|xlsm|xltx|xltm)$/i.test(input.fileName);
  }

  async extract(input: ExtractInput): Promise<ExtractResult> {
    const { fileName, bytes } = input;
    const warnings: ExtractWarning[] = [];
    const dir = readZipDirectory(bytes);
    const dirLower = new Map<string, ZipEntry>();
    for (const [k, v] of dir) dirLower.set(k.replace(/\\/g, '/').toLowerCase(), v);
    const getEntry = (name: string): ZipEntry | undefined => dir.get(name) ?? dirLower.get(name.replace(/\\/g, '/').toLowerCase());
    let remainingBytes = MAX_TOTAL_BYTES;
    const readText = async (entry: ZipEntry): Promise<string> => {
      if (remainingBytes <= 0) {
        throw new ExtractError('too-large', 'This workbook unpacks to more data than a curriculum file should hold.');
      }
      const text = await readZipText(bytes, entry, Math.min(MAX_ENTRY_BYTES, remainingBytes));
      remainingBytes -= text.length;
      return text;
    };
    const need = (name: string): ZipEntry => {
      const e = getEntry(name);
      if (!e) throw new ExtractError('corrupt-file', `${fileName} does not look like an Excel workbook (the part ${name} is missing).`);
      return e;
    };
    const workbook = parseXml(await readText(need('xl/workbook.xml')));
    const relsEntry = getEntry('xl/_rels/workbook.xml.rels');
    const rels = new Map<string, { target: string; type: string }>();
    if (relsEntry) {
      for (const r of childrenNamed(parseXml(await readText(relsEntry)), 'Relationship')) {
        rels.set(r.attrs.Id ?? '', { target: r.attrs.Target ?? '', type: r.attrs.Type ?? '' });
      }
    }
    const sstEntry = getEntry('xl/sharedStrings.xml');
    const shared: string[] = sstEntry ? childrenNamed(parseXml(await readText(sstEntry)), 'si').map(stringItemText) : [];

    const grids: CellGrid[] = [];
    const sheets = child(workbook, 'sheets');
    for (const sheet of sheets ? childrenNamed(sheets, 'sheet') : []) {
      const name = sheet.attrs.name ?? `Sheet${grids.length + 1}`;
      const rel = rels.get(sheet.attrs.id ?? '');
      if (!rel) {
        warnings.push({ code: 'sheet-missing', message: `The sheet "${name}" has no content part and was skipped.`, location: name });
        continue;
      }
      if (!rel.type.endsWith('/worksheet')) {
        warnings.push({ code: 'sheet-not-a-table', message: `"${name}" is not a table sheet (a chart or another kind) and was skipped.`, location: name });
        continue;
      }
      const entry = getEntry(resolveTarget(rel.target));
      if (!entry) {
        warnings.push({ code: 'sheet-missing', message: `The sheet "${name}" is listed but its content is missing, so it was skipped.`, location: name });
        continue;
      }
      const hidden = sheet.attrs.state === 'hidden' || sheet.attrs.state === 'veryHidden';
      const grid = this.readSheet(parseXml(await readText(entry)), fileName, name, shared, warnings);
      if (hidden) grid.hidden = true;
      grids.push(grid);
    }
    if (grids.length === 0) warnings.push({ code: 'no-sheets', message: `${fileName} has no readable sheets.` });
    return { file: fileName, kind: 'xlsx', grids, warnings, stripped: [] };
  }

  private readSheet(root: XmlNode, file: string, sheet: string, shared: readonly string[], warnings: ExtractWarning[]): CellGrid {
    const stored = new Map<string, Stored>();
    let maxRow = -1;
    let maxCol = -1;
    const note = (r: number, c: number) => {
      if (r > maxRow) maxRow = r;
      if (c > maxCol) maxCol = c;
    };

    const data = child(root, 'sheetData');
    let rowCursor = -1;
    for (const row of data ? childrenNamed(data, 'row') : []) {
      const rn = row.attrs.r ? Number(row.attrs.r) - 1 : rowCursor + 1;
      rowCursor = Number.isInteger(rn) && rn >= 0 ? rn : rowCursor + 1;
      let colCursor = -1;
      for (const c of childrenNamed(row, 'c')) {
        const ref = c.attrs.r ? parseAddress(c.attrs.r) : null;
        const r = ref ? ref.row : rowCursor;
        const col = ref ? ref.col : colCursor + 1;
        colCursor = col;
        note(r, col);
        const cell = this.readCell(c, shared, `${sheet}!${addressOf(r, col)}`, warnings);
        if (cell) stored.set(`${r},${col}`, cell);
      }
    }
    const dim = root.children.find((n) => n.name === 'dimension')?.attrs.ref;
    const dimRange = dim ? parseRange(dim) : null;
    if (dimRange) note(dimRange.r1, dimRange.c1);

    const merges = (child(root, 'mergeCells') ? childrenNamed(child(root, 'mergeCells') as XmlNode, 'mergeCell') : []).flatMap((m) => {
      const range = m.attrs.ref ? parseRange(m.attrs.ref) : null;
      return range ? [range] : [];
    });
    for (const m of merges) note(m.r1, m.c1);

    const rows = maxRow + 1;
    const cols = maxCol + 1;
    if (rows * cols > MAX_CELLS) throw new ExtractError('too-large', `The sheet "${sheet}" is ${rows} rows by ${cols} columns, which is too large to be a curriculum table.`);

    const cells: Cell[][] = [];
    for (let r = 0; r < rows; r++) {
      const line: Cell[] = [];
      for (let c = 0; c < cols; c++) {
        const s = stored.get(`${r},${c}`);
        const cell: Cell = { row: r, col: c, text: s?.text ?? '', kind: s?.kind ?? 'empty', source: { type: 'xlsx', file, sheet, address: addressOf(r, c) } };
        if (s?.formula) cell.formula = true;
        line.push(cell);
      }
      cells.push(line);
    }

    // ---- merged ranges: the top-left value is copied across the whole range ------------------------------------------
    for (const m of merges) {
      const area = (m.r1 - m.r0 + 1) * (m.c1 - m.c0 + 1);
      if (area > MAX_MERGE_CELLS) {
        warnings.push({ code: 'merge-too-large', message: `A merged range of ${area} cells on "${sheet}" was ignored.`, location: `${sheet}!${addressOf(m.r0, m.c0)}` });
        continue;
      }
      const origin = (cells[m.r0] as Cell[])[m.c0] as Cell;
      let overlaps = false;
      for (let r = m.r0; r <= m.r1 && !overlaps; r++) {
        for (let c = m.c0; c <= m.c1; c++) {
          if ((cells[r] as Cell[])[c]?.span) {
            overlaps = true;
            break;
          }
        }
      }
      if (overlaps) {
        warnings.push({ code: 'merge-overlap', message: `Merged ranges overlap at ${addressOf(m.r0, m.c0)} on "${sheet}"; the first one was kept.`, location: `${sheet}!${addressOf(m.r0, m.c0)}` });
        continue;
      }
      const rowSpan = m.r1 - m.r0 + 1;
      const colSpan = m.c1 - m.c0 + 1;
      for (let r = m.r0; r <= m.r1; r++) {
        for (let c = m.c0; c <= m.c1; c++) {
          const cell = (cells[r] as Cell[])[c] as Cell;
          const isOrigin = r === m.r0 && c === m.c0;
          if (!isOrigin) {
            cell.text = origin.text;
            cell.kind = origin.kind;
            if (origin.formula) cell.formula = true;
          }
          cell.span = { originRow: m.r0, originCol: m.c0, rowSpan, colSpan, isOrigin };
        }
      }
    }

    return { id: `${file}#${sheet}`, file, kind: 'xlsx', name: sheet, rows, cols, cells };
  }

  private readCell(c: XmlNode, shared: readonly string[], where: string, warnings: ExtractWarning[]): Stored | null {
    const type = c.attrs.t ?? 'n';
    const formula = child(c, 'f') !== undefined;
    const v = child(c, 'v')?.text;
    const done = (text: string, kind: CellKind): Stored => ({ text, kind: text === '' ? 'empty' : kind, formula });
    if (type === 'inlineStr') {
      const is = child(c, 'is');
      return is ? done(stringItemText(is), 'text') : null;
    }
    if (v === undefined) {
      if (formula) {
        warnings.push({ code: 'formula-no-value', message: `${where} holds a formula with no saved value. Formulas are never calculated, so the cell is empty.`, location: where });
        return { text: '', kind: 'empty', formula: true };
      }
      return null;
    }
    switch (type) {
      case 's': {
        const trimmed = v.trim();
        const idx = trimmed === '' ? Number.NaN : Number(trimmed);
        const text = Number.isInteger(idx) && idx >= 0 ? shared[idx] : undefined;
        if (text === undefined) {
          warnings.push({ code: 'bad-shared-string', message: `${where} points at a text that does not exist.`, location: where });
          return null;
        }
        return done(text, 'text');
      }
      case 'str':
        return done(decodeOoxmlEscapes(v), 'text');
      case 'b':
        return done(v.trim() === '1' ? 'TRUE' : 'FALSE', 'boolean');
      case 'e':
        warnings.push({ code: 'error-value', message: `${where} holds the error ${v.trim()}.`, location: where });
        return done(v.trim(), 'error');
      case 'd':
        return done(v.trim(), 'text');
      default:
        return done(v.trim(), 'number');
    }
  }
}
