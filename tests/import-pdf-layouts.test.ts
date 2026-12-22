import { describe, expect, it } from 'vitest';
import { assembleProgramme, importDrafts, rebuildPdfGrids, type ImportDraft, type PdfPageText, type PdfTextBox } from '../src/domain/import';
import { readCohort } from '../src/domain/import/assemble';
import { programmeName } from '../src/domain/import/normalise';
import { dateRank } from '../src/domain/programme/versions';
import { parsePrereq } from '../src/domain/prereq/parse';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';

// A made-up curriculum in a second published layout: the code column sits half a text height from the titles, group headings lie
// over several columns, a prerequisite wraps onto lines of its own, and types are written C, CC, PS and BDE-XXX.

const H = 11;
/** Text between two x positions, as pdf.js reports it. */
const b = (str: string, x0: number, x1: number, y: number): PdfTextBox => ({ str, x: x0, y, width: x1 - x0, height: H });
const mid = (str: string, centre: number, y: number, w = str.length * 5.6): PdfTextBox => b(str, centre - w / 2, centre + w / 2, y);
const sumRow = (y: number, cells: string[]): PdfTextBox[] => cells.map((c, i) => mid(c, [53, 122, 193, 264, 335, 400, 465, 542][i] as number, y));
const head = (y: number): PdfTextBox[] => [b('Course Code', 24.7, 82, y), b('Course Title', 201, 255.5, y), b('Type', 389.3, 411.5, y), b('AU', 439, 452.9, y), b('Pre-Requisite', 492, 553.6, y)];
const row = (y: number, code: string, title: string, type: string, au: string, pre = ''): PdfTextBox[] => [
  ...(code ? [mid(code, 53, y, 38)] : []),
  b(title, 87.5, 87.5 + title.length * 5, y),
  mid(type, 400, y),
  mid(au, 446, y),
  ...(pre ? [b(pre, 463, 463 + pre.length * 5, y)] : []),
];

const title: PdfTextBox[] = [
  b('AY2030-31 CURRICULUM FOR BACHELOR OF TESTING (WIDGET)', 137, 467, 785),
  b('WITH SECOND MAJOR IN GADGETS & SYSTEMS - PROFESSIONAL INTERNSHIP', 94, 510, 770),
  b('(FIRST YEAR ADMISSION)', 239, 365, 755),
];
const body: PdfTextBox[] = [
  b('Last Updated :', 430, 495, 739), b('31-Jul-30', 521, 562, 739),
  b('SUMMARY OF ACADEMIC UNIT REQUIREMENT', 194, 409, 725),
  b('Major Requirements', 114, 200, 710.6), b('Interdisciplinary Collaborative Core', 255.8, 402.3, 710.6), b('Broadening', 440.9, 488.8, 710.4),
  b('Year of Study', 25.3, 80.8, 697.3), b('& Deepening', 437.9, 491.8, 697.3), b('Total AU', 523.8, 559.7, 697.3), b('Professional', 309.2, 360.2, 695.4), b('Care, Serve,', 375.4, 424.6, 695.4),
  b('Core', 111.8, 131.1, 688.8), b('Major PE', 174.1, 211.7, 688.8), b('Common Core', 234.1, 293.5, 688.8),
  b('Electives', 446.9, 482.9, 684.2), b('Series', 322.3, 347, 682.3), b('Learn', 388.4, 411.5, 682.3),
  ...sumRow(668, ['1', '7', '3', '2', '10', '3', '6', '31']),
  ...sumRow(653, ['Total', '7', '3', '2', '10', '3', '6', '31']),
  b('YEAR 1 SEMESTER 1', 257, 348, 566),
  ...head(552),
  ...row(537, 'QA1001', 'First Widgets*', 'C', '3'),
  ...row(523, 'QA1911', 'Final Year Project', 'C', '2', 'QA1001'),
  ...row(508, 'CC9001', 'Writing for Everyone in an Interdisciplinary World Today', 'CC', '2'),
  ...row(494, '', 'Gadget Economics 1', 'BDE-GAD', '3', 'QB9001'),
  ...row(480, '', 'Service Learning', 'CSL', '3'),
  mid('13', 446, 465),
  b('YEAR 1 SEMESTER 2', 257, 348, 437),
  ...head(423),
  ...row(408, 'QA1920', 'Professional Internship', 'PS', '10', 'Year 3 standing &'),
  b('completed at least 4', 463, 554, 394),
  b('semesters of study', 463, 548, 379),
  ...row(365, 'QA1911', 'Final Year Project', 'C', '2', 'QA1001'),
  ...row(350, 'QA4XXX', 'Major Prescribed Elective', 'MPE', '3', 'Refer to Syllabus'),
  ...row(336, 'SU9001', 'Gadget Design', 'BDE-GAD', '3'),
  mid('18', 446, 321),
  b('Total AU for Graduation :', 309, 422, 307), mid('31', 446, 307),
];
const draftOf = (items: PdfTextBox[]): ImportDraft => {
  const page: PdfPageText = { number: 1, width: 596, height: 842, items };
  const { grids, stripped } = rebuildPdfGrids([page], { file: 'plan.pdf' });
  return importDrafts({ file: 'plan.pdf', kind: 'pdf', grids, warnings: [], stripped }, ntuCcdsProfile)[0] as ImportDraft;
};
const rowsOf = (d: ImportDraft) => d.semesters.flatMap((s) => s.rows);

describe('a curriculum PDF with narrow gutters, group headings and wrapped cells', () => {
  const d = draftOf([...title, ...body]);

  it('reads the title over several lines, a two-digit second year and the date', () => {
    expect(d.meta).toMatchObject({
      name: 'Bachelor of Testing (Widget) with Second Major in Gadgets & Systems - Professional Internship (First Year Admission)',
      cohort: 'AY2030',
      cohortRaw: 'AY2030-31',
      lastUpdated: '31-Jul-30',
    });
  });

  it('keeps the columns under a group heading apart, and names them without the heading', () => {
    expect(d.summary?.buckets.map((x) => [x.id, x.label, x.required])).toEqual([
      ['core', 'Core', { kind: 'number', amount: 7 }],
      ['mpe', 'Major PE', { kind: 'number', amount: 3 }],
      ['icc', 'ICC', { kind: 'number', amount: 15 }],
      ['icc.common', 'Common Core', { kind: 'number', amount: 2 }],
      ['icc.professional', 'Professional Series', { kind: 'number', amount: 10 }],
      ['icc.csl', 'Care, Serve, Learn', { kind: 'number', amount: 3 }],
      ['bde', 'Broadening & Deepening Electives', { kind: 'number', amount: 6 }],
    ]);
  });

  it('separates the code from the title, and knows every type', () => {
    expect(rowsOf(d)[0]).toMatchObject({ code: 'QA1001', title: 'First Widgets*', bucketId: 'core' });
    expect(rowsOf(d).map((r) => r.bucketId)).toEqual(['core', 'core', 'icc.common', 'bde', 'icc.csl', 'icc.professional', 'core', 'mpe', 'bde']);
  });

  it('puts a wrapped prerequisite back together, and keeps the bare total under it a total', () => {
    const r = rowsOf(d).find((x) => x.code === 'QA1920');
    expect(r?.prereqRaw).toBe('Year 3 standing & completed at least 4 semesters of study');
    expect(r?.prereq).toMatchObject({ kind: 'tree', root: { kind: 'and', children: [{ kind: 'standing', year: 3 }, { kind: 'semesters', count: 4 }] } });
    expect(d.semesters.map((s) => s.total?.value)).toEqual([{ kind: 'number', amount: 13 }, { kind: 'number', amount: 18 }]);
  });

  it('passes every check, the grand total included, with no error flag', () => {
    expect(d.checks.filter((c) => !c.ok)).toEqual([]);
    expect(d.checks.some((c) => c.kind === 'grand-total')).toBe(true);
    expect(d.flags.filter((f) => f.severity === 'error' || f.code === 'unclassified-row')).toEqual([]);
  });

  it('assembles: both halves of a project with no part numbers, one CSL part, and the names of places with no code', () => {
    const a = assembleProgramme({ drafts: [d], profile: ntuCcdsProfile });
    expect(a.problems).toEqual([]);
    expect(a.programme?.template.flatMap((t) => t.items.filter((i) => i.kind === 'module' && i.code === 'QA1911'))).toMatchObject([{ part: 1 }, { part: 2 }]);
    expect(a.modules.find((m) => m.code === 'QA1911')).toMatchObject({ au: 4, parts: 2 });
    expect(a.modules.find((m) => m.code === 'QA1001')?.title).toBe('First Widgets');
    expect(a.items.find((i) => i.kind === 'csl-part')).toMatchObject({ chosen: '1', options: [{ value: '1' }] });
    expect(a.programme?.slots.find((s) => s.kind === 'bde')?.remark).toBe('Gadget Economics 1');
  });

  it('gives variants of one long title different ids', () => {
    const other = draftOf([...title.map((t) => ({ ...t, str: t.str.replace('PROFESSIONAL INTERNSHIP', 'RESEARCH ATTACHMENT') })), ...body]);
    const id = (x: ImportDraft) => assembleProgramme({ drafts: [x], profile: ntuCcdsProfile }).programme?.id as string;
    expect(id(d)).not.toBe(id(other));
    expect(id(d).length).toBeLessThanOrEqual(64);
  });
});

describe('when a PDF is not fully understood', () => {
  it('takes a typed name and cohort when the title is missing, instead of stopping', () => {
    const d = draftOf(body);
    expect(assembleProgramme({ drafts: [d], profile: ntuCcdsProfile })).toMatchObject({ programme: null, problems: [expect.stringContaining('cohort'), expect.stringContaining('named')] });
    expect(assembleProgramme({ drafts: [d], profile: ntuCcdsProfile, decisions: { name: 'Widget Testing', cohort: '2030' } }).programme).toMatchObject({ id: 'widget-testing-ay2030', cohort: 'AY2030' });
  });

  it('never lets a typed cohort replace the one in the file', () => {
    expect(assembleProgramme({ drafts: [draftOf([...title, ...body])], profile: ntuCcdsProfile, decisions: { name: 'X', cohort: 'AY2027' } }).programme?.cohort).toBe('AY2030');
  });

  it('reports an unknown type once, with how many rows have it', () => {
    const d = draftOf([...title, ...body.map((t) => (t.str === 'C' ? { ...t, str: 'Q' } : t))]);
    expect(d.flags.filter((f) => f.code === 'unknown-type').map((f) => f.message)).toEqual([expect.stringContaining('(3 rows)')]);
  });

  it('says so when summary columns were read as one', () => {
    const d = draftOf([...title, ...body.map((t) => (t.y === 653 && t.str === '10' ? { ...t, str: '10 3' } : t))]);
    expect(d.flags.map((f) => f.code)).toContain('columns-merged');
  });
});

describe('the small readers', () => {
  it('reads a cohort as typed, or not at all', () => {
    expect(['AY2026', '2026', 'ay 2026-27', '2026/2027', '26', '', 'next year'].map(readCohort)).toEqual(['AY2026', 'AY2026', 'AY2026', 'AY2026', null, null, null]);
  });
  it('reads both date styles', () => {
    expect([dateRank('05 Oct 2026'), dateRank('05-Oct-26'), dateRank('soon')]).toEqual([20261005, 20261005, null]);
  });
  it('reads "completed 4 semesters" with or without "at least"', () => {
    expect(parsePrereq('completed 4 semesters')).toMatchObject({ root: { kind: 'semesters', count: 4 } });
    expect(parsePrereq('completed at least 4 semesters of study')).toMatchObject({ root: { kind: 'semesters', count: 4 } });
  });
  it('tidies a programme title but keeps an abbreviation', () => {
    expect(programmeName('BACHELOR OF TESTING (HPC)')).toBe('Bachelor of Testing (HPC)');
    expect(programmeName('COMPUTER ENGINEERING')).toBe('Computer Engineering');
  });
});

describe('the coverage check: a part that was not read is reported, not skipped', () => {
  const gaps = (d: ImportDraft) => d.checks.filter((c) => c.kind === 'coverage' && !c.ok).map((c) => c.message);
  const without = (drop: (t: PdfTextBox) => boolean) => draftOf([...title, ...body.filter((t) => !drop(t))]);

  it('finds nothing missing in a document that was read in full', () => {
    expect(gaps(draftOf([...title, ...body]))).toEqual([]);
  });

  it('names a semester whose heading was not read', () => {
    expect(gaps(without((t) => t.str === 'YEAR 1 SEMESTER 2'))).toContain('No table was found for Year 1 Semester 2.');
  });

  it('names a column and a total that were not read', () => {
    expect(gaps(without((t) => t.str === 'Course Code' && t.y === 552))).toContainEqual(expect.stringMatching(/^YEAR 1 SEMESTER 1: could not read the course code column/));
    expect(gaps(without((t) => t.str === 'Course Code'))[0]).toBe('All 2 semesters: could not read the course code column.');
    expect(gaps(without((t) => t.str === '13' && t.y === 465))).toContain('YEAR 1 SEMESTER 1: could not read its total.');
  });

  it('says when the whole summary is missing', () => {
    expect(gaps(without((t) => t.y > 600 && t.y < 730))).toEqual(['The AU summary table was not found, so the schedule cannot be checked against it.']);
  });

  it('catches a bucket column that was lost, though every sum that is left still adds up', () => {
    const d = without((t) => ['Core', 'Major Requirements'].includes(t.str));
    expect(gaps(d)).toContain('The AU summary has no column that was read for the type C.');
  });

  it('names rows with no code, no AU or an unknown type', () => {
    expect(gaps(without((t) => t.str === 'CC9001'))).toEqual(['1 schedule row has no course code: Writing for Everyone in an Interdisciplinary World Today.']);
    expect(gaps(without((t) => t.str === '2' && t.y === 508))).toContainEqual(expect.stringMatching(/^1 schedule row has no AU figure: CC9001/));
    expect(gaps(draftOf([...title, ...body.map((t) => (t.str === 'PS' ? { ...t, str: 'ZZ' } : t))]))).toContainEqual(expect.stringMatching(/^1 schedule row has no known type.*QA1920/));
  });

  it('marks each gap as an error in the notes, and asks nothing of a file with no schedule', () => {
    const d = without((t) => t.str === 'YEAR 1 SEMESTER 2');
    expect(d.flags).toContainEqual(expect.objectContaining({ code: 'not-read', severity: 'error' }));
    expect(draftOf(title).checks).toEqual([]);
  });
});
