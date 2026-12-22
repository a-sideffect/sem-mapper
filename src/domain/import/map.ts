import type { BucketDraft, MappedColumn } from './draft';
import { FIELD_IDS, labelKey, matchesAny, type CompiledProfile, type FieldId } from './profile';
import type { RowCell, RowView } from './rows';
import { foldText, normaliseText, titleCaseIfShouting } from './text';

/**
 * Stage 3, Map: decides which column holds which field by matching the TEXT of the header (never a column letter), so the same
 * table is read when its columns sit elsewhere, are merged differently, or when the header wraps onto two lines. The header
 * labels come from the layout profile.
 */

export interface LeafColumn {
  col: number;
  /** Header texts over this column, top to bottom, with repeats removed ("Offering", "S1"). */
  texts: string[];
}

/** Every column the header covers, with the header texts above it. */
export function leafColumns(header: readonly RowView[]): LeafColumn[] {
  const cols = new Set<number>();
  for (const r of header) for (const c of r.cells) for (let k = c.col; k <= c.colEnd; k++) cols.add(k);
  return [...cols]
    .sort((a, b) => a - b)
    .map((col) => {
      const texts: string[] = [];
      for (const r of header) {
        const c = r.cells.find((x) => x.col <= col && col <= x.colEnd);
        if (c && texts[texts.length - 1] !== c.text) texts.push(c.text);
      }
      return { col, texts };
    });
}

export interface FieldMap {
  columns: MappedColumn[];
  /** Fields that appear under more than one separate header (the first is used). */
  duplicates: FieldId[];
}

/** The field a leaf column holds: the deepest header text that matches a label, then the texts joined. */
function fieldOfLeaf(leaf: LeafColumn, profile: CompiledProfile): FieldId | undefined {
  const tries = [...[...leaf.texts].reverse(), leaf.texts.join(' ')];
  for (const t of tries) {
    // the whole label first; then each part of a combined label ("Pre-requisite/Remark" is a prerequisite column)
    for (const key of [labelKey(t), ...t.split('/').map(labelKey)]) {
      const f = FIELD_IDS.find((id) => profile.headerLabels[id].has(key));
      if (f) return f;
    }
  }
  return undefined;
}

export function mapFields(header: readonly RowView[], profile: CompiledProfile): FieldMap {
  const columns: MappedColumn[] = [];
  const duplicates: FieldId[] = [];
  for (const leaf of leafColumns(header)) {
    const field = fieldOfLeaf(leaf, profile);
    if (!field) continue;
    const last = columns[columns.length - 1];
    if (last && last.field === field && last.colEnd === leaf.col - 1) last.colEnd = leaf.col;
    else {
      if (columns.some((c) => c.field === field)) duplicates.push(field);
      else columns.push({ field, label: leaf.texts[leaf.texts.length - 1] as string, colStart: leaf.col, colEnd: leaf.col });
    }
  }
  return { columns, duplicates };
}

/** The mapped column a cell sits in: the one it starts in, or failing that the one it overlaps most. */
export function columnOf<T extends { colStart: number; colEnd: number }>(cell: Pick<RowCell, 'col' | 'colEnd'>, columns: readonly T[]): T | undefined {
  const inside = columns.find((c) => c.colStart <= cell.col && cell.col <= c.colEnd);
  if (inside) return inside;
  let best: T | undefined;
  let bestOverlap = 0;
  for (const c of columns) {
    const overlap = Math.min(cell.colEnd, c.colEnd) - Math.max(cell.col, c.colStart) + 1;
    if (overlap > bestOverlap) {
      best = c;
      bestOverlap = overlap;
    }
  }
  return best;
}

export interface ReadRow {
  /** Text per field (several cells in one field are joined with a space). */
  text: Partial<Record<FieldId, string>>;
  cells: Partial<Record<FieldId, RowCell>>;
  /** Cells that belong to no mapped column. */
  unmapped: RowCell[];
}

export function readRow(row: RowView, columns: readonly MappedColumn[]): ReadRow {
  const out: ReadRow = { text: {}, cells: {}, unmapped: [] };
  for (const c of row.cells) {
    const col = columnOf(c, columns);
    if (!col) {
      out.unmapped.push(c);
      continue;
    }
    const f = col.field;
    out.text[f] = out.text[f] === undefined ? c.text : `${out.text[f]} ${c.text}`;
    out.cells[f] ??= c;
  }
  return out;
}

// ---- the AU summary table: columns are buckets ------------------------------------------------------------------------

export interface SummaryColumn {
  /** A bucket id, or "year" or "total". */
  key: string;
  colStart: number;
  colEnd: number;
}

export interface SummaryMap {
  buckets: BucketDraft[];
  columns: SummaryColumn[];
  /** Header columns that matched no bucket rule: their texts. */
  unknown: string[];
}

export function mapSummary(header: readonly RowView[], pre: readonly RowView[], profile: CompiledProfile): SummaryMap {
  const buckets: BucketDraft[] = [];
  const columns: SummaryColumn[] = [];
  const unknown: string[] = [];
  const rule = (text: string) => profile.buckets.find((b) => b.re.test(foldText(text)));
  const groupLabel = (id: string): string => {
    const r = profile.buckets.find((b) => b.rule.id === id);
    const fromDoc = pre.flatMap((p) => p.cells).find((c) => r?.re.test(foldText(c.text)));
    return fromDoc ? normaliseText(fromDoc.text) : (r?.rule.label ?? titleCaseIfShouting(id));
  };
  for (const leaf of leafColumns(header)) {
    const last = leaf.texts[leaf.texts.length - 1] as string;
    const joined = leaf.texts.join(' ');
    if (matchesAny(joined, profile.summary.yearHeader) || matchesAny(last, profile.summary.yearHeader)) {
      columns.push({ key: 'year', colStart: leaf.col, colEnd: leaf.col });
      continue;
    }
    if (matchesAny(joined, profile.summary.totalColumn) || matchesAny(last, profile.summary.totalColumn)) {
      columns.push({ key: 'total', colStart: leaf.col, colEnd: leaf.col });
      continue;
    }
    // Header lines over a column are either a wrapped label ("Common -" / "Core": read joined) or a group over a sub-heading
    // ("ICC" over "Common - Core": read the sub-heading). Joined is tried first.
    const chosen = rule(joined) ?? rule(last);
    if (!chosen) {
      unknown.push(joined);
      continue;
    }
    const firstRule = leaf.texts.length > 1 ? rule(leaf.texts[0] as string) : undefined;
    const hasGroup = firstRule !== undefined && firstRule.rule.id !== chosen.rule.id;
    const parentId = chosen.rule.parent ?? (hasGroup ? (firstRule as NonNullable<typeof firstRule>).rule.id : null);
    // a group heading that is no bucket itself ("Major Requirements" over "Core") is not part of the name
    let own = hasGroup ? leaf.texts.slice(1) : leaf.texts;
    while (own.length > 1 && rule(own.slice(1).join(' '))?.rule.id === chosen.rule.id) own = own.slice(1);
    const label = normaliseText(own.join(' '));
    if (parentId && parentId !== chosen.rule.id && !buckets.some((b) => b.id === parentId)) {
      buckets.push({ id: parentId, label: groupLabel(parentId), parentId: null, columnLabel: groupLabel(parentId), required: null });
    }
    if (!buckets.some((b) => b.id === chosen.rule.id)) {
      buckets.push({ id: chosen.rule.id, label, parentId: parentId && parentId !== chosen.rule.id ? parentId : null, columnLabel: normaliseText(joined), required: null });
    }
    columns.push({ key: chosen.rule.id, colStart: leaf.col, colEnd: leaf.col });
  }
  return { buckets, columns, unknown };
}
