import type { AuValue, ImportDraft, ListEntry, ScheduleRow } from '../../src/domain/import/draft';
import { formatNode } from '../../src/domain/prereq/tree';
import type { ParsedPrereq } from '../../src/domain/prereq/tree';

const au = (v: AuValue): string => (v.kind === 'number' ? String(v.amount) : v.kind === 'alternatives' ? v.raw : v.kind === 'blank' ? '' : v.raw);
const parsed = (p: ParsedPrereq): string => (p.kind === 'none' ? '(none)' : p.kind === 'tree' ? formatNode(p.root) : `UNPARSEABLE: ${p.reason}`);
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const table = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

const offering = (e: ListEntry) => `${e.offering.s1}/${e.offering.s2}${e.offering.notOffered ? ' (Not offered)' : ''}${e.offering.raw.s1 || e.offering.raw.s2 ? ` [${e.offering.raw.s1 || '-'}|${e.offering.raw.s2 || '-'}]` : ''}`;

/** Readable tables of everything a draft found, for checking against the source file by eye. */
export function draftTables(d: ImportDraft): string {
  const out: string[] = [];
  out.push(`# ${d.file}${d.sheet ? ` (sheet ${d.sheet})` : ''}`);
  out.push(`Programme ${d.meta.name ?? '?'} (${d.meta.code ?? '?'}), cohort ${d.meta.cohort ?? '?'} [${d.meta.cohortSource ?? '-'}] as written "${d.meta.cohortRaw ?? ''}", last updated ${d.meta.lastUpdated ?? 'none'}, restricted ${d.meta.restricted}`);

  if (d.summary) {
    out.push('\n## AU summary');
    out.push(table(['bucket', 'id', 'parent', 'required'], d.summary.buckets.map((b) => [b.label, b.id, b.parentId ?? '', b.required ? au(b.required) : ''])));
    const cols = d.summary.buckets.filter((b) => !d.summary?.buckets.some((k) => k.parentId === b.id));
    out.push(table(['row', ...cols.map((b) => b.id), 'total'], [...d.summary.rows, ...(d.summary.totalRow ? [d.summary.totalRow] : [])].map((r) => [r.label, ...cols.map((b) => au(r.values[b.id] ?? { kind: 'blank' })), au(r.values.total ?? { kind: 'blank' })])));
  }

  if (d.semesters.length > 0) {
    out.push('\n## Schedule: every row');
    const rows: string[][] = [];
    for (const s of d.semesters) {
      for (const r of s.rows) rows.push(scheduleCells(`Y${s.year}S${s.semester}`, r));
      rows.push([`Y${s.year}S${s.semester}`, '', `**TOTAL row: ${s.total ? au(s.total.value) : 'none'}**`, '', '', '', '', '', '', '', '']);
    }
    out.push(table(['term', 'code', 'title', 'AU', 'type (as written)', 'type', 'bucket', 'slot', 'prereq / remark (raw)', 'prereq (parsed)', 'where'], rows));
    out.push(`\nYear totals: ${d.yearTotals.map((t) => `Y${t.year}=${au(t.value)}`).join(', ')}; grand total ${d.grandTotal ? au(d.grandTotal.value) : 'none'}`);
  }

  if (d.mpeStructure) {
    out.push('\n## MPE structure');
    out.push(table(['slot', 'code pattern', 'AU', 'remarks', 'where'], d.mpeStructure.rows.map((r) => [r.slotId, r.codePatterns.join(' / '), au(r.au), r.remarks, r.at.where])));
    out.push(`Total ${d.mpeStructure.total ? au(d.mpeStructure.total.value) : 'none'}`);
  }

  for (const l of d.lists) {
    out.push(`\n## List: ${l.name} (${l.id}), ${l.entries.length} modules`);
    out.push(table(['code', 'title', 'AU', 'offering S1/S2 [raw]', 'prereq (raw)', 'prereq (parsed)', 'only for', 'where'], l.entries.map((e) => [e.code, e.title, au(e.au), offering(e), e.prereqRaw, e.remark ? `remark: ${e.remark}` : parsed(e.prereq), e.restrictedTo.join(','), e.at.where])));
  }

  if (d.notes.length > 0) {
    out.push('\n## Notes');
    for (const n of d.notes) out.push(`### ${n.heading} (${n.at.where})\n${n.lines.map((l) => `- ${l.text.slice(0, 140)}`).join('\n')}`);
  }

  out.push('\n## Checks');
  out.push(table(['', 'check', 'result', 'where'], d.checks.map((c) => [c.ok ? 'ok' : '**FAIL**', c.kind, c.message, c.at?.where ?? ''])));
  out.push('\n## Flags for review');
  out.push(d.flags.length === 0 ? 'none' : table(['severity', 'code', 'message', 'where'], d.flags.map((f) => [f.severity, f.code, f.message, f.at?.where ?? ''])));
  return out.join('\n');
}

function scheduleCells(term: string, r: ScheduleRow): string[] {
  return [
    term,
    r.slot ? `(${r.codeRaw || 'no code'})` : r.code,
    r.title,
    au(r.au),
    r.typeRaw,
    r.type ?? '?',
    r.bucketId ?? '?',
    r.slot ? `${r.slot.kind} ${r.slot.id}${r.slot.part !== undefined ? ` part ${r.slot.part}` : ''}${r.slot.codePatterns.length ? ` [${r.slot.codePatterns.join('/')}]` : ''}` : r.part !== null ? `part ${r.part}` : '',
    r.remark ? `remark: ${r.remark}` : r.prereqRaw,
    r.remark ? '' : parsed(r.prereq),
    r.at.where,
  ];
}
