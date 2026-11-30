import type { CellGrid } from '../../src/domain/import/grid';

/** A readable text table of a grid, for looking at what an extraction produced. Empty cells show as "·". */
export function dumpGrid(g: CellGrid, opts: { maxCol?: number; width?: number } = {}): string {
  const width = opts.width ?? 28;
  const lines = [`# ${g.id}  (${g.rows} rows x ${g.cols} cols${g.hidden ? ', hidden' : ''})`];
  for (const row of g.cells) {
    const parts = row.slice(0, opts.maxCol ?? row.length).map((c) => {
      const t = c.text === '' ? '·' : c.text.replace(/\s+/g, ' ');
      const mark = c.span && !c.span.isOrigin ? '↳' : '';
      const s = `${mark}${t}`;
      return s.length > width ? `${s.slice(0, width - 1)}…` : s;
    });
    lines.push(`${String(row[0]?.row ?? 0).padStart(4)} | ${parts.join(' | ')}`);
  }
  return lines.join('\n');
}
