import type { AuValue, CheckResult, ImportDraft, Locator, ScheduleRow, SemesterDraft } from './draft';

/**
 * Stage 5, Validate: checks the document against its own totals. Each semester's modules must add up to its TOTAL row; a
 * year's semesters to its year total; the year totals to the grand total; the summary table's columns to its TOTAL row and
 * each row to its Total AU; and the schedule must agree with the summary, year by year and bucket by bucket. "35 / 36" is two
 * alternatives, never one number: sums run along each alternative, and a figure counted from the schedule must equal one of them.
 * Every failure says what was found, what was expected and where.
 */

const EPS = 1e-9;
const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** The amounts a value stands for: one for a number, several for alternatives, none for anything else. */
const amounts = (v: AuValue | null | undefined): number[] | null => (v?.kind === 'number' ? [v.amount] : v?.kind === 'alternatives' ? v.amounts : null);

/** Adds values along their alternatives. A plain number counts in every alternative. Null when the values cannot be added. */
function addAlong(values: readonly AuValue[]): number[] | null {
  const lists = values.map(amounts);
  if (lists.some((l) => l === null)) return null;
  const width = Math.max(1, ...lists.map((l) => (l as number[]).length));
  const sums = new Array<number>(width).fill(0);
  for (const l of lists as number[][]) {
    if (l.length !== 1 && l.length !== width) return null;
    for (let i = 0; i < width; i++) sums[i] = (sums[i] as number) + (l.length === 1 ? (l[0] as number) : (l[i] as number));
  }
  return sums;
}

const describe = (a: number[]) => a.map(num).join(' / ');
/** Same alternatives, in the same order (a single number against a single number is the common case). */
const sameAlong = (a: number[], b: number[]) => (a.length === b.length ? a.every((x, i) => Math.abs(x - (b[i] as number)) < EPS) : a.length === 1 ? b.every((x) => Math.abs(x - (a[0] as number)) < EPS) : b.length === 1 && a.every((x) => Math.abs(x - (b[0] as number)) < EPS));
/** A figure counted from the schedule equals one of the alternatives the summary allows. */
const among = (counted: number, allowed: number[]) => allowed.some((x) => Math.abs(x - counted) < EPS);

/** AU that count toward a semester's total: numbers only. A "-" row and a conditional row count as 0. */
const counted = (r: ScheduleRow): number => (r.conditional || r.au.kind !== 'number' ? 0 : r.au.amount);
const semesterSum = (s: SemesterDraft) => s.rows.reduce((a, r) => a + counted(r), 0);
/** What a semester contributes: its TOTAL row's figure when it has one, else the sum of its modules. */
const semesterAU = (s: SemesterDraft): AuValue => (s.total && amounts(s.total.value) ? s.total.value : { kind: 'number', amount: semesterSum(s) });

export function validateDraft(d: ImportDraft): CheckResult[] {
  const out: CheckResult[] = [];
  const add = (kind: CheckResult['kind'], ok: boolean, message: string, at?: Locator) => out.push({ kind, ok, message, ...(at ? { at } : {}) });
  const label = (s: SemesterDraft) => `YEAR ${s.year} SEMESTER ${s.semester}`;

  // ---- each semester: modules add up to the TOTAL row --------------------------------------------------------------------
  for (const s of d.semesters) {
    if (!s.total) continue;
    const want = amounts(s.total.value);
    if (!want) {
      add('semester-total', false, `${label(s)}: the TOTAL row has "${s.total.value.kind === 'text' || s.total.value.kind === 'dash' ? s.total.value.raw : 'no figure'}", which is not a number.`, s.total.at);
      continue;
    }
    const got = semesterSum(s);
    add('semester-total', among(got, want), among(got, want) ? `${label(s)}: modules add up to ${num(got)} AU, as the TOTAL row says.` : `${label(s)}: the modules add up to ${num(got)} AU but the TOTAL row says ${describe(want)}.`, s.total.at);
  }

  // ---- each year: semesters add up to the year total ---------------------------------------------------------------------
  const years = [...new Set(d.semesters.map((s) => s.year))].sort();
  for (const y of years) {
    const stated = d.yearTotals.find((t) => t.year === y);
    if (!stated) continue;
    const got = addAlong(d.semesters.filter((s) => s.year === y).map(semesterAU));
    const want = amounts(stated.value);
    if (!got || !want) {
      add('year-total', false, `Year ${y}: the year total "${stated.value.kind === 'text' || stated.value.kind === 'dash' ? stated.value.raw : 'is missing'}" cannot be checked.`, stated.at);
      continue;
    }
    const ok = want.length === 1 ? sameAlong(got, want) : among(got[0] as number, want);
    add('year-total', ok, ok ? `Year ${y}: the semesters add up to ${describe(got)} AU, as the year total says.` : `Year ${y}: the semesters add up to ${describe(got)} AU but the year total says ${describe(want)}.`, stated.at);
  }

  // ---- year totals add up to the grand total -----------------------------------------------------------------------------
  if (d.grandTotal) {
    const yearAU = (y: number): AuValue => d.yearTotals.find((t) => t.year === y)?.value ?? { kind: 'number', amount: d.semesters.filter((s) => s.year === y).reduce((a, s) => a + semesterSum(s), 0) };
    const got = addAlong(years.map(yearAU));
    const want = amounts(d.grandTotal.value);
    if (got && want) {
      const ok = sameAlong(got, want) || (want.length > 1 && among(got[0] as number, want));
      add('grand-total', ok, ok ? `The year totals add up to ${describe(got)} AU, as the grand total says.` : `The year totals add up to ${describe(got)} AU but the grand total says ${describe(want)}.`, d.grandTotal.at);
    } else add('grand-total', false, 'The grand total or a year total is not a number, so they cannot be added up.', d.grandTotal.at);
  }

  // ---- the summary table adds up -----------------------------------------------------------------------------------------
  const sum = d.summary;
  if (sum) {
    const leaves = sum.buckets.filter((b) => !sum.buckets.some((k) => k.parentId === b.id));
    const rows = [...sum.rows, ...(sum.totalRow ? [sum.totalRow] : [])];
    if (sum.totalRow) {
      for (const col of [...leaves.map((b) => b.id), 'total']) {
        const got = addAlong(sum.rows.map((r) => r.values[col] ?? { kind: 'blank' }));
        const want = amounts(sum.totalRow.values[col]);
        const name = col === 'total' ? 'Total AU' : (sum.buckets.find((b) => b.id === col)?.label ?? col);
        if (!got || !want) {
          add('summary-sums', false, `Summary, ${name}: the year figures or the TOTAL figure are not numbers, so the column cannot be added up.`, sum.totalRow.at);
          continue;
        }
        const ok = sameAlong(got, want);
        add('summary-sums', ok, ok ? `Summary, ${name}: the years add up to ${describe(got)}, as the TOTAL row says.` : `Summary, ${name}: the years add up to ${describe(got)} but the TOTAL row says ${describe(want)}.`, sum.totalRow.at);
      }
    }
    for (const r of rows) {
      const got = addAlong(leaves.map((b) => r.values[b.id] ?? ({ kind: 'blank' } as AuValue)));
      const want = amounts(r.values.total);
      if (!got || !want) continue;
      const ok = sameAlong(got, want);
      add('summary-sums', ok, ok ? `Summary, ${r.label}: the buckets add up to ${describe(got)}, as Total AU says.` : `Summary, ${r.label}: the buckets add up to ${describe(got)} but Total AU says ${describe(want)}.`, r.at);
    }

    // ---- the schedule agrees with the summary, year by year -------------------------------------------------------------
    for (const row of sum.rows) {
      const sems = d.semesters.filter((s) => s.year === row.year);
      if (sems.length === 0 || row.year === null) continue;
      const all = sems.flatMap((s) => s.rows);
      for (const b of leaves) {
        const want = amounts(row.values[b.id]);
        if (!want) continue;
        const got = all.filter((r) => r.bucketId === b.id).reduce((a, r) => a + counted(r), 0);
        const ok = among(got, want);
        add('summary-vs-schedule', ok, ok ? `Year ${row.year}, ${b.label}: the schedule has ${num(got)} AU, as the summary says.` : `Year ${row.year}, ${b.label}: the summary says ${describe(want)} AU but the schedule has ${num(got)} AU.`, row.values[b.id] ? row.at : row.at);
      }
      const wantTotal = amounts(row.values.total);
      if (wantTotal) {
        const got = all.reduce((a, r) => a + counted(r), 0);
        const ok = among(got, wantTotal);
        add('summary-vs-schedule', ok, ok ? `Year ${row.year}, Total AU: the schedule has ${num(got)} AU, as the summary says.` : `Year ${row.year}, Total AU: the summary says ${describe(wantTotal)} AU but the schedule has ${num(got)} AU.`, row.at);
      }
    }
  }

  // ---- the MPE structure table -------------------------------------------------------------------------------------------
  const mpe = d.mpeStructure;
  if (mpe) {
    if (mpe.total) {
      const got = addAlong(mpe.rows.map((r) => r.au));
      const want = amounts(mpe.total.value);
      if (got && want) {
        const ok = sameAlong(got, want);
        add('mpe-structure', ok, ok ? `MPE structure: the slots add up to ${describe(got)} AU, as its Total says.` : `MPE structure: the slots add up to ${describe(got)} AU but its Total says ${describe(want)}.`, mpe.total.at);
      }
    }
    const scheduled = new Map<string, ScheduleRow>();
    for (const s of d.semesters) for (const r of s.rows) if (r.slot?.kind === 'mpe') scheduled.set(r.slot.id, r);
    for (const r of mpe.rows) {
      const sr = scheduled.get(r.slotId);
      if (!sr) {
        add('mpe-structure', false, `MPE structure lists ${r.slotId}, but no row of the schedule is ${r.slotId}.`, r.at);
        continue;
      }
      const a = amounts(r.au);
      const b = amounts(sr.au);
      const same = a && b && sameAlong(a, b);
      const patternsMatch = [...(sr.slot?.codePatterns ?? [])].map((x) => x.toLowerCase()).sort().join('/') === [...r.codePatterns].map((x) => x.toLowerCase()).sort().join('/');
      add('mpe-structure', !!same && patternsMatch, same && patternsMatch ? `${r.slotId}: the schedule and the MPE structure agree.` : `${r.slotId}: the MPE structure says ${r.codePatterns.join('/') || '(no code)'}, ${a ? describe(a) : '?'} AU, but the schedule says ${sr.slot?.codePatterns.join('/') || '(no code)'}, ${b ? describe(b) : '?'} AU.`, r.at);
    }
    for (const [id, r] of scheduled) {
      if (!mpe.rows.some((x) => x.slotId === id)) add('mpe-structure', false, `The schedule has ${id}, but the MPE structure table does not list it.`, r.at);
    }
  }
  return out;
}
