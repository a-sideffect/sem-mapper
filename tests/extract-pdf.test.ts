import { describe, expect, it } from 'vitest';
import { PdfExtractor } from '../src/infra/import/pdf/PdfExtractor';
import { PdfJsPageReader } from '../src/infra/import/pdf/PdfJsPageReader';
import { rebuildPdfGrids, type PdfPageText, type PdfTextBox } from '../src/domain/import/pdfTable';
import type { CellGrid } from '../src/domain/import/grid';
import { buildPdf, type PdfPageSpec } from './helpers/pdfBuilder';
import { nodePdfJs } from './helpers/pdfjsNode';

// Made-up programme: invented codes and titles, laid out like a recommended-schedule PDF (centred headers over left-aligned
// cells, title and total lines on their own, a footer on every page, and a table that continues on a second page).

const CHAR = 4.5;
/** A piece of text as pdf.js reports it: width from the string, and a wide blank "spacer" item between cells. */
const t = (str: string, x: number, y: number, size = 8.6): PdfTextBox => ({ str, x, y, width: str.length * CHAR, height: size });
const spacer = (x: number, y: number): PdfTextBox => ({ str: ' ', x, y, width: 90, height: 0 });

/** One schedule row: code, title, type, AU, prerequisite at the columns the real layout uses. */
const row = (y: number, code: string, title: string, type: string, au: string, pre: string): PdfTextBox[] => [
  ...(code ? [t(code, 45, y)] : []),
  spacer(100, y),
  t(title, 94, y),
  t(type, 380 - (type.length * CHAR) / 2, y), // centred, as in the real layout
  t(au, au.length > 1 ? 435 : 437, y),
  t(pre, 480, y),
];
const header = (y: number): PdfTextBox[] => [t('Course Code', 36, y), t('Course Title', 180, y), t('Type', 360, y), t('AU', 434, y), t('Pre-requisite', 487, y)];
const footer = (n: number): PdfTextBox[] => [t(`Page ${n}`, 120, 25.6), t('Classification: Restricted', 256, 25.6)];

const page1 = (): PdfPageText => ({
  number: 1,
  width: 596,
  height: 842,
  items: [
    t('CURRICULUM FOR TEST PROGRAMME', 170, 760),
    t('YEAR 1 SEMESTER 1', 263, 700),
    ...header(688),
    ...row(676, 'AA1001', 'Intro to Testing', 'Core', '3', 'Nil'),
    ...row(664.7, 'AA1002', 'Advanced Widgets & Gadgets', 'Professional Series', '4', 'AA1001 (co-req)'),
    ...row(653.4, 'BB2000', 'Careers', 'C-Core', '2', 'Nil'),
    ...row(642.1, '', 'Broadening Elective', 'BDE', '3', 'Refer to Class Schedule'),
    t('12', 435, 630.8),
    t('YEAR 1 SEMESTER 2', 263, 600),
    ...header(588),
    ...row(576, 'AA1003', 'Second Course', 'Core', '10', 'AA1001'),
    t('Year 1 Total AU', 342, 60),
    t('22', 434, 60),
    ...footer(1),
  ],
});
const page2 = (): PdfPageText => ({
  number: 2,
  width: 596,
  height: 842,
  items: [
    ...header(752),
    ...row(740, 'AA1004', 'Continued Course', 'Core', '3', 'Nil'),
    ...row(728.7, 'CSL', 'Service learning - Part 1', 'CSL', '-', '(Continue in Semester 2)'),
    t('6', 437, 717.4),
    ...footer(2),
  ],
});

const rowsOf = (g: CellGrid) => g.cells.map((r) => r.map((c) => c.text));
const shuffle = <T,>(xs: readonly T[]): T[] => xs.map((x, i) => [x, (i * 7919) % 104729] as const).sort((a, b) => a[1] - b[1]).map(([x]) => x);

describe('pdf tables: rebuilding from positions', () => {
  const out = rebuildPdfGrids([page1(), page2()], { file: 'plan.pdf' });
  const [p1, p2] = out.grids as [CellGrid, CellGrid];

  it('gives one grid per page and removes the footer that repeats on every page (digits ignored), reporting it', () => {
    expect(out.grids.map((g) => g.id)).toEqual(['plan.pdf#page-1', 'plan.pdf#page-2']);
    expect(out.stripped).toEqual([
      { page: 1, text: 'Page 1 Classification: Restricted', y: 25.6 },
      { page: 2, text: 'Page 2 Classification: Restricted', y: 25.6 },
    ]);
    expect(rowsOf(p1).flat().some((x) => x.includes('Classification'))).toBe(false);
  });

  it('puts every cell in its column, with the header over the cells it heads', () => {
    const r = rowsOf(p1);
    expect(r[0]).toEqual(['CURRICULUM FOR TEST PROGRAMME', '', '', '', '']);
    expect(r[1]?.[0]).toBe('YEAR 1 SEMESTER 1');
    expect(r[2]).toEqual(['Course Code', 'Course Title', 'Type', 'AU', 'Pre-requisite']);
    expect(r[3]).toEqual(['AA1001', 'Intro to Testing', 'Core', '3', 'Nil']);
    expect(r[4]).toEqual(['AA1002', 'Advanced Widgets & Gadgets', 'Professional Series', '4', 'AA1001 (co-req)']);
    // a two-digit right-aligned AU starts further left but stays in the AU column
    expect(r.find((x) => x[0] === 'AA1003')).toEqual(['AA1003', 'Second Course', 'Core', '10', 'AA1001']);
  });

  it('keeps an empty cell where the source has none (a row with no code)', () => {
    const r = p1.cells.find((x) => x[1]?.text === 'Broadening Elective') as CellGrid['cells'][number];
    expect(r[0]).toMatchObject({ text: '', kind: 'empty' });
    expect(r[0]?.source).toMatchObject({ type: 'pdf', page: 1 });
    expect(r.map((c) => c.col)).toEqual([0, 1, 2, 3, 4]);
  });

  it('treats a lone title or total as a row of its own, whatever column it sits over', () => {
    const r = rowsOf(p1);
    const total = r.find((x) => x[0] === '12') as string[];
    expect(total.slice(1)).toEqual(['', '', '', '']);
    expect(p1.pdf?.rowRun[p1.rows - 1]).not.toBe(p1.pdf?.rowRun[p1.rows - 2]); // the footer is gone; last row is its own run
    // the total is a number whose box shows where it sat on the page
    const cell = p1.cells[r.indexOf(total)]?.[0];
    expect(cell?.kind).toBe('number');
    expect(cell?.source.type === 'pdf' && cell.source.bbox.x0).toBe(435);
  });

  it('does not strip a margin line that appears on one page only', () => {
    expect(rowsOf(p1).flat()).toContain('Year 1 Total AU');
  });

  it('reads a table that continues on the next page, with its repeated header', () => {
    const r = rowsOf(p2);
    expect(r[0]).toEqual(['Course Code', 'Course Title', 'Type', 'AU', 'Pre-requisite']);
    expect(r[1]).toEqual(['AA1004', 'Continued Course', 'Core', '3', 'Nil']);
    expect(r[2]).toEqual(['CSL', 'Service learning - Part 1', 'CSL', '-', '(Continue in Semester 2)']);
    expect(p2.pdf?.page).toBe(2);
  });

  it('never depends on the order of text in the file', () => {
    // all the code/AU/prerequisite pieces first, then titles and types, then the rest: as some real PDFs are written
    const blocks = (p: PdfPageText): PdfPageText => ({
      ...p,
      items: [...p.items.filter((i) => i.x < 100 || i.x > 400), ...p.items.filter((i) => i.x >= 100 && i.x <= 400).reverse()],
    });
    const a = rebuildPdfGrids([blocks(page1()), blocks(page2())], { file: 'plan.pdf' });
    const b = rebuildPdfGrids([{ ...page1(), items: shuffle(page1().items) }, { ...page2(), items: shuffle(page2().items) }], { file: 'plan.pdf' });
    expect(a.grids).toEqual(out.grids);
    expect(b.grids).toEqual(out.grids);
  });

  it('joins words of one cell, and reports where every cell sits', () => {
    const g = rebuildPdfGrids([{ number: 1, width: 596, height: 842, items: [t('Core', 100, 500), { str: ' ', x: 118, y: 500, width: 2, height: 8.6 }, t('Skills', 120, 500), t('AU', 300, 500)] }], { file: 'w.pdf' }).grids[0] as CellGrid;
    expect(rowsOf(g)).toEqual([['Core Skills', 'AU']]);
    expect(g.cells[0]?.[0]?.source).toMatchObject({ type: 'pdf', file: 'w.pdf', page: 1 });
    expect(g.pdf?.runColumns).toEqual([[{ x0: 100, x1: 147 }, { x0: 300, x1: 309 }]]);
    expect(g.pdf?.rowY).toEqual([500]);
  });

  it('rows are separate lines even when their baselines differ slightly', () => {
    const items = [t('a', 50, 500), t('b', 200, 500.4), t('c', 50, 480), t('d', 200, 479.8)];
    const g = rebuildPdfGrids([{ number: 1, width: 596, height: 842, items }], { file: 'j.pdf' }).grids[0] as CellGrid;
    expect(rowsOf(g)).toEqual([['a', 'b'], ['c', 'd']]);
    expect(g.pdf?.rowRun).toEqual([0, 0]);
  });

  it('removes furniture only when it repeats: a lone page, or one page of three, keeps its footer', () => {
    const single = rebuildPdfGrids([page1()], { file: 's.pdf' });
    expect(single.stripped).toEqual([]);
    expect(rowsOf(single.grids[0] as CellGrid).some((x) => x.join(' ').includes('Classification'))).toBe(true);
    const three = rebuildPdfGrids([page1(), page2(), { number: 3, width: 596, height: 842, items: [t('Notes', 50, 700), t('Only here', 200, 700), ...footer(3)] }], { file: 't.pdf' });
    expect(three.stripped.map((s) => s.page)).toEqual([1, 2, 3]); // the footer text matches once digits are ignored: on all three
    const lone = rebuildPdfGrids([page1(), page2(), { number: 3, width: 596, height: 842, items: [t('Notes', 50, 700), t('Only here', 200, 700)] }], { file: 't.pdf' });
    expect(lone.stripped.map((s) => s.page)).toEqual([1, 2]); // 2 of 3 pages is enough
    const one = rebuildPdfGrids([page1(), { number: 2, width: 596, height: 842, items: [t('x', 50, 700)] }, { number: 3, width: 596, height: 842, items: [t('y', 50, 700)] }], { file: 't.pdf' });
    expect(one.stripped).toEqual([]); // the footer is on 1 of 3 pages
  });

  it('warns about a page with nothing but furniture', () => {
    const r = rebuildPdfGrids([page1(), { number: 2, width: 596, height: 842, items: footer(2) }], { file: 'e.pdf' });
    expect(r.warnings.map((w) => w.code)).toEqual(['empty-page']);
    expect((r.grids[1] as CellGrid).rows).toBe(0);
  });

  it('ignores blank and zero-height items', () => {
    const g = rebuildPdfGrids([{ number: 1, width: 596, height: 842, items: [t('x', 50, 500), { str: '', x: 70, y: 500, width: 0, height: 0 }, spacer(80, 500), t('y', 300, 500)] }], { file: 'b.pdf' }).grids[0] as CellGrid;
    expect(rowsOf(g)).toEqual([['x', 'y']]);
  });
});

describe('pdf files through pdf.js', () => {
  const reader = new PdfJsPageReader(nodePdfJs);
  const extractor = new PdfExtractor(reader);
  const spec = (p: PdfPageText): PdfPageSpec => ({ texts: p.items.filter((i) => i.str.trim() !== '').map((i) => ({ x: i.x, y: i.y, str: i.str, size: 9 })) });
  const bytes = buildPdf([spec(page1()), spec(page2())]);

  it('reads a real PDF file into the same grid', async () => {
    const r = await extractor.extract({ fileName: 'plan.pdf', bytes });
    expect(r.kind).toBe('pdf');
    expect(r.grids).toHaveLength(2);
    const g1 = r.grids[0] as CellGrid;
    expect(rowsOf(g1)).toContainEqual(['AA1001', 'Intro to Testing', 'Core', '3', 'Nil']);
    expect(rowsOf(g1)).toContainEqual(['Course Code', 'Course Title', 'Type', 'AU', 'Pre-requisite']);
    expect(rowsOf(r.grids[1] as CellGrid)).toContainEqual(['CSL', 'Service learning - Part 1', 'CSL', '-', '(Continue in Semester 2)']);
    expect(r.stripped.map((s) => s.page)).toEqual([1, 2]);
  });

  it('gives the same grid when the pieces are written in another order', async () => {
    const shuffled = buildPdf([{ texts: shuffle(spec(page1()).texts) }, { texts: shuffle(spec(page2()).texts) }]);
    const a = await extractor.extract({ fileName: 'plan.pdf', bytes });
    const b = await extractor.extract({ fileName: 'plan.pdf', bytes: shuffled });
    expect(b.grids.map(rowsOf)).toEqual(a.grids.map(rowsOf));
  });

  it('does not change the bytes it was given', async () => {
    const copy = new Uint8Array(bytes);
    await extractor.extract({ fileName: 'plan.pdf', bytes });
    expect(bytes).toEqual(copy);
  });

  it('refuses a PDF with no text layer: "scanned PDF not supported"', async () => {
    const scanned = buildPdf([{ texts: [], picture: true }, { texts: [], picture: true }]);
    await expect(extractor.extract({ fileName: 'scan.pdf', bytes: scanned })).rejects.toMatchObject({ code: 'scanned-pdf', message: expect.stringContaining('Scanned PDF not supported') });
  });

  it('warns, but still reads, when only some pages are pictures', async () => {
    const mixed = buildPdf([spec(page1()), { texts: [], picture: true }, spec(page2())]);
    const r = await extractor.extract({ fileName: 'mixed.pdf', bytes: mixed });
    expect(r.warnings.map((w) => w.code)).toEqual(['empty-page']);
    expect(r.warnings[0]?.location).toBe('page 2');
    expect(r.grids.map((g) => g.rows > 0)).toEqual([true, false, true]);
  });

  it('says a damaged PDF is damaged', async () => {
    const junk = new TextEncoder().encode('%PDF-1.4\nthis is not a pdf at all');
    await expect(extractor.extract({ fileName: 'bad.pdf', bytes: junk })).rejects.toMatchObject({ code: 'corrupt-file' });
  });

  it('only accepts files that start like a PDF and are named like one', () => {
    expect(extractor.accepts({ fileName: 'a.PDF', bytes })).toBe(true);
    expect(extractor.accepts({ fileName: 'a.xlsx', bytes })).toBe(false);
    expect(extractor.accepts({ fileName: 'a.pdf', bytes: new TextEncoder().encode('PK\u0003\u0004') })).toBe(false);
  });
});
