import type { AuValue, CheckResult, ImportDraft, Locator } from './draft';
import type { FieldId } from './profile';

/**
 * Was everything read? The totals checks only compare what was found, so a table that was not read makes them disappear, not
 * fail. This looks for the parts a curriculum with a schedule must have, and names each one that is missing. A document with no
 * schedule (an MPE list) has no such parts, so nothing is expected of it.
 */

const NEEDED: { field: FieldId; label: string }[] = [
  { field: 'code', label: 'course code' },
  { field: 'title', label: 'course title' },
  { field: 'type', label: 'type' },
  { field: 'au', label: 'AU' },
];

const isFigure = (v: AuValue | null | undefined): boolean => v?.kind === 'number' || v?.kind === 'alternatives';
const list = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export function coverageChecks(d: ImportDraft): CheckResult[] {
  if (d.semesters.length === 0) return [];
  const out: CheckResult[] = [];
  const expect = (ok: boolean, found: string, missing: string, at?: Locator) => out.push({ kind: 'coverage', ok, message: ok ? found : missing, ...(at ? { at } : {}) });

  // ---- the schedule: every semester up to the last year, each with its columns, rows and total ---------------------------
  const sum = d.summary;
  const lastYear = Math.max(...d.semesters.map((s) => s.year), ...(sum?.rows ?? []).map((r) => r.year ?? 0));
  const absent: string[] = [];
  for (let y = 1; y <= lastYear; y++) for (const n of [1, 2]) if (!d.semesters.some((s) => s.year === y && s.semester === n)) absent.push(`Year ${y} Semester ${n}`);
  expect(absent.length === 0, `Every semester of Years 1 to ${lastYear} was found.`, `No table was found for ${list(absent)}.`);

  // the same gap in several semesters is one problem, said once
  const byGap = new Map<string, { names: string[]; at: Locator }>();
  for (const s of d.semesters) {
    const name = `YEAR ${s.year} SEMESTER ${s.semester}`;
    const gaps: string[] = [];
    const columns = NEEDED.filter((n) => !s.columns.some((c) => c.field === n.field)).map((n) => n.label);
    if (columns.length > 0) gaps.push(`the ${list(columns)} column${columns.length > 1 ? 's' : ''}`);
    if (s.rows.length === 0) gaps.push('any modules');
    if (!isFigure(s.total?.value)) gaps.push('its total');
    if (gaps.length === 0) expect(true, `${name}: its columns, modules and total were read.`, '', s.heading);
    else {
      const seen = byGap.get(list(gaps)) ?? { names: [], at: s.heading };
      seen.names.push(name);
      byGap.set(list(gaps), seen);
    }
  }
  for (const [gap, g] of byGap) expect(false, '', `${g.names.length > 1 && g.names.length === d.semesters.length ? `All ${g.names.length} semesters` : list(g.names)}: could not read ${gap}.`, g.at);

  const rows = d.semesters.flatMap((s) => s.rows).filter((r) => !r.conditional);
  const name = (r: (typeof rows)[number]) => r.code || r.codeRaw || r.title;
  const some = (rs: typeof rows) => {
    const named = rs.map(name).filter((n) => n !== '');
    return named.length === 0 ? '' : `: ${named.slice(0, 3).join(', ')}${named.length > 3 ? ` and ${named.length - 3} more` : ''}`;
  };
  const rowGap = (bad: typeof rows, found: string, missing: string) => expect(bad.length === 0, found, `${bad.length} schedule row${bad.length === 1 ? ' has' : 's have'} ${missing}${some(bad)}.`, bad[0]?.at);
  rowGap(rows.filter((r) => r.code === '' && !r.slot), 'Every schedule row has a code or is a place to fill in.', 'no course code');
  rowGap(rows.filter((r) => r.au.kind === 'blank' || r.au.kind === 'text'), 'Every schedule row has an AU figure.', 'no AU figure');
  rowGap(rows.filter((r) => r.bucketId === null), 'Every schedule row has a known type.', 'no known type, so their AU are not checked against any bucket');

  // ---- the summary: there, with a figure in every cell, and a column for every bucket the schedule uses ------------------
  if (!sum) {
    expect(false, '', 'The AU summary table was not found, so the schedule cannot be checked against it.');
    return out;
  }
  const leaves = sum.buckets.filter((b) => !sum.buckets.some((k) => k.parentId === b.id));
  const used = [...new Set(rows.flatMap((r) => (r.bucketId ? [r.bucketId] : [])))];
  const lost = used.filter((id) => !sum.buckets.some((b) => b.id === id));
  const labels = lost.map((id) => rows.find((r) => r.bucketId === id)?.typeRaw || id);
  expect(lost.length === 0 && leaves.length > 0, 'The summary has a column for every type in the schedule.', leaves.length === 0 ? 'No bucket column of the AU summary was read.' : `The AU summary has no column that was read for the type${lost.length > 1 ? 's' : ''} ${list(labels)}.`, sum.at);

  const years = [...new Set(d.semesters.map((s) => s.year))].filter((y) => !sum.rows.some((r) => r.year === y)).sort();
  const missingRows = [...years.map((y) => `Year ${y}`), ...(sum.totalRow ? [] : ['Total'])];
  expect(missingRows.length === 0, 'The summary has a row for every year, and its Total.', `The AU summary has no row that was read for ${list(missingRows)}.`, sum.at);

  const unread = [...sum.rows, ...(sum.totalRow ? [sum.totalRow] : [])].filter((r) => [...leaves.map((b) => b.id), 'total'].some((k) => !isFigure(r.values[k])));
  expect(unread.length === 0, 'Every cell of the summary has a figure.', `The AU summary has cells with no readable figure in: ${list(unread.map((r) => (r.year === null ? r.label : `Year ${r.year}`)))}.`, unread[0]?.at);
  return out;
}
