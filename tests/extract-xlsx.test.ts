import { describe, expect, it } from 'vitest';
import type { Cell, CellGrid } from '../src/domain/import/grid';
import { XlsxExtractor } from '../src/infra/import/xlsx/XlsxExtractor';
import { buildRawSheetXlsx, buildXlsx, buildZip, type SheetSpec } from './helpers/xlsxBuilder';

// Made-up content only: the same kinds of layout the real curriculum sheets use (merged titles, empty cells, formulas), but
// with invented codes and values.
const x = new XlsxExtractor();
const enc = new TextEncoder();
const run = (sheets: SheetSpec[], opts?: Parameters<typeof buildXlsx>[1], name = 'f.xlsx') => x.extract({ fileName: name, bytes: buildXlsx(sheets, opts) });
const one = async (cells: SheetSpec['cells'], extra: Partial<SheetSpec> = {}, opts?: Parameters<typeof buildXlsx>[1]) => {
  const r = await run([{ name: 'S1', cells, ...extra }], opts);
  return { ...r, g: r.grids[0] as CellGrid };
};
const at = (g: CellGrid, row: number, col: number) => (g.cells[row] as Cell[])[col] as Cell;

describe('xlsx: reading values', () => {
  it('reads text, numbers, booleans and rich text, keeping each exactly as stored', async () => {
    const { g } = await one({ A1: 'Code', B1: 'AU', A2: ' AA1000', B2: 3, C2: 2.5, D2: true, E2: { rich: ['Pro', 'fessional'] }, F2: { inline: 'inline text' }, A3: 'line1\nline2' });
    expect(at(g, 0, 0)).toMatchObject({ text: 'Code', kind: 'text' });
    expect(at(g, 1, 0).text).toBe(' AA1000'); // a leading space is kept: cleaning is the next stage's job
    expect(at(g, 1, 1)).toMatchObject({ text: '3', kind: 'number' });
    expect(at(g, 1, 2)).toMatchObject({ text: '2.5', kind: 'number' });
    expect(at(g, 1, 3)).toMatchObject({ text: 'TRUE', kind: 'boolean' });
    expect(at(g, 1, 4).text).toBe('Professional'); // runs joined, phonetic guide left out
    expect(at(g, 1, 5).text).toBe('inline text');
    expect(at(g, 2, 0).text).toBe('line1\nline2');
  });

  it('reads the value a formula saved and NEVER calculates anything', async () => {
    const { g, warnings } = await one({ A1: 3, B1: 4, C1: { formula: 'A1+B1', value: 99 }, D1: { formula: 'CONCAT("a","b")', value: 'saved text' }, E1: { formula: 'A1*1000' } });
    expect(at(g, 0, 2)).toMatchObject({ text: '99', kind: 'number', formula: true }); // not 7
    expect(at(g, 0, 3)).toMatchObject({ text: 'saved text', formula: true });
    expect(at(g, 0, 4)).toMatchObject({ text: '', kind: 'empty', formula: true });
    expect(warnings.map((w) => w.code)).toEqual(['formula-no-value']);
    expect(warnings[0]?.location).toBe('S1!E1');
  });

  it('keeps an error value as text and says so', async () => {
    const { g, warnings } = await one({ A1: { error: '#REF!' } });
    expect(at(g, 0, 0)).toMatchObject({ text: '#REF!', kind: 'error' });
    expect(warnings[0]).toMatchObject({ code: 'error-value', location: 'S1!A1' });
  });

  it('warns about a text that does not exist instead of guessing', async () => {
    const bytes = buildRawSheetXlsx('<row r="1"><c r="A1" t="s"><v>99</v></c><c r="B1" t="s"><v>0</v></c></row>', '<si><t>only one</t></si>');
    const r = await x.extract({ fileName: 'b.xlsx', bytes });
    const g = r.grids[0] as CellGrid;
    expect(at(g, 0, 0)).toMatchObject({ text: '', kind: 'empty' });
    expect(at(g, 0, 1).text).toBe('only one');
    expect(r.warnings).toEqual([{ code: 'bad-shared-string', message: 'S1!A1 points at a text that does not exist.', location: 'S1!A1' }]);
  });
});

describe('xlsx: the grid', () => {
  it('keeps empty cells and numbers rows and columns from A1, so positions match the sheet', async () => {
    const { g } = await one({ C3: 'x', E5: 'y' });
    expect([g.rows, g.cols]).toEqual([5, 5]);
    expect(g.cells.every((row) => row.length === 5)).toBe(true);
    expect(at(g, 0, 0)).toMatchObject({ text: '', kind: 'empty', row: 0, col: 0 });
    expect(at(g, 2, 2).text).toBe('x');
    expect(at(g, 4, 4).text).toBe('y');
    expect(at(g, 3, 3).kind).toBe('empty');
  });

  it('gives every cell its source: file, sheet and address', async () => {
    const { g } = await x.extract({ fileName: 'plan.xlsx', bytes: buildXlsx([{ name: 'Sheet A', cells: { B2: 'v', C3: 'w' } }]) }).then((r) => ({ g: r.grids[0] as CellGrid }));
    expect(at(g, 1, 1).source).toEqual({ type: 'xlsx', file: 'plan.xlsx', sheet: 'Sheet A', address: 'B2' });
    expect(at(g, 0, 0).source).toEqual({ type: 'xlsx', file: 'plan.xlsx', sheet: 'Sheet A', address: 'A1' }); // empty cells too
    expect(g.id).toBe('plan.xlsx#Sheet A');
  });

  it('extends the grid to the sheet\'s declared dimension (empty styled cells count)', async () => {
    const { g } = await one({ B2: 'a', C3: null }, { dimension: 'B2:F8' });
    expect([g.rows, g.cols]).toEqual([8, 6]);
  });

  it('reads cells without addresses in order, and rows that are out of order', async () => {
    // hand-built part: no r attributes on cells, rows 2 then 1
    const bytes = buildRawSheetXlsx('<row r="2"><c><v>5</v></c><c><v>6</v></c></row><row r="1"><c t="inlineStr"><is><t>top</t></is></c></row>');
    const r = await x.extract({ fileName: 'h.xlsx', bytes });
    const g = r.grids[0] as CellGrid;
    expect([at(g, 0, 0).text, at(g, 1, 0).text, at(g, 1, 1).text]).toEqual(['top', '5', '6']);
  });
});

describe('xlsx: merged cells', () => {
  it('copies the top-left value across the range and says which cell it came from', async () => {
    const { g } = await one({ B2: 'Title', B3: 'a' }, { merges: ['B2:D2'] });
    for (const c of [1, 2, 3]) expect(at(g, 1, c).text).toBe('Title');
    expect(at(g, 1, 1).span).toEqual({ originRow: 1, originCol: 1, rowSpan: 1, colSpan: 3, isOrigin: true });
    expect(at(g, 1, 3).span).toEqual({ originRow: 1, originCol: 1, rowSpan: 1, colSpan: 3, isOrigin: false });
    expect(at(g, 1, 3).source).toMatchObject({ address: 'D2' }); // its own address, not the origin's
    expect(at(g, 2, 1).span).toBeUndefined();
  });

  it('handles a block merged over rows and columns, and an empty merged cell', async () => {
    const { g } = await one({ A1: 'Block', E5: 'z' }, { merges: ['A1:B2', 'C1:C2'] });
    expect([at(g, 0, 0).text, at(g, 0, 1).text, at(g, 1, 0).text, at(g, 1, 1).text]).toEqual(['Block', 'Block', 'Block', 'Block']);
    expect(at(g, 1, 1).span).toMatchObject({ rowSpan: 2, colSpan: 2, isOrigin: false });
    expect(at(g, 1, 2)).toMatchObject({ text: '', kind: 'empty' });
    expect(at(g, 1, 2).span).toMatchObject({ rowSpan: 2, colSpan: 1, isOrigin: false });
  });

  it('a range beyond the written cells still extends the grid', async () => {
    const { g } = await one({ A1: 'a' }, { merges: ['A1:C1'] });
    expect(g.cols).toBe(3);
    expect(at(g, 0, 2).text).toBe('a');
  });

  it('keeps the first of two overlapping merges and warns', async () => {
    const { g, warnings } = await one({ A1: 'one', B1: 'two' }, { merges: ['A1:B1', 'B1:C1'] });
    expect(warnings.map((w) => w.code)).toContain('merge-overlap');
    expect(at(g, 0, 1).text).toBe('one');
  });

  it('copies a formula\'s saved value and marks the copies', async () => {
    const { g } = await one({ A1: { formula: 'SUM(B1:B2)', value: 18 } }, { merges: ['A1:A2'] });
    expect(at(g, 1, 0)).toMatchObject({ text: '18', formula: true });
  });
});

describe('xlsx: workbooks', () => {
  it('reads every sheet in order, and flags hidden ones instead of dropping them', async () => {
    const r = await run([{ name: 'First', cells: { A1: 'a' } }, { name: 'Secret', cells: { A1: 'b' }, hidden: true }, { name: 'Third & more', cells: { A1: 'c' } }]);
    expect(r.grids.map((g) => [g.name, !!g.hidden])).toEqual([['First', false], ['Secret', true], ['Third & more', false]]);
    expect(r.grids.map((g) => g.id)).toEqual(['f.xlsx#First', 'f.xlsx#Secret', 'f.xlsx#Third & more']);
  });

  it('skips a sheet that is not a table, with a warning', async () => {
    const r = await run([{ name: 'Chart', cells: {} }], { sheetRelType: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet' });
    expect(r.grids).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(['sheet-not-a-table', 'no-sheets']);
  });

  it('accepts macro-enabled workbooks and ignores the macros', async () => {
    const bytes = buildXlsx([{ name: 'S', cells: { A1: 'v' } }], { extraParts: [{ name: 'xl/vbaProject.bin', data: enc.encode('MACRO'), method: 0 }] });
    expect(x.accepts({ fileName: 'm.xlsm', bytes })).toBe(true);
    const r = await x.extract({ fileName: 'm.xlsm', bytes });
    expect((r.grids[0] as CellGrid).cells[0]?.[0]?.text).toBe('v');
  });

  it('works on stored (uncompressed) parts too', async () => {
    const r = await run([{ name: 'S', cells: { A1: 'plain' } }], { compress: false });
    expect(((r.grids[0] as CellGrid).cells[0] as Cell[])[0]?.text).toBe('plain');
  });

  it('only accepts zip files named like workbooks', () => {
    const bytes = buildXlsx([{ name: 'S', cells: {} }]);
    expect(x.accepts({ fileName: 'a.XLSX', bytes })).toBe(true);
    expect(x.accepts({ fileName: 'a.pdf', bytes })).toBe(false);
    expect(x.accepts({ fileName: 'a.xlsx', bytes: enc.encode('%PDF-1.4') })).toBe(false);
  });
});

describe('xlsx: files that are wrong', () => {
  it('says a zip without a workbook is not an Excel file', async () => {
    const bytes = buildZip([{ name: 'readme.txt', data: enc.encode('hi') }]);
    await expect(x.extract({ fileName: 'a.xlsx', bytes })).rejects.toMatchObject({ code: 'corrupt-file' });
  });

  it('refuses XML that declares entities', async () => {
    await expect(run([{ name: 'S', cells: { A1: 'x' } }], { doctype: true })).rejects.toMatchObject({ code: 'corrupt-file' });
  });

  it('refuses a sheet whose used area is absurdly large', async () => {
    await expect(one({ A1: 'a' }, { dimension: 'A1:ZZ99999' })).rejects.toMatchObject({ code: 'too-large' });
  });

  it('refuses a password-protected workbook', async () => {
    const bytes = buildZip([{ name: 'xl/workbook.xml', data: enc.encode('<workbook/>'), method: 0, flags: 1 }]);
    await expect(x.extract({ fileName: 'a.xlsx', bytes })).rejects.toMatchObject({ code: 'encrypted' });
  });
});
