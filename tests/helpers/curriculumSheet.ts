import type { CellSpec, SheetSpec } from './xlsxBuilder';

/**
 * A small made-up curriculum sheet in the same layout the real NTU sheets use (a "Last updated" line, a title and cohort, a two-
 * row AU summary with an ICC group over three sub-columns, YEAR N SEMESTER N tables with TOTAL rows, year and grand totals,
 * notes, an MPE structure table), but with invented codes. Tests change the options to move columns, vary header words, or break
 * a total on purpose.
 */

export interface SheetOptions {
  /** Columns to shift everything right by. */
  shift?: number;
  /** "Remarks" (default), "Remark" or "Pre-requisite". */
  prereqHeader?: string;
  /** "TOTAL" (default) or "Total". */
  totalWord?: string;
  /** Sheet name. */
  name?: string;
  /** Cohort text, with a Unicode hyphen by default. */
  cohort?: string;
  /** Leave the "Last updated" line out. */
  noLastUpdated?: boolean;
}

/** Addresses of cells tests tamper with. */
export interface Anchors {
  summaryY1Core: string;
  summaryTotal: string;
  summaryTotalRow: string;
  y1s1Total: string;
  y1s2Total: string;
  y2s1Total: string;
  y2s2Total: string;
  year1Total: string;
  year2Total: string;
  grandTotal: string;
  mpeTotal: string;
}

export interface BuiltSheet {
  sheet: SheetSpec;
  at: Anchors;
}

const letters = (i: number): string => {
  let n = i + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

export function curriculumSheet(o: SheetOptions = {}): BuiltSheet {
  const s = o.shift ?? 0;
  const col = (i: number) => letters(1 + s + i); // 0 = B when unshifted
  const cells: Record<string, CellSpec> = {};
  const merges: string[] = [];
  const at: Record<string, string> = {};
  let r = 1;
  const put = (c: number, v: CellSpec, row = r) => {
    cells[`${col(c)}${row}`] = v;
    return `${col(c)}${row}`;
  };
  const merge = (c0: number, c1: number, row = r, rowEnd = row) => merges.push(`${col(c0)}${row}:${col(c1)}${rowEnd}`);
  const total = o.totalWord ?? 'TOTAL';

  if (!o.noLastUpdated) {
    put(0, 'Last updated:');
    put(1, '05 Oct 2026');
  }
  r = 3;
  put(0, o.cohort ?? 'AY2030‐2031');
  merge(0, 7);
  r = 4;
  put(0, 'CURRICULUM FOR TEST ENGINEERING');
  merge(0, 7);
  r = 7;
  put(0, 'SUMMARY OF ACADEMIC UNIT REQUIREMENT');
  merge(0, 7);

  // ---- the summary: header over two rows, ICC over three sub-columns -----------------------------------------------------
  r = 8;
  put(0, 'Year of Study');
  merge(0, 0, 8, 9);
  put(1, 'Core');
  merge(1, 1, 8, 9);
  put(2, 'MPE');
  merge(2, 2, 8, 9);
  put(3, 'ICC');
  merge(3, 5, 8, 8);
  put(6, 'BDE');
  merge(6, 6, 8, 9);
  put(7, 'Total AU');
  merge(7, 7, 8, 9);
  r = 9;
  put(3, 'Common - Core');
  put(4, 'Professional Series');
  put(5, 'Care, Serve, Learn');
  const summary: [string, number[]][] = [
    ['Y1', [13, 0, 2, 3, 3, 3, 24]],
    ['Y2', [4, 6, 0, 0, 0, 3, 13]],
    [total, [17, 6, 2, 3, 3, 6, 37]],
  ];
  summary.forEach(([label, vals], k) => {
    r = 10 + k;
    put(0, label);
    vals.forEach((v, i) => {
      const a = put(i + 1, v);
      if (label === 'Y1' && i === 0) at.summaryY1Core = a;
      if (label === total && i === 6) at.summaryTotal = a;
    });
  });
  at.summaryTotalRow = `${col(0)}12`;

  // ---- the schedule ------------------------------------------------------------------------------------------------------
  r = 14;
  put(0, 'Recommended Course Schedule');
  merge(0, 7);

  type Row = [code: string, title: string, type: string, au: string | number, prereq: string];
  const header = (row: number) => {
    put(0, 'Course Code', row);
    put(1, 'Course Title', row);
    merge(1, 4, row);
    put(5, 'Type', row);
    put(6, 'AU', row);
    put(7, o.prereqHeader ?? 'Pre-requisite/Remarks', row);
  };
  const semester = (n: number, year: number, sem: number, rows: Row[], stated: number, key: string) => {
    r = n;
    put(0, `YEAR ${year} SEMESTER ${sem}`);
    merge(0, 7);
    r += 1;
    header(r);
    rows.forEach((x, i) => {
      const row = r + 1 + i;
      if (x[0]) put(0, x[0], row);
      put(1, x[1], row);
      merge(1, 4, row);
      put(5, x[2], row);
      put(6, x[3], row);
      put(7, x[4], row);
    });
    const tr = r + rows.length + 3; // two blank filler rows, then the total
    put(0, total, tr);
    at[`${key}Total`] = put(6, { formula: `SUM(${col(6)}${r + 1}:${col(6)}${tr - 1})`, value: stated }, tr);
    return tr;
  };
  let end = semester(15, 1, 1, [
    ['AA1001', 'Intro to Testing', 'Core', 4, 'Nil'],
    ['AA1002', 'Widgets and Gadgets', 'Core', 3, 'AA1001 (co-requisite)'],
    ['ZZ0001', 'Writing Well', 'C-Core', 2, 'Nil'],
    ['ZZ0002', 'Careers', 'P-Series ', 3, 'Nil'],
    ['HW9901', 'Bridging Course', '-', '-', 'For student failed the test'],
  ], 12, 'y1s1');
  end = semester(end + 2, 1, 2, [
    ['AA1003', 'Second Course', 'Core', 3, 'AA1001 & AA1002'],
    ['AA1004', 'Third Course', 'Core', 3, 'AA1001 OR AA1002'],
    ['', 'Broadening and Deepening Elective', 'BDE', 3, 'Refer to Class Schedule'],
    ['CLxxxx', 'CSL (service learning course) - Part 1', 'CSL', 3, '(Continue in Y2S1)'],
  ], 12, 'y1s2');
  put(1, 'Year 1 Total AU', end + 1);
  merge(1, 5, end + 1);
  at.year1Total = put(6, 24, end + 1);
  end = semester(end + 3, 2, 1, [
    ['AA2001', 'Fourth Course', 'Core', 4, 'Year 2 Standing & completed 2 semesters'],
    ['XX3xxx/XX4xxx', 'Major Elective (choose within XX3xxx/XX4xxx)', 'MPE-1', 3, 'Refer to MPE listing'],
    ['CLxxxx', 'CSL (service learning course) - Part 2', 'CSL', '-', '(Continue from Y1S2)'],
  ], 7, 'y2s1');
  end = semester(end + 2, 2, 2, [
    ['XX4xxx', 'Major Elective (choose within XX4xxx)', 'MPE-2', 3, 'Refer to MPE listing'],
    ['', 'Broadening and Deepening Elective', 'BDE', 3, 'Refer to Class Schedule'],
  ], 6, 'y2s2');
  put(1, 'Year 2 Total AU', end + 1);
  merge(1, 5, end + 1);
  at.year2Total = put(6, 13, end + 1);
  put(0, 'Grand Total (Year 1 to 4)', end + 2);
  merge(0, 5, end + 2);
  at.grandTotal = put(6, 37, end + 2);

  // ---- notes and the MPE structure ---------------------------------------------------------------------------------------
  r = end + 4;
  put(0, 'Important Note:');
  put(0, '1. Students must complete 2 Major Electives, of which 1 at the XX4xxx level.', r + 1);
  merge(0, 7, r + 1);
  r += 3;
  put(0, 'MPE Structure for Test Engineering');
  merge(0, 7);
  put(0, 'Course Code', r + 1);
  merge(0, 2, r + 1);
  put(3, 'Type', r + 1);
  put(4, 'AU', r + 1);
  put(5, 'Remarks', r + 1);
  merge(5, 7, r + 1);
  const mpe: [string, string, number, string][] = [
    ['XX3xxx/XX4xxx', 'MPE-1', 3, 'Any MPE'],
    ['XX4xxx', 'MPE-2', 3, 'Choose within XX4xxx'],
  ];
  mpe.forEach(([code, type, au, rem], i) => {
    const row = r + 2 + i;
    put(0, code, row);
    merge(0, 2, row);
    put(3, type, row);
    put(4, au, row);
    put(5, rem, row);
    merge(5, 7, row);
  });
  const mr = r + 2 + mpe.length;
  put(3, 'Total', mr);
  at.mpeTotal = put(4, 6, mr);

  return { sheet: { name: o.name ?? 'U30_TE', cells, merges }, at: at as unknown as Anchors };
}

/** A list-of-modules sheet (specialisations with S1/S2 columns), with invented modules. */
export function listSheet(): SheetSpec {
  const cells: Record<string, CellSpec> = {};
  const merges: string[] = [];
  cells.B3 = 'Test Engineering MPE List';
  merges.push('B3:H3');
  const list = (top: number, name: string, rows: [string, string, number, string, string, string][]) => {
    cells[`B${top}`] = name;
    merges.push(`B${top}:H${top}`);
    cells[`B${top + 1}`] = 'Course Code';
    merges.push(`B${top + 1}:B${top + 2}`);
    cells[`C${top + 1}`] = 'Course Title';
    merges.push(`C${top + 1}:C${top + 2}`);
    cells[`D${top + 1}`] = 'AU';
    merges.push(`D${top + 1}:D${top + 2}`);
    cells[`E${top + 1}`] = 'Offering';
    merges.push(`E${top + 1}:F${top + 1}`);
    cells[`G${top + 1}`] = 'Pre-requisite';
    merges.push(`G${top + 1}:G${top + 2}`);
    cells[`E${top + 2}`] = 'S1';
    cells[`F${top + 2}`] = 'S2';
    rows.forEach(([code, title, au, s1, s2, pre], i) => {
      const row = top + 3 + i;
      cells[`B${row}`] = code;
      cells[`C${row}`] = title;
      cells[`D${row}`] = au;
      if (s1) cells[`E${row}`] = s1;
      if (s2) cells[`F${row}`] = s2;
      cells[`G${row}`] = pre;
    });
    return top + 3 + rows.length;
  };
  const next = list(6, 'ALPHA SYSTEMS', [
    ['AA3000', 'Alpha Basics', 3, '√', '√', '(AA1001 & AA1002) or AA1003'],
    ['AA4001', 'Alpha Advanced', 3, '√', '', 'AA3000'],
    ['AA4002', 'Alpha Projects', 3, '', '√', 'Year 3 Standing'],
    ['AA4003', 'Alpha Retired', 3, 'Not offered', '', 'AA3000 (Only for TST)'],
    ['AA4004', 'Alpha Pending', 3, 'TBC', '', 'TBC (Pending Approval)'],
    ['AA4005', 'Alpha Odd', 3, '', '', '(AA1001 &'],
  ]);
  list(next + 1, 'OTHER MPEs', [['BB3000', 'Beta Basics', 3, '√', '', 'Nil']]);
  cells.B40 = 'Refer to Class Schedule for the latest offerings';
  return { name: 'U30_TE & TST_List', cells, merges };
}
