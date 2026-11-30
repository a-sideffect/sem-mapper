import { describe, expect, it } from 'vitest';
import { importDrafts, rebuildPdfGrids, type ImportDraft, type PdfPageText, type PdfTextBox } from '../src/domain/import';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';

// A made-up two-page PDF in the layout of a published curriculum: centred headers, a wrapped header, a bare number as each
// semester's total, and a footer on every page. Only positions are given, as pdf.js would report them.

const t = (str: string, x: number, y: number): PdfTextBox => ({ str, x, y, width: str.length * 3.9, height: 8.6 });
const header = (y: number): PdfTextBox[] => [t('Course Code', 36, y), t('Course Title', 180, y), t('Type', 360, y), t('AU', 434, y), t('Pre-requisite', 487, y)];
const row = (y: number, code: string, title: string, type: string, au: string, pre: string): PdfTextBox[] => [
  ...(code ? [t(code, 45, y)] : []),
  t(title, 94, y),
  t(type, 380 - (type.length * 3.9) / 2, y),
  t(au, au.length > 1 ? 435 : 437, y),
  t(pre, 480, y),
];
const footer = (): PdfTextBox[] => [t('#', 254, 25.6), t('Classification: Restricted', 256, 25.6)];

const page1: PdfPageText = {
  number: 1,
  width: 596,
  height: 842,
  items: [
    t('AY2030-2031 AND LATER COHORTS', 198, 780),
    t('CURRICULUM FOR TEST ENGINEERING', 170, 764),
    t('SUMMARY OF ACADEMIC UNIT REQUIREMENT', 216, 730),
    t('ICC', 334, 718),
    t('Year of Study', 35, 706), t('Core', 125, 706), t('MPE', 207, 706), t('Common -', 264, 706), t('Professional', 319, 706), t('Care, Serve &', 376, 706), t('BDE', 432, 706), t('Total AU', 496, 706),
    t('Core', 274, 694), t('Series', 330, 694), t('Learn', 390, 694),
    t('1', 56, 682), t('7', 131, 682), t('0', 212, 682), t('2', 280, 682), t('3', 339, 682), t('3', 398, 682), t('0', 437, 682), t('15', 505, 682),
    t('2', 56, 670), t('4', 131, 670), t('3', 212, 670), t('0', 280, 670), t('0', 339, 670), t('0', 398, 670), t('3', 437, 670), t('10', 505, 670),
    t('Total', 50, 658), t('11', 129, 658), t('3', 212, 658), t('2', 280, 658), t('3', 339, 658), t('3', 398, 658), t('3', 437, 658), t('25', 504, 658),
    t('Recommended Course Schedule', 241, 630),
    t('YEAR 1 SEMESTER 1', 263, 612),
    ...header(600),
    ...row(588, 'AA1001', 'Intro to Testing and Other Fundamentals', 'Core', '4', 'Nil'),
    ...row(576.7, 'AA1002', 'Widgets and Gadgets for Everyone Here', 'Core', '3', 'AA1001 (co-requisite)'),
    ...row(565.4, 'ZZ0001', 'Writing Well', 'C-Core', '2', 'Nil'),
    ...row(554.1, 'ZZ0002', 'Careers in Testing and Beyond Forever', 'Professional Series', '3', 'Nil'),
    ...row(542.8, 'HW9901', 'Bridging Course', '-', '-', 'For student failed the test'),
    t('12', 435, 531.5),
    t('YEAR 1 SEMESTER 2', 263, 500),
    ...header(488),
    ...row(476, 'AA1003', 'Second Course in the Testing Series', 'Core', '3', 'AA1001 & AA1002'),
    ...row(464.7, '', 'Broadening and Deepening Elective', 'BDE', '3', 'Refer to Class Schedule'),
    ...row(453.4, 'CSL', 'CSL (service learning course) - Part 1', 'CSL', '3', '(Continue in Semester 2)'),
    t('9', 437, 442),
    t('Year 1 Total AU', 342, 430),
    t('21', 434, 430),
    ...footer(),
  ],
};
const page2: PdfPageText = {
  number: 2,
  width: 596,
  height: 842,
  items: [
    t('YEAR 2 SEMESTER 1', 263, 760),
    ...header(748),
    ...row(736, 'AA2001', 'Fourth Course in the Testing Series', 'Core', '4', 'Year 2 Standing'),
    ...row(724.7, 'XX4xxx', 'Major Elective (choose within XX4xxx)', 'MPE-1', '3', 'Refer to MPE listing'),
    ...row(713.4, 'CSL', 'CSL (service learning course) - Part 2', 'CSL', '-', '(Continue from Semester 1)'),
    t('7', 437, 702),
    t('Year 2 Total AU', 342, 690),
    t('7', 437, 690),
    ...footer(),
  ],
};

const draftOf = (p2: PdfPageText = page2): ImportDraft => {
  const { grids, stripped } = rebuildPdfGrids([page1, p2], { file: 'plan.pdf' });
  return importDrafts({ file: 'plan.pdf', kind: 'pdf', grids, warnings: [], stripped }, ntuCcdsProfile)[0] as ImportDraft;
};

describe('a PDF through Classify, Map, Normalise and Validate', () => {
  it('is one draft for all pages, with the document facts', () => {
    const { grids, stripped } = rebuildPdfGrids([page1, page2], { file: 'plan.pdf' });
    expect(importDrafts({ file: 'plan.pdf', kind: 'pdf', grids, warnings: [], stripped }, ntuCcdsProfile)).toHaveLength(1);
    const d = draftOf();
    expect(d.sheet).toBeNull();
    expect(d.meta).toMatchObject({ name: 'Test Engineering', code: null, cohort: 'AY2030', cohortSource: 'document', lastUpdated: null, restricted: true });
    expect(d.flags.map((f) => f.code)).toEqual(expect.arrayContaining(['no-last-updated', 'restricted']));
  });

  it('joins a header that wraps onto two lines when it reads the summary', () => {
    const d = draftOf();
    expect(d.summary?.buckets.map((b) => [b.id, b.label, b.parentId])).toEqual([
      ['core', 'Core', null],
      ['mpe', 'MPE', null],
      ['icc', 'ICC', null],
      ['icc.common', 'Common - Core', 'icc'],
      ['icc.professional', 'Professional Series', 'icc'],
      ['icc.csl', 'Care, Serve & Learn', 'icc'],
      ['bde', 'BDE', null],
    ]);
    expect(d.summary?.totalRow?.values.total).toEqual({ kind: 'number', amount: 25 });
  });

  it('reads the semester tables across pages, with a bare number as the semester total', () => {
    const d = draftOf();
    expect(d.semesters.map((s) => [s.year, s.semester, s.rows.length, s.total?.value])).toEqual([
      [1, 1, 5, { kind: 'number', amount: 12 }],
      [1, 2, 3, { kind: 'number', amount: 9 }],
      [2, 1, 3, { kind: 'number', amount: 7 }],
    ]);
    expect(d.semesters[2]?.total?.at.where).toMatch(/^page 2, line \d+$/);
    expect(d.yearTotals.map((y) => [y.year, y.value])).toEqual([[1, { kind: 'number', amount: 21 }], [2, { kind: 'number', amount: 7 }]]);
  });

  it('maps columns by header text and puts types, slots, parts and prerequisites in place', () => {
    const rows = draftOf().semesters.flatMap((s) => s.rows);
    expect(rows.find((r) => r.code === 'ZZ0002')).toMatchObject({ typeRaw: 'Professional Series', type: 'ICC', bucketId: 'icc.professional' });
    expect(rows.find((r) => r.code === 'AA1002')?.prereq).toMatchObject({ kind: 'tree', root: { kind: 'module', code: 'AA1001', coreq: true } });
    expect(rows.filter((r) => r.slot).map((r) => [r.slot?.id, r.slot?.kind, r.slot?.part])).toEqual([
      ['BDE-1', 'bde', undefined],
      ['CSL-1', 'csl', 1],
      ['MPE-1', 'mpe', undefined],
      ['CSL-2', 'csl', 2],
    ]);
    expect(rows.find((r) => r.code === 'HW9901')).toMatchObject({ conditional: true, type: null });
  });

  it('checks the totals it can: semester totals, year totals and the summary rows add up', () => {
    const d = draftOf();
    expect(d.checks.filter((c) => c.kind === 'semester-total').every((c) => c.ok)).toBe(true);
    expect(d.checks.filter((c) => c.kind === 'year-total').every((c) => c.ok)).toBe(true);
    expect(d.checks.filter((c) => c.kind === 'summary-sums').every((c) => c.ok)).toBe(true);
  });

  it('names a failing figure and its place on the page', () => {
    const broken = { ...page2, items: page2.items.map((i) => (i.str === '7' && i.y === 702 ? { ...i, str: '8' } : i)) };
    const f = draftOf(broken).checks.find((c) => !c.ok && c.kind === 'semester-total');
    expect(f?.message).toBe('YEAR 2 SEMESTER 1: the modules add up to 7 AU but the TOTAL row says 8.');
    expect(f?.at?.where).toMatch(/^page 2, line \d+$/);
  });
});
