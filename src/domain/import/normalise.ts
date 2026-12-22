import { parsePrereq } from '../prereq/parse';
import type { ParsedPrereq } from '../prereq/tree';
import type {
  AuValue,
  ListDraft,
  ListEntry,
  Locator,
  MpeStructureDraft,
  NotesDraft,
  OfferFlag,
  OfferingDraft,
  ReviewFlag,
  ScheduleRow,
  SemesterDraft,
  SlotDraft,
  SummaryDraft,
  SummaryRow,
  TotalAt,
} from './draft';
import type { Block } from './classify';
import { mapFields, mapSummary, readRow, columnOf, type ReadRow } from './map';
import { matchesAny, type CompiledProfile, type FieldId, type TypeRule } from './profile';
import { NUMERIC_LIKE, isWrappedLine, locate, type RowCell, type RowView } from './rows';
import { foldText, normaliseText, slugify } from './text';

/**
 * Stage 4, Normalise: turns the cells of each block into typed values. Text is tidied (unicode dashes, spaces), type names go
 * through the profile's table to a bucket, placeholder rows become SLOTS, "x / y" is kept as alternatives, "-" is flagged,
 * prerequisite text is parsed into a tree (unreadable text stays raw and flagged), and offering markers are read. The raw
 * text is never thrown away.
 */

export interface NormaliseContext {
  file: string;
  profile: CompiledProfile;
  flags: ReviewFlag[];
  counters: { bde: number; mpe: number; csl: number };
  unknownTypes: Map<string, { flag: ReviewFlag; rows: number }>;
}

const at = (ctx: NormaliseContext, row: RowView, cell: RowCell | undefined): Locator | undefined => (cell ? locate(ctx.file, row, cell) : undefined);
const flag = (ctx: NormaliseContext, code: string, severity: ReviewFlag['severity'], message: string, where?: Locator) =>
  ctx.flags.push({ code, severity, message, ...(where ? { at: where } : {}) });

/** A number as a document writes it. */
export function parseAu(text: string): AuValue {
  const t = normaliseText(text);
  if (t === '') return { kind: 'blank' };
  if (/^\d+(\.\d+)?$/.test(t)) return { kind: 'number', amount: Number(t) };
  const alt = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(t);
  if (alt) return { kind: 'alternatives', amounts: [Number(alt[1]), Number(alt[2])], raw: t };
  if (t === '-') return { kind: 'dash', raw: t };
  return { kind: 'text', raw: t };
}

export function typeRuleOf(typeRaw: string, profile: CompiledProfile): { rule: TypeRule; match: RegExpExecArray } | null {
  const t = foldText(typeRaw);
  for (const { rule, re } of profile.types) {
    const m = re.exec(t);
    if (m) return { rule, match: m };
  }
  return null;
}

const slotIdOf = (rule: TypeRule, m: RegExpExecArray): string | null => (rule.slotId ? rule.slotId.replace('$1', m[1] ?? '') : null);

/** The prerequisite cell: a remark, "Nil", or a prerequisite to parse. A "(Only for CSC)" note is lifted out of the text. */
function readPrereq(ctx: NormaliseContext, rawText: string, where: Locator | undefined): { raw: string; prereq: ParsedPrereq; remark: string | null; restrictedTo: string[]; conditional: boolean } {
  const raw = normaliseText(rawText);
  const none = (remark: string | null) => ({ raw, prereq: { kind: 'none', raw } as ParsedPrereq, remark, restrictedTo: [] as string[], conditional: false });
  if (raw === '' || /^nil$/i.test(raw)) return none(null);
  if (matchesAny(raw, ctx.profile.remarks)) return { ...none(raw), conditional: matchesAny(raw, ctx.profile.conditionalRemarks) !== null };
  const note = ctx.profile.restrictionNote.exec(raw);
  const restrictedTo = note ? (note[1] as string).split(/[,&/]/).map((s) => s.trim().toUpperCase()).filter(Boolean) : [];
  const text = note ? normaliseText(raw.replace(note[0], '')) : raw;
  if (text === '') return { ...none(null), restrictedTo };
  const prereq = parsePrereq(text);
  if (prereq.kind === 'unparseable') flag(ctx, 'prereq-unparseable', 'warn', `The prerequisite "${raw}" could not be understood (${prereq.reason}). It is kept as written; check it by hand.`, where);
  return { raw, prereq: { ...prereq, raw }, remark: null, restrictedTo, conditional: false };
}

const placeholderPatterns = (code: string): string[] => code.split('/').map((s) => s.trim()).filter(Boolean);

/** Puts the wrapped lines of a PDF cell back into the row they continue. */
function joinWrapped(rows: readonly RowView[]): RowView[] {
  const out: RowView[] = [];
  for (const row of rows) {
    const prev = out[out.length - 1];
    const last = prev?.cells[prev.cells.length - 1];
    const more = row.cells[0];
    if (prev && last && more && isWrappedLine(row)) out[out.length - 1] = { ...prev, cells: [...prev.cells.slice(0, -1), { ...last, text: `${last.text} ${more.text}`, raw: `${last.raw} ${more.raw}` }] };
    else out.push(row);
  }
  return out;
}

/** An unknown type is one problem however many rows have it: one flag per label, saying how many. */
function flagUnknownType(ctx: NormaliseContext, typeRaw: string, where: Locator): void {
  const seen = ctx.unknownTypes.get(typeRaw);
  const say = (n: number) => `The type "${typeRaw}" is not in the profile's type table, so its bucket is unknown${n > 1 ? ` (${n} rows)` : ''}. Choose its bucket in review.`;
  if (seen) seen.flag.message = say(++seen.rows);
  else {
    const f: ReviewFlag = { code: 'unknown-type', severity: 'error', message: say(1), at: where };
    ctx.unknownTypes.set(typeRaw, { flag: f, rows: 1 });
    ctx.flags.push(f);
  }
}

function scheduleRow(ctx: NormaliseContext, row: RowView, columns: Parameters<typeof readRow>[1]): ScheduleRow | null {
  const r: ReadRow = readRow(row, columns);
  for (const c of r.unmapped) flag(ctx, 'unmapped-cell', 'warn', `"${c.text.slice(0, 40)}" is in a column the table header does not cover, so it was not read.`, at(ctx, row, c));
  const codeRaw = normaliseText(r.text.code ?? '');
  const title = normaliseText(r.text.title ?? '');
  const typeRaw = normaliseText(r.text.type ?? '');
  if (codeRaw === '' && title === '' && typeRaw === '' && (r.text.au ?? '') === '') return null;

  const first = row.cells[0] as RowCell;
  const where = at(ctx, row, r.cells.code ?? r.cells.title ?? first) as Locator;
  const fields: ScheduleRow['fields'] = {};
  for (const f of ['code', 'title', 'type', 'au', 'prereq'] as FieldId[]) {
    const l = at(ctx, row, r.cells[f]);
    if (l) fields[f] = l;
  }
  const isPlaceholder = matchesAny(codeRaw, ctx.profile.placeholderCode) !== null;
  const typed = typeRaw === '' ? null : typeRuleOf(typeRaw, ctx.profile);
  const p = readPrereq(ctx, r.text.prereq ?? '', fields.prereq ?? where);
  // a conditional module ("For student failed QET") has "-" for its type: no bucket, and nothing to flag about the type
  const conditionalDash = p.conditional && typeRaw === '-';
  if (typeRaw !== '' && !typed && !conditionalDash) flagUnknownType(ctx, typeRaw, fields.type ?? where);
  if (typeRaw === '') flag(ctx, 'missing-type', 'warn', 'This row has no type, so its bucket is unknown.', where);

  const au = parseAu(r.text.au ?? '');
  const partMatch = ctx.profile.partInTitle.exec(title);
  let part: number | null = partMatch ? Number(partMatch[1]) : null;

  // slots: a placeholder code, or a row of a slot-kind type with no code at all
  let slot: SlotDraft | null = null;
  const kind = typed?.rule.slotKind ?? (typed?.rule.type === 'MPE' ? 'mpe' : null);
  if (isPlaceholder || (codeRaw === '' && typed?.rule.slotKind)) {
    if (!kind) flag(ctx, 'placeholder-unknown-kind', 'warn', `"${codeRaw}" looks like a place to fill in, but its type does not say what kind (MPE, BDE or CSL).`, where);
    else {
      if (kind === 'csl' && part === null) {
        part = matchesAny(p.remark ?? '', ctx.profile.continuation.first) ? 1 : matchesAny(p.remark ?? '', ctx.profile.continuation.later) ? 2 : null;
        if (part === null) {
          part = ++ctx.counters.csl;
          flag(ctx, 'csl-part-guessed', 'warn', `The CSL part number is not written; it was taken from the order of CSL rows (part ${part}). Check it.`, where);
        }
      }
      const id = (typed && slotIdOf(typed.rule, typed.match)) ?? (kind === 'bde' ? `BDE-${++ctx.counters.bde}` : kind === 'csl' ? `CSL-${part}` : `MPE-${++ctx.counters.mpe}`);
      slot = { id, kind, codePatterns: isPlaceholder ? placeholderPatterns(codeRaw) : [], ...(part !== null ? { part } : {}) };
    }
  } else if (codeRaw === '') {
    flag(ctx, 'missing-code', 'warn', 'This row has no course code and is not a slot, so it cannot be told apart from other modules.', where);
  }

  if (au.kind === 'dash') {
    const why = p.conditional
      ? 'It looks like a conditional module (for some students only): not counted in totals.'
      : slot?.kind === 'csl' && (slot.part ?? 1) > 1
        ? 'For a later CSL part this usually means 0 AU, with the AU counted in another part.'
        : 'It can mean a conditional module or 0 AU.';
    flag(ctx, 'au-dash', 'warn', `The AU is "-". ${why} Confirm in review.`, fields.au ?? where);
  } else if (au.kind === 'text') flag(ctx, 'au-text', 'warn', `The AU "${au.raw}" is not a number.`, fields.au ?? where);
  else if (au.kind === 'blank' && !p.conditional) flag(ctx, 'au-missing', 'warn', 'This row has no AU.', where);
  else if (au.kind === 'alternatives') flag(ctx, 'au-alternatives', 'info', `The AU "${au.raw}" gives two alternatives and is kept as such.`, fields.au ?? where);

  return {
    at: where,
    code: slot ? '' : codeRaw.toUpperCase(),
    codeRaw,
    title,
    typeRaw,
    type: typed?.rule.type ?? null,
    bucketId: typed?.rule.bucket ?? null,
    compulsory: typed?.rule.compulsory === true,
    au,
    prereqRaw: p.raw,
    prereq: p.prereq,
    remark: p.remark,
    conditional: p.conditional,
    part,
    slot,
    fields,
  };
}

function totalAt(ctx: NormaliseContext, row: RowView | null, value: RowCell | null): TotalAt | null {
  if (!row || !value) return null;
  return { value: parseAu(value.text), at: locate(ctx.file, row, value) };
}

const lastAmount = (row: RowView): RowCell | null => [...row.cells].reverse().find((c) => NUMERIC_LIKE.test(c.text) && c !== row.cells[0]) ?? (row.cells.length === 1 && NUMERIC_LIKE.test((row.cells[0] as RowCell).text) ? (row.cells[0] as RowCell) : null);

export function normaliseSemester(ctx: NormaliseContext, b: Extract<Block, { kind: 'semester' }>): SemesterDraft {
  const heading = locate(ctx.file, b.heading, b.heading.cells[0] as RowCell);
  const fm = mapFields(b.header, ctx.profile);
  const where = `YEAR ${b.year} SEMESTER ${b.semester}`;
  for (const f of ['code', 'title', 'type', 'au'] as FieldId[]) {
    if (!fm.columns.some((c) => c.field === f) && b.header.length > 0) flag(ctx, 'missing-column', 'error', `${where}: no "${f}" column was found in the header, so those values cannot be read.`, heading);
  }
  for (const d of fm.duplicates) flag(ctx, 'duplicate-header', 'warn', `${where}: more than one column is headed "${d}"; the first was used.`, heading);
  const rows = joinWrapped(b.rows).flatMap((r) => {
    const x = scheduleRow(ctx, r, fm.columns);
    return x ? [x] : [];
  });
  return { year: b.year, semester: b.semester, heading, rows, total: totalAt(ctx, b.totalRow, b.totalRow ? lastAmount(b.totalRow) : null), columns: fm.columns };
}

export function normaliseSummary(ctx: NormaliseContext, b: Extract<Block, { kind: 'summary' }>): SummaryDraft {
  const title = locate(ctx.file, b.title, b.title.cells[0] as RowCell);
  const sm = mapSummary(b.header, b.pre, ctx.profile);
  for (const u of sm.unknown) flag(ctx, 'unknown-bucket-column', 'warn', `The summary column "${u}" matches no bucket in the profile and was left out.`, title);
  const rows: SummaryRow[] = b.rows.map((row) => {
    const label = (row.cells[0] as RowCell).text;
    const ym = matchesAny(label, ctx.profile.summary.yearRow);
    const values: Record<string, AuValue> = {};
    for (const c of row.cells.slice(1)) {
      const col = columnOf(c, sm.columns);
      if (col && col.key !== 'year') values[col.key] = parseAu(c.text);
    }
    return { label, year: ym ? Number(ym[1]) : null, at: locate(ctx.file, row, row.cells[0] as RowCell), values };
  });
  const merged = rows.find((r) => Object.values(r.values).some((v) => v.kind === 'text' && /^\d+(\.\d+)?( \d+(\.\d+)?)+$/.test(v.raw)));
  if (merged) flag(ctx, 'columns-merged', 'error', 'Some columns of the AU summary table were read as one, so its figures cannot be used. This is a problem in how the file was read, not in the file.', merged.at);
  const totalRow = rows.find((r) => r.year === null) ?? null;
  for (const bk of sm.buckets) bk.required = totalRow?.values[bk.id] ?? null;
  for (const bk of sm.buckets) {
    if (bk.required === null) {
      const kids = sm.buckets.filter((k) => k.parentId === bk.id).map((k) => k.required);
      if (kids.length > 0 && kids.every((k) => k?.kind === 'number')) bk.required = { kind: 'number', amount: kids.reduce((a, k) => a + (k as { amount: number }).amount, 0) };
    }
  }
  return { at: title, buckets: sm.buckets, rows: rows.filter((r) => r.year !== null), totalRow };
}

export function normaliseMpeStructure(ctx: NormaliseContext, b: Extract<Block, { kind: 'mpe-structure' }>): MpeStructureDraft {
  const title = locate(ctx.file, b.title, b.title.cells[0] as RowCell);
  const fm = mapFields(b.header, ctx.profile);
  const rows = b.rows.flatMap((row) => {
    const r = readRow(row, fm.columns);
    if ((r.text.code ?? '') === '' && (r.text.type ?? '') === '') return [];
    const typeRaw = normaliseText(r.text.type ?? '');
    const typed = typeRuleOf(typeRaw, ctx.profile);
    return [
      {
        at: locate(ctx.file, row, (r.cells.code ?? r.cells.type ?? row.cells[0]) as RowCell),
        slotId: (typed && slotIdOf(typed.rule, typed.match)) ?? typeRaw,
        codePatterns: placeholderPatterns(r.text.code ?? ''),
        au: parseAu(r.text.au ?? ''),
        remarks: normaliseText(r.text.prereq ?? ''),
      },
    ];
  });
  return { at: title, rows, total: totalAt(ctx, b.totalRow, b.totalRow ? lastAmount(b.totalRow) : null) };
}

const classifyMarker = (text: string, p: CompiledProfile): 'empty' | 'yes' | 'not-offered' | 'tbc' | 'other' => {
  const t = normaliseText(text);
  if (t === '') return 'empty';
  if (p.offering.yes.has(t)) return 'yes';
  if (matchesAny(t, p.offering.notOffered)) return 'not-offered';
  if (matchesAny(t, p.offering.tbc)) return 'tbc';
  return 'other';
};

export function offeringOf(ctx: NormaliseContext, s1: string, s2: string, where: Locator | undefined): OfferingDraft {
  const a = classifyMarker(s1, ctx.profile);
  const b = classifyMarker(s2, ctx.profile);
  const raw = { s1: normaliseText(s1), s2: normaliseText(s2) };
  if (a === 'not-offered' || b === 'not-offered') return { s1: 'no', s2: 'no', raw, notOffered: true };
  if (a === 'other' || b === 'other') {
    flag(ctx, 'offering-marker', 'warn', `The offering "${a === 'other' ? raw.s1 : raw.s2}" is not a marker the profile knows (a tick, "Not offered" or "TBC"). Its offering is unknown.`, where);
    return { s1: 'unknown', s2: 'unknown', raw, notOffered: false };
  }
  if (a === 'empty' && b === 'empty') {
    flag(ctx, 'offering-blank', 'info', 'No semester is marked for this module, so its offering is unknown.', where);
    return { s1: 'unknown', s2: 'unknown', raw, notOffered: false };
  }
  const of = (x: typeof a, other: typeof a): OfferFlag => (x === 'yes' ? 'yes' : x === 'tbc' ? 'tbc' : other === 'tbc' ? 'tbc' : 'no');
  if ((a === 'tbc') !== (b === 'tbc') && (a === 'empty' || b === 'empty')) {
    flag(ctx, 'offering-tbc', 'info', '"TBC" is in one semester column only: both semesters are kept as TBC, since the document does not say the other is not offered.', where);
  }
  return { s1: of(a, b), s2: of(b, a), raw, notOffered: false };
}

export function normaliseList(ctx: NormaliseContext, b: Extract<Block, { kind: 'list' }>): ListDraft {
  const heading = locate(ctx.file, b.heading, b.heading.cells[0] as RowCell);
  const fm = mapFields(b.header, ctx.profile);
  for (const f of ['code', 'au'] as FieldId[]) {
    if (!fm.columns.some((c) => c.field === f)) flag(ctx, 'missing-column', 'error', `The list "${b.name}": no "${f}" column was found in the header.`, heading);
  }
  const entries: ListEntry[] = joinWrapped(b.rows).flatMap((row) => {
    const r = readRow(row, fm.columns);
    const code = normaliseText(r.text.code ?? '').toUpperCase();
    const title = normaliseText(r.text.title ?? '');
    if (code === '' && title === '') return [];
    const where = locate(ctx.file, row, (r.cells.code ?? r.cells.title ?? row.cells[0]) as RowCell);
    const p = readPrereq(ctx, r.text.prereq ?? '', at(ctx, row, r.cells.prereq) ?? where);
    const au = parseAu(r.text.au ?? '');
    if (au.kind !== 'number') flag(ctx, 'au-text', 'warn', `${code || title}: the AU "${normaliseText(r.text.au ?? '') || '(blank)'}" is not a number.`, at(ctx, row, r.cells.au) ?? where);
    if (code === '') flag(ctx, 'missing-code', 'warn', `"${title}" has no course code.`, where);
    if (p.restrictedTo.length > 0) flag(ctx, 'restricted-note', 'info', `${code}: the prerequisite note says "Only for ${p.restrictedTo.join(', ')}". Decide in review whether it applies to this programme.`, at(ctx, row, r.cells.prereq) ?? where);
    return [{ at: where, code, title, au, offering: offeringOf(ctx, r.text.s1 ?? '', r.text.s2 ?? '', where), prereqRaw: p.raw, prereq: p.prereq, remark: p.remark, restrictedTo: p.restrictedTo }];
  });
  const name = titleCaseKeepingAbbreviations(b.name);
  return { name, id: slugify(name), heading, entries, columns: fm.columns };
}

/**
 * "HIGH-PERFORMANCE COMPUTING (HPC)" to "High-Performance Computing (HPC)": each all-capitals word is tidied to a capital and
 * lower case, a bracketed abbreviation is kept, and a word that already mixes cases ("MPEs") is left as written.
 */
export function titleCaseKeepingAbbreviations(s: string): string {
  const t = normaliseText(s);
  const kept: string[] = [];
  const masked = t.replace(/\(([^)]*)\)/g, (m) => {
    kept.push(m);
    return `( ${kept.length - 1})`;
  });
  const tidy = masked.replace(/[A-Za-z]+/g, (w) => (w.length >= 2 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w));
  return tidy.replace(/\( (\d+)\)/g, (_, i: string) => kept[Number(i)] as string);
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'for', 'in', 'of', 'on', 'the', 'to', 'with']);

/** A programme title: as above, with small words in lower case, and a bracketed word of five letters or more ("(CIVIL)") tidied too. */
export function programmeName(s: string): string {
  const bracketed = titleCaseKeepingAbbreviations(s).replace(/\(([^)]*)\)/g, (_, inner: string) => `(${inner.replace(/[A-Z]{5,}/g, (w) => w[0] + w.slice(1).toLowerCase()).replace(/\b([A-Z])([A-Z]{3})\b(?= )/g, (_m, a: string, b: string) => a + b.toLowerCase())})`);
  return bracketed.replace(/(?<=\s)[A-Z][a-z]*(?=\s)/g, (w) => (SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w));
}

/**
 * A module in several semesters whose rows do not say "Part 1" and "Part 2" is still one module in parts. Without part numbers
 * the plan would take the second row for a repeat of the first and drop it.
 */
export function numberParts(ctx: NormaliseContext, semesters: readonly SemesterDraft[]): void {
  const byCode = new Map<string, { row: ScheduleRow; order: number }[]>();
  for (const s of semesters) for (const row of s.rows) if (row.code !== '' && !row.conditional) byCode.set(row.code, [...(byCode.get(row.code) ?? []), { row, order: s.year * 10 + s.semester }]);
  for (const [code, found] of byCode) {
    if (new Set(found.map((f) => f.order)).size !== found.length || found.length < 2 || found.some((f) => f.row.part !== null)) continue;
    found.sort((a, b) => a.order - b.order).forEach((f, i) => (f.row.part = i + 1));
    flag(ctx, 'parts-inferred', 'warn', `${code} is in ${found.length} semesters with no part numbers. It is read as one module in ${found.length} parts.`, found[0]?.row.at);
  }
}

export function normaliseNotes(ctx: NormaliseContext, b: Extract<Block, { kind: 'notes' }>): NotesDraft {
  const at0 = b.headingRow ? locate(ctx.file, b.headingRow, b.headingRow.cells[0] as RowCell) : locate(ctx.file, b.lines[0] as RowView, (b.lines[0] as RowView).cells[0] as RowCell);
  return {
    heading: b.heading,
    at: at0,
    lines: b.lines.map((l) => ({ text: l.cells.map((c) => c.text).join(' '), at: locate(ctx.file, l, l.cells[0] as RowCell) })),
  };
}
