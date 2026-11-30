import type { Cell, CellGrid, ExtractWarning, PdfBox, StrippedLine } from './grid';

/**
 * Rebuilds tables from the position of every piece of text on a PDF page. The ORDER of text in the PDF file is never used: a
 * file may list the code, AU and prerequisite columns as one block and the titles and types as another. Only x and y matter.
 *
 *   1. Items on the same baseline form a line; items of one line that nearly touch form one fragment (a cell's text).
 *   2. Lines that repeat in the top or bottom margin of every page (page furniture) are removed and reported.
 *   3. Consecutive lines with two or more fragments, close together, form a run: one table. A line with a single fragment
 *      (a title, a total) is a run of its own.
 *   4. Within a run, the x-extent of every fragment is laid over the others; the empty vertical gaps between the merged extents
 *      are the column gutters, so a centred header over left-aligned cells still lands in the right column. Runs that start with
 *      the same header line (every semester's table in one document) share their columns, so a table with short titles is
 *      not split differently from its neighbours.
 *   5. Each fragment goes to the row of its line and the column whose extent contains it.
 * Cells that are empty stay in the grid.
 */

/** One piece of text as pdf.js reports it. y is the baseline, with larger y higher on the page. */
export interface PdfTextBox {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfPageText {
  number: number;
  width: number;
  height: number;
  items: readonly PdfTextBox[];
}

export interface PdfTableOptions {
  file: string;
  /** Share of the page height, from the top and from the bottom, in which a repeated line counts as page furniture. */
  marginRatio?: number;
  /** Items on one line closer than this (times the text height) are one fragment. */
  mergeGap?: number;
  /** An empty vertical band at least this wide (times the text height) separates two columns. */
  gutter?: number;
  /** Two baselines closer than this (times the text height) are the same line. */
  lineTolerance?: number;
  /** Lines further apart than this (times the text height) are different tables, whatever they hold. */
  runGap?: number;
}

interface Fragment {
  text: string;
  x0: number;
  x1: number;
  y: number;
  h: number;
}

interface Line {
  y: number;
  h: number;
  fragments: Fragment[];
}

const DEFAULTS = { marginRatio: 0.1, mergeGap: 0.5, gutter: 0.5, lineTolerance: 0.4, runGap: 2.5 };

const median = (xs: number[], fallback: number): number => {
  if (xs.length === 0) return fallback;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
};

/** Text with digits blanked, so "Page 1" and "Page 2" count as the same repeated line. */
const furnitureKey = (text: string): string => text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

function toLines(items: readonly PdfTextBox[], medH: number, o: Required<Omit<PdfTableOptions, 'file'>>): Line[] {
  const real = items.filter((i) => i.str.trim() !== '').map((i) => ({ ...i, height: i.height > 0 ? i.height : medH }));
  real.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; items: typeof real }[] = [];
  for (const it of real) {
    const row = rows.find((r) => Math.abs(r.y - it.y) <= o.lineTolerance * medH);
    if (row) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  return rows.map((r) => {
    r.items.sort((a, b) => a.x - b.x);
    const fragments: Fragment[] = [];
    for (const it of r.items) {
      const last = fragments[fragments.length - 1];
      const h = Math.max(it.height, medH * 0.5);
      if (last && it.x - last.x1 < o.mergeGap * Math.max(h, last.h)) {
        const touching = it.x - last.x1 <= 0.1 * medH;
        const space = last.text.endsWith(' ') || it.str.startsWith(' ') || touching ? '' : ' ';
        last.text = `${last.text}${space}${it.str}`;
        last.x1 = Math.max(last.x1, it.x + it.width);
        last.h = Math.max(last.h, h);
      } else {
        fragments.push({ text: it.str, x0: it.x, x1: it.x + it.width, y: r.y, h });
      }
    }
    for (const f of fragments) f.text = f.text.replace(/\s+/g, ' ').trim();
    return { y: r.y, h: Math.max(...fragments.map((f) => f.h)), fragments: fragments.filter((f) => f.text !== '') };
  }).filter((l) => l.fragments.length > 0);
}

/** Merged x-extents of the fragments of a run, separated by gaps of at least `minGutter`. */
function columnsOf(lines: readonly Line[], minGutter: number): { x0: number; x1: number }[] {
  const spans = lines.flatMap((l) => l.fragments.map((f) => ({ x0: f.x0, x1: f.x1 }))).sort((a, b) => a.x0 - b.x0);
  const cols: { x0: number; x1: number }[] = [];
  for (const s of spans) {
    const last = cols[cols.length - 1];
    if (last && s.x0 - last.x1 < minGutter) last.x1 = Math.max(last.x1, s.x1);
    else cols.push({ x0: s.x0, x1: s.x1 });
  }
  return cols;
}

const round = (n: number) => Math.round(n * 100) / 100;

export interface PdfTables {
  grids: CellGrid[];
  warnings: ExtractWarning[];
  stripped: StrippedLine[];
}

export function rebuildPdfGrids(pages: readonly PdfPageText[], options: PdfTableOptions): PdfTables {
  const o = { ...DEFAULTS, ...options };
  const warnings: ExtractWarning[] = [];
  const stripped: StrippedLine[] = [];
  const medH = median(pages.flatMap((p) => p.items.filter((i) => i.str.trim() !== '' && i.height > 0).map((i) => i.height)), 10);
  const minGutter = o.gutter * medH;

  const linesByPage = pages.map((p) => toLines(p.items, medH, o));

  // ---- page furniture: the same line in the top or bottom margin on at least half of the pages (and at least two) ---------
  const inMargin = (p: PdfPageText, l: Line) => l.y > p.height * (1 - o.marginRatio) || l.y < p.height * o.marginRatio;
  const lineText = (l: Line) => l.fragments.map((f) => f.text).join(' ');
  const seen = new Map<string, Set<number>>();
  pages.forEach((p, i) => {
    for (const l of linesByPage[i] as Line[]) {
      if (!inMargin(p, l)) continue;
      const key = furnitureKey(lineText(l));
      if (key === '') continue;
      const set = seen.get(key) ?? new Set<number>();
      set.add(p.number);
      seen.set(key, set);
    }
  });
  const need = Math.max(2, Math.ceil(pages.length * 0.5));
  const furniture = new Set([...seen.entries()].filter(([, set]) => set.size >= need).map(([key]) => key));

  // ---- lines kept, and the runs on every page ----------------------------------------------------------------------
  interface Run {
    page: number;
    lines: Line[];
    signature: string | null;
    columns: { x0: number; x1: number }[];
  }
  const kept: Line[][] = [];
  const runsByPage: { run: Run; lineIndexes: number[] }[][] = [];
  pages.forEach((p, pi) => {
    const lines = (linesByPage[pi] as Line[]).filter((l) => {
      if (inMargin(p, l) && furniture.has(furnitureKey(lineText(l)))) {
        stripped.push({ page: p.number, text: lineText(l), y: round(l.y) });
        return false;
      }
      return true;
    });
    if (lines.length === 0) {
      warnings.push({ code: 'empty-page', message: `Page ${p.number} has no text after page headers and footers were removed.`, location: `page ${p.number}` });
    }
    kept.push(lines);
    const runs: { run: Run; lineIndexes: number[] }[] = [];
    lines.forEach((l, i) => {
      const prev = lines[i - 1];
      const joins = l.fragments.length >= 2 && prev !== undefined && prev.fragments.length >= 2 && prev.y - l.y <= o.runGap * medH;
      if (!joins || runs.length === 0) {
        const first = l.fragments.length >= 2 ? l.fragments.map((f) => f.text.toLowerCase()).join('|') : null;
        runs.push({ run: { page: p.number, lines: [], signature: first, columns: [] }, lineIndexes: [] });
      }
      const cur = runs[runs.length - 1] as { run: Run; lineIndexes: number[] };
      cur.run.lines.push(l);
      cur.lineIndexes.push(i);
    });
    runsByPage.push(runs);
  });

  // columns: from each run's own fragments, or from every run that starts with the same header line
  const all = runsByPage.flat().map((r) => r.run);
  const bySignature = new Map<string, Run[]>();
  for (const r of all) if (r.signature !== null) bySignature.set(r.signature, [...(bySignature.get(r.signature) ?? []), r]);
  for (const r of all) {
    const group = r.signature !== null ? (bySignature.get(r.signature) as Run[]) : [r];
    r.columns = columnsOf(group.length >= 2 ? group.flatMap((g) => g.lines) : r.lines, minGutter);
  }

  const grids: CellGrid[] = [];
  pages.forEach((p, pi) => {
    const lines = kept[pi] as Line[];
    const runs = runsByPage[pi] as { run: Run; lineIndexes: number[] }[];
    const runOfLine: number[] = [];
    runs.forEach((r, ri) => r.lineIndexes.forEach((i) => (runOfLine[i] = ri)));
    const runColumns = runs.map((r) => r.run.columns);
    const cols = Math.max(1, ...runColumns.map((c) => c.length));
    const cells: Cell[][] = lines.map((l, row) => {
      const columns = runColumns[runOfLine[row] as number] as { x0: number; x1: number }[];
      const band = { y0: l.y, y1: l.y + l.h };
      const out: Cell[] = [];
      for (let col = 0; col < cols; col++) {
        const c = columns[col];
        const bbox: PdfBox = { x0: c?.x0 ?? 0, x1: c?.x1 ?? 0, ...band };
        out.push({ row, col, text: '', kind: 'empty', source: { type: 'pdf', file: o.file, page: p.number, bbox } });
      }
      for (const f of l.fragments) {
        const col = columns.findIndex((c) => f.x0 >= c.x0 - 0.01 && f.x1 <= c.x1 + 0.01);
        const target = out[Math.max(0, col)] as Cell;
        const bbox = target.source.type === 'pdf' ? target.source.bbox : { x0: f.x0, x1: f.x1, y0: l.y, y1: l.y + l.h };
        if (target.text === '') {
          target.text = f.text;
          target.source = { type: 'pdf', file: o.file, page: p.number, bbox: { x0: f.x0, y0: l.y, x1: f.x1, y1: l.y + f.h } };
        } else {
          // two fragments in one column (they were closer than a gutter but not touching): same cell
          target.text = `${target.text} ${f.text}`;
          const b = target.source.type === 'pdf' ? target.source.bbox : bbox;
          target.source = { type: 'pdf', file: o.file, page: p.number, bbox: { x0: Math.min(b.x0, f.x0), y0: l.y, x1: Math.max(b.x1, f.x1), y1: l.y + f.h } };
        }
        target.kind = /^-?\d+(\.\d+)?$/.test(target.text) ? 'number' : 'text';
      }
      return out;
    });

    grids.push({
      id: `${o.file}#page-${p.number}`,
      file: o.file,
      kind: 'pdf',
      name: `page ${p.number}`,
      rows: lines.length,
      cols,
      cells,
      pdf: {
        page: p.number,
        width: p.width,
        height: p.height,
        rowY: lines.map((l) => round(l.y)),
        rowRun: runOfLine,
        runColumns: runColumns.map((cs) => cs.map((c) => ({ x0: round(c.x0), x1: round(c.x1) }))),
      },
    });
  });
  return { grids, warnings, stripped };
}
