import { describe, expect, it } from 'vitest';
import { importDrafts, parseAu, offeringOf, normaliseText, slugify, titleCaseKeepingAbbreviations, compileProfile, ProfileError, type ImportDraft, type LayoutProfileData, type NormaliseContext } from '../src/domain/import';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';
import ntuJson from '../profiles/ntu-ccds.json';
import { XlsxExtractor } from '../src/infra/import/xlsx/XlsxExtractor';
import { buildXlsx, type CellSpec, type SheetSpec } from './helpers/xlsxBuilder';
import { curriculumSheet, listSheet, type Anchors, type SheetOptions } from './helpers/curriculumSheet';

// Made-up curriculum in the real layout (see helpers/curriculumSheet.ts): no real file is used in these tests.

const x = new XlsxExtractor();
async function draftsOf(sheets: SheetSpec[], file = 'test.xlsx'): Promise<ImportDraft[]> {
  const r = await x.extract({ fileName: file, bytes: buildXlsx(sheets) });
  return importDrafts(r, ntuCcdsProfile);
}
async function draftOf(o: SheetOptions = {}, tamper: (cells: Record<string, CellSpec>, at: Anchors) => void = () => {}): Promise<ImportDraft> {
  const { sheet, at } = curriculumSheet(o);
  tamper(sheet.cells, at);
  return (await draftsOf([sheet]))[0] as ImportDraft;
}
const rowsOf = (d: ImportDraft) => d.semesters.flatMap((s) => s.rows);
const flagCodes = (d: ImportDraft) => d.flags.map((f) => f.code);
const failed = (d: ImportDraft) => d.checks.filter((c) => !c.ok);

describe('numbers, markers and text', () => {
  it('reads an AU as a number, alternatives, a dash, blank, or text, never mixing alternatives into one number', () => {
    expect(parseAu('3')).toEqual({ kind: 'number', amount: 3 });
    expect(parseAu(' 2.5 ')).toEqual({ kind: 'number', amount: 2.5 });
    expect(parseAu('35 / 36')).toEqual({ kind: 'alternatives', amounts: [35, 36], raw: '35 / 36' });
    expect(parseAu('135/136')).toMatchObject({ kind: 'alternatives', amounts: [135, 136] });
    expect(parseAu('-')).toEqual({ kind: 'dash', raw: '-' });
    expect(parseAu('‐')).toEqual({ kind: 'dash', raw: '-' }); // a Unicode hyphen is a dash too
    expect(parseAu('')).toEqual({ kind: 'blank' });
    expect(parseAu('TBC')).toEqual({ kind: 'text', raw: 'TBC' });
  });

  it('normalises dashes, spaces and quotes but never the case', () => {
    expect(normaliseText('AY2025‐2026')).toBe('AY2025-2026');
    expect(normaliseText(' Core​  Skills \t')).toBe('Core Skills');
    expect(normaliseText('“Specialisation”')).toBe('"Specialisation"');
    expect(normaliseText('QA1003 – Intro')).toBe('QA1003 - Intro');
    expect(slugify('Specialisation Delta (SD)')).toBe('specialisation-delta-sd');
  });

  it('tidies capitals in headings but keeps abbreviations', () => {
    expect(titleCaseKeepingAbbreviations('SPECIALISATION ALPHA')).toBe('Specialisation Alpha');
    expect(titleCaseKeepingAbbreviations('SPECIALISATION DELTA (SD)')).toBe('Specialisation Delta (SD)');
    expect(titleCaseKeepingAbbreviations('OTHER MPEs')).toBe('Other MPEs');
  });

  const ctx = (): NormaliseContext => ({ file: 'f', profile: ntuCcdsProfile, flags: [], counters: { bde: 0, mpe: 0, csl: 0 }, unknownTypes: new Map() });
  it('reads offering markers: a tick is one semester, "Not offered" is both, TBC is kept', () => {
    expect(offeringOf(ctx(), '√', '', undefined)).toMatchObject({ s1: 'yes', s2: 'no', notOffered: false });
    expect(offeringOf(ctx(), '', '√', undefined)).toMatchObject({ s1: 'no', s2: 'yes' });
    expect(offeringOf(ctx(), '√', '√', undefined)).toMatchObject({ s1: 'yes', s2: 'yes' });
    expect(offeringOf(ctx(), 'Not offered', '', undefined)).toEqual({ s1: 'no', s2: 'no', raw: { s1: 'Not offered', s2: '' }, notOffered: true });
    expect(offeringOf(ctx(), 'TBC', '√', undefined)).toMatchObject({ s1: 'tbc', s2: 'yes' });
    expect(offeringOf(ctx(), '', '', undefined)).toMatchObject({ s1: 'unknown', s2: 'unknown' });
  });

  it('keeps a TBC in one column as TBC in both, and an unknown marker as unknown, each with a flag', () => {
    const c = ctx();
    expect(offeringOf(c, 'TBC', '', undefined)).toMatchObject({ s1: 'tbc', s2: 'tbc' });
    expect(offeringOf(c, 'maybe', '', undefined)).toMatchObject({ s1: 'unknown', s2: 'unknown' });
    expect(c.flags.map((f) => f.code)).toEqual(['offering-tbc', 'offering-marker']);
  });
});

describe('the layout profile', () => {
  it('compiles the shipped profile', () => {
    expect(ntuCcdsProfile.data.id).toBe('ntu-ccds');
    expect(ntuCcdsProfile.types.length).toBeGreaterThan(5);
  });

  it('reports every problem in a bad profile at once', () => {
    const bad = JSON.parse(JSON.stringify(ntuJson)) as LayoutProfileData;
    bad.blocks.summaryTitle = ['(unclosed'];
    bad.types.push({ match: '^x$', type: 'Core', bucket: 'nope' });
    bad.buckets.push({ match: 'z', id: 'z', parent: 'missing' });
    delete (bad.headerLabels as Partial<typeof bad.headerLabels>).au;
    try {
      compileProfile(bad);
      throw new Error('expected a ProfileError');
    } catch (e) {
      expect(e).toBeInstanceOf(ProfileError);
      const p = (e as ProfileError).problems.join('\n');
      expect(p).toContain('blocks.summaryTitle');
      expect(p).toContain('counts toward "nope"');
      expect(p).toContain('names a parent "missing"');
      expect(p).toContain('headerLabels.au');
    }
  });
});

describe('a made-up curriculum sheet', () => {
  it('finds the document facts: programme, cohort (Unicode hyphen tidied), date, and the sheet code', async () => {
    const d = await draftOf();
    expect(d.meta).toMatchObject({ name: 'Test Engineering', code: 'TE', cohort: 'AY2030', cohortSource: 'document', cohortRaw: 'AY2030-2031', lastUpdated: '05 Oct 2026', restricted: false });
    expect(d.meta.lastUpdatedAt?.where).toBe('U30_TE!C1');
    expect(d.profileId).toBe('ntu-ccds');
  });

  it('reads the AU summary: buckets with the ICC group, and the minimum of each from the TOTAL row', async () => {
    const d = await draftOf();
    expect(d.summary?.buckets.map((b) => [b.id, b.label, b.parentId, b.required])).toEqual([
      ['core', 'Core', null, { kind: 'number', amount: 17 }],
      ['mpe', 'MPE', null, { kind: 'number', amount: 6 }],
      ['icc', 'ICC', null, { kind: 'number', amount: 8 }], // no column of its own: the sum of its parts
      ['icc.common', 'Common - Core', 'icc', { kind: 'number', amount: 2 }],
      ['icc.professional', 'Professional Series', 'icc', { kind: 'number', amount: 3 }],
      ['icc.csl', 'Care, Serve, Learn', 'icc', { kind: 'number', amount: 3 }],
      ['bde', 'BDE', null, { kind: 'number', amount: 6 }],
    ]);
    expect(d.summary?.rows.map((r) => [r.label, r.year, r.values.total])).toEqual([['Y1', 1, { kind: 'number', amount: 24 }], ['Y2', 2, { kind: 'number', amount: 13 }]]);
    expect(d.summary?.totalRow?.values.core).toEqual({ kind: 'number', amount: 17 });
  });

  it('reads all four semesters with their TOTAL (the value Excel saved), year totals and the grand total', async () => {
    const d = await draftOf();
    expect(d.semesters.map((s) => [s.year, s.semester, s.rows.length, s.total?.value])).toEqual([
      [1, 1, 5, { kind: 'number', amount: 12 }],
      [1, 2, 4, { kind: 'number', amount: 12 }],
      [2, 1, 3, { kind: 'number', amount: 7 }],
      [2, 2, 2, { kind: 'number', amount: 6 }],
    ]);
    expect(d.yearTotals.map((t) => [t.year, t.value])).toEqual([[1, { kind: 'number', amount: 24 }], [2, { kind: 'number', amount: 13 }]]);
    expect(d.grandTotal?.value).toEqual({ kind: 'number', amount: 37 });
  });

  it('passes every check on a consistent sheet, and flags only the "-" cells for review', async () => {
    const d = await draftOf();
    expect(failed(d)).toEqual([]);
    expect(new Set(d.checks.map((c) => c.kind))).toEqual(new Set(['coverage', 'semester-total', 'year-total', 'grand-total', 'summary-sums', 'summary-vs-schedule', 'mpe-structure']));
    expect(flagCodes(d).sort()).toEqual(['au-dash', 'au-dash']);
  });

  it('maps type names to buckets through the profile (a trailing space is harmless)', async () => {
    const rows = rowsOf(await draftOf());
    const by = (code: string) => rows.find((r) => r.code === code);
    expect([by('AA1001')?.type, by('AA1001')?.bucketId]).toEqual(['Core', 'core']);
    expect([by('ZZ0001')?.type, by('ZZ0001')?.bucketId]).toEqual(['ICC', 'icc.common']);
    expect([by('ZZ0002')?.typeRaw, by('ZZ0002')?.bucketId]).toEqual(['P-Series', 'icc.professional']);
  });

  it('turns placeholder rows into slots, not modules', async () => {
    const rows = rowsOf(await draftOf());
    const slots = rows.filter((r) => r.slot);
    expect(slots.map((r) => [r.slot?.id, r.slot?.kind, r.slot?.codePatterns, r.code, r.bucketId, r.au])).toEqual([
      ['BDE-1', 'bde', [], '', 'bde', { kind: 'number', amount: 3 }],
      ['CSL-1', 'csl', ['CLxxxx'], '', 'icc.csl', { kind: 'number', amount: 3 }],
      ['MPE-1', 'mpe', ['XX3xxx', 'XX4xxx'], '', 'mpe', { kind: 'number', amount: 3 }],
      ['CSL-2', 'csl', ['CLxxxx'], '', 'icc.csl', { kind: 'dash', raw: '-' }],
      ['MPE-2', 'mpe', ['XX4xxx'], '', 'mpe', { kind: 'number', amount: 3 }],
      ['BDE-2', 'bde', [], '', 'bde', { kind: 'number', amount: 3 }],
    ]);
    expect(rows.filter((r) => !r.slot).every((r) => r.code !== '')).toBe(true);
  });

  it('numbers CSL parts from the title, or from "Continue in / from" when the title has no part', async () => {
    const d = await draftOf();
    expect(rowsOf(d).filter((r) => r.slot?.kind === 'csl').map((r) => r.slot?.part)).toEqual([1, 2]);
    const noPart = await draftOf({}, (c) => {
      for (const k of Object.keys(c)) if (typeof c[k] === 'string' && (c[k] as string).startsWith('CSL (service')) c[k] = 'CSL (service learning course)';
    });
    expect(rowsOf(noPart).filter((r) => r.slot?.kind === 'csl').map((r) => r.slot?.part)).toEqual([1, 2]); // from the remarks
    expect(flagCodes(noPart)).not.toContain('csl-part-guessed');
  });

  it('keeps a "-" AU as a dash and flags it with what it probably means', async () => {
    const d = await draftOf();
    const dashes = d.flags.filter((f) => f.code === 'au-dash');
    expect(dashes).toHaveLength(2);
    expect(dashes.every((f) => /^U30_TE!H\d+$/.test(f.at?.where ?? ''))).toBe(true); // the AU column
    expect(dashes[0]?.message).toContain('conditional module');
    expect(dashes[1]?.message).toContain('0 AU');
    const bridging = rowsOf(d).find((r) => r.code === 'HW9901');
    expect(bridging).toMatchObject({ conditional: true, au: { kind: 'dash' }, type: null, bucketId: null, remark: 'For student failed the test' });
    expect(failed(d)).toEqual([]); // a conditional row counts as 0 in the totals
  });

  it('parses prerequisites into trees, and keeps remarks apart from prerequisites', async () => {
    const rows = rowsOf(await draftOf());
    const pre = (code: string) => rows.find((r) => r.code === code)?.prereq;
    expect(pre('AA1001')).toEqual({ kind: 'none', raw: 'Nil' });
    expect(pre('AA1002')).toMatchObject({ kind: 'tree', root: { kind: 'module', code: 'AA1001', coreq: true } });
    expect(pre('AA1003')).toMatchObject({ kind: 'tree', root: { kind: 'and' } });
    expect(pre('AA1004')).toMatchObject({ kind: 'tree', root: { kind: 'or' } });
    expect(pre('AA2001')).toMatchObject({ kind: 'tree', root: { kind: 'and', children: [{ kind: 'standing', year: 2 }, { kind: 'semesters', count: 2 }] } });
    const remarks = rows.filter((r) => r.remark).map((r) => r.remark);
    expect(remarks).toContain('Refer to Class Schedule');
    expect(remarks).toContain('Refer to MPE listing');
    expect(remarks).toContain('(Continue in Y2S1)');
  });

  it('reads the MPE structure and the notes', async () => {
    const d = await draftOf();
    expect(d.mpeStructure?.rows.map((r) => [r.slotId, r.codePatterns, r.au])).toEqual([
      ['MPE-1', ['XX3xxx', 'XX4xxx'], { kind: 'number', amount: 3 }],
      ['MPE-2', ['XX4xxx'], { kind: 'number', amount: 3 }],
    ]);
    expect(d.mpeStructure?.total?.value).toEqual({ kind: 'number', amount: 6 });
    expect(d.notes.find((n) => n.heading === 'Important Note')?.lines.map((l) => l.text)).toEqual(['1. Students must complete 2 Major Electives, of which 1 at the XX4xxx level.']);
  });

  it('gives every value the cell it came from', async () => {
    const d = await draftOf();
    const first = rowsOf(d)[0];
    expect(first?.at).toMatchObject({ file: 'test.xlsx', where: 'U30_TE!B17', source: { type: 'xlsx', sheet: 'U30_TE', address: 'B17' } });
    expect(first?.fields.au?.where).toBe('U30_TE!H17');
    expect(d.semesters[0]?.heading.where).toBe('U30_TE!B15');
  });
});

describe('layouts that differ from the usual', () => {
  it('reads the same sheet with every column shifted three to the right: nothing depends on column letters', async () => {
    const a = await draftOf();
    const b = await draftOf({ shift: 3 });
    const strip = (d: ImportDraft) => rowsOf(d).map((r) => [r.code, r.title, r.typeRaw, r.bucketId, r.au, r.prereqRaw, r.slot?.id]);
    expect(strip(b)).toEqual(strip(a));
    expect(b.summary?.buckets.map((x) => [x.id, x.required])).toEqual(a.summary?.buckets.map((x) => [x.id, x.required]));
    expect(failed(b)).toEqual([]);
    expect(b.meta).toMatchObject({ cohort: 'AY2030', lastUpdated: '05 Oct 2026' });
    expect(rowsOf(b)[0]?.at.where).toBe('U30_TE!E17');
  });

  it.each(['Remark', 'Pre-requisite', 'Pre-requisite/Remark', 'Prerequisites'])('reads the prerequisite column when the header says "%s"', async (word) => {
    const d = await draftOf({ prereqHeader: word });
    expect(rowsOf(d).find((r) => r.code === 'AA1003')?.prereq.kind).toBe('tree');
    expect(flagCodes(d)).not.toContain('unmapped-cell');
  });

  it('reads "Total" the same as "TOTAL"', async () => {
    const d = await draftOf({ totalWord: 'Total' });
    expect(d.semesters.every((s) => s.total !== null)).toBe(true);
    expect(d.summary?.totalRow).not.toBeNull();
    expect(failed(d)).toEqual([]);
  });

  it('takes the cohort from the sheet name when the document does not say, and warns when they disagree', async () => {
    const none = await draftOf({ cohort: 'CURRICULUM NOTES' });
    expect(none.meta).toMatchObject({ cohort: 'AY2030', cohortSource: 'sheet-name', cohortRaw: null });
    const clash = await draftOf({ name: 'U29_TE' });
    expect(clash.meta.cohort).toBe('AY2030');
    expect(flagCodes(clash)).toContain('cohort-mismatch');
    const nowhere = await draftOf({ cohort: 'CURRICULUM NOTES', name: 'Plan' });
    expect(nowhere.meta.cohort).toBeNull();
    expect(flagCodes(nowhere)).toContain('no-cohort');
  });

  it('says so when the document has no "Last updated" date', async () => {
    const d = await draftOf({ noLastUpdated: true });
    expect(d.meta.lastUpdated).toBeNull();
    expect(flagCodes(d)).toContain('no-last-updated');
  });

  it('gives one draft per visible sheet and skips a hidden one', async () => {
    const a = curriculumSheet({ name: 'U30_TE' }).sheet;
    const b = curriculumSheet({ name: 'U31_TE', cohort: 'AY2031‐2032' }).sheet;
    const hidden = { ...curriculumSheet({ name: 'Old' }).sheet, hidden: true };
    const drafts = await draftsOf([a, hidden, b]);
    expect(drafts.map((d) => [d.sheet, d.meta.cohort])).toEqual([['U30_TE', 'AY2030'], ['U31_TE', 'AY2031']]);
  });
});

describe('what is flagged for review', () => {
  it('flags a type the profile does not know, and still reads the row', async () => {
    const d = await draftOf({}, (c) => {
      const k = Object.keys(c).find((a) => c[a] === 'Core' && Number(a.replace(/\D/g, '')) > 16);
      if (k) c[k] = 'Mystery';
    });
    const f = d.flags.find((x) => x.code === 'unknown-type');
    expect(f).toMatchObject({ severity: 'error' });
    expect(f?.message).toContain('"Mystery"');
    expect(rowsOf(d).find((r) => r.typeRaw === 'Mystery')).toMatchObject({ type: null, bucketId: null });
  });

  it('flags prerequisite text it cannot read and keeps it as written', async () => {
    const d = await draftsOf([listSheet()]).then((x) => x[0] as ImportDraft);
    const odd = d.lists[0]?.entries.find((e) => e.code === 'AA4005');
    expect(odd?.prereq).toMatchObject({ kind: 'unparseable' });
    expect(odd?.prereqRaw).toBe('(AA1001 &');
    expect(d.flags.find((f) => f.code === 'prereq-unparseable')?.message).toContain('(AA1001 &');
  });

  it('flags a column of a table that its header does not cover', async () => {
    const d = await draftOf({}, (c) => {
      c.K17 = 'stray';
    });
    expect(d.flags.find((f) => f.code === 'unmapped-cell')?.message).toContain('stray');
  });

  it('flags a semester with no header row and one with no total', async () => {
    const noHeader = await draftOf({}, (c, at) => {
      // blank the header of the first semester (row 16)
      for (const k of Object.keys(c)) if (/^[A-Z]+16$/.test(k)) delete c[k];
      void at;
    });
    expect(flagCodes(noHeader)).toContain('no-header');
    const noTotal = await draftOf({}, (c, at) => {
      const row = at.y1s1Total.replace(/\D/g, '');
      delete c[at.y1s1Total];
      delete c[`B${row}`]; // the "TOTAL" label
    });
    expect(flagCodes(noTotal)).toContain('no-total');
  });
});

describe('specialisation lists', () => {
  const list = async () => ((await draftsOf([listSheet()]))[0] as ImportDraft);

  it('finds a list by its heading and its table header, tidies the heading, and skips the footnote', async () => {
    const d = await list();
    expect(d.lists.map((l) => [l.name, l.id, l.entries.length])).toEqual([['Alpha Systems', 'alpha-systems', 6], ['Other MPEs', 'other-mpes', 1]]);
    expect(d.notes.flatMap((n) => n.lines.map((l) => l.text))).toContain('Refer to Class Schedule for the latest offerings');
  });

  it('puts a single tick in the right semester and keeps Not offered and TBC', async () => {
    const d = await list();
    const by = (code: string) => d.lists[0]?.entries.find((x) => x.code === code);
    expect(by('AA3000')?.offering).toMatchObject({ s1: 'yes', s2: 'yes' });
    expect(by('AA4001')?.offering).toMatchObject({ s1: 'yes', s2: 'no', raw: { s1: '√', s2: '' } });
    expect(by('AA4002')?.offering).toMatchObject({ s1: 'no', s2: 'yes', raw: { s1: '', s2: '√' } });
    expect(by('AA4003')?.offering).toMatchObject({ s1: 'no', s2: 'no', notOffered: true, raw: { s1: 'Not offered', s2: '' } });
    expect(by('AA4004')?.offering).toMatchObject({ s1: 'tbc', s2: 'tbc' });
    expect(by('AA4004')?.prereq).toMatchObject({ kind: 'tree', root: { kind: 'pending' } });
  });

  it('lifts a "(Only for X)" note out of the prerequisite and records it', async () => {
    const d = await list();
    const e = d.lists[0]?.entries.find((x) => x.code === 'AA4003');
    expect(e?.restrictedTo).toEqual(['TST']);
    expect(e?.prereqRaw).toBe('AA3000 (Only for TST)');
    expect(e?.prereq).toMatchObject({ kind: 'tree', root: { kind: 'module', code: 'AA3000' } });
    expect(flagCodes(d)).toContain('restricted-note');
  });

  it('reads the offering columns whichever columns they are in', async () => {
    const shifted = listSheet();
    const move = (addr: string) => addr.replace(/^([A-Z])/, (c) => String.fromCharCode(c.charCodeAt(0) + 2));
    const cells: SheetSpec['cells'] = {};
    for (const [k, v] of Object.entries(shifted.cells)) cells[move(k)] = v;
    const merges = (shifted.merges ?? []).map((m) => m.split(':').map(move).join(':'));
    const d = (await draftsOf([{ ...shifted, cells, merges }]))[0] as ImportDraft;
    expect(d.lists[0]?.entries.find((x) => x.code === 'AA4001')?.offering).toMatchObject({ s1: 'yes', s2: 'no' });
  });
});

describe('alternatives ("35 / 36")', () => {
  // the CSC pattern: the final project (8 AU) OR three more electives (9 AU), so some totals are two numbers
  const alt = (cells: Record<string, CellSpec>, at: Anchors) => {
    // Year 2 MPE cell is "6 / 7", Year 2 total "13 / 14", TOTAL row MPE "6 / 7", TOTAL AU "37 / 38"; year total and grand total follow
    const y2 = Number(at.summaryY1Core.replace(/\D/g, '')) + 1;
    cells[`D${y2}`] = '6 / 7';
    cells[`I${y2}`] = '13 / 14';
    cells[`D${y2 + 1}`] = '6 / 7';
    cells[`I${y2 + 1}`] = '37 / 38';
    cells[at.year2Total] = '13 / 14';
    cells[at.grandTotal] = '37 / 38';
  };

  it('reads them as alternatives and checks sums along each alternative', async () => {
    const d = await draftOf({}, alt);
    expect(d.summary?.rows[1]?.values.mpe).toMatchObject({ kind: 'alternatives', amounts: [6, 7] });
    expect(d.summary?.totalRow?.values.total).toMatchObject({ kind: 'alternatives', amounts: [37, 38] });
    expect(d.grandTotal?.value).toMatchObject({ kind: 'alternatives', amounts: [37, 38] });
    const sums = d.checks.filter((c) => c.kind === 'summary-sums');
    expect(sums.every((c) => c.ok)).toBe(true);
    expect(sums.map((c) => c.message).join(' ')).toContain('6 / 7');
    // the schedule counts one path (6 AU of MPE in year 2): it must equal one of the alternatives
    expect(d.checks.find((c) => c.kind === 'summary-vs-schedule' && c.message.startsWith('Year 2, MPE'))?.ok).toBe(true);
    expect(d.checks.find((c) => c.kind === 'year-total' && c.message.startsWith('Year 2'))?.ok).toBe(true);
    expect(failed(d)).toEqual([]);
  });

  it('fails when the alternatives do not add up along the same path', async () => {
    const d = await draftOf({}, (c, at) => {
      alt(c, at);
      const y2 = Number(at.summaryY1Core.replace(/\D/g, '')) + 1;
      c[`D${y2 + 1}`] = '6 / 9'; // TOTAL row MPE no longer 6 + (6 / 7)
    });
    expect(d.checks.find((c) => !c.ok && c.kind === 'summary-sums')?.message).toContain('Summary, MPE: the years add up to 6 / 7 but the TOTAL row says 6 / 9');
  });
});

describe('totals that do not add up are reported with where they are', () => {
  it('a semester total', async () => {
    const d = await draftOf({}, (c, at) => {
      c[at.y1s1Total] = { formula: 'SUM(G17:G22)', value: 99 };
    });
    const f = failed(d).find((c) => c.kind === 'semester-total');
    expect(f?.message).toBe('YEAR 1 SEMESTER 1: the modules add up to 12 AU but the TOTAL row says 99.');
    expect(f?.at?.where).toBe(at(d, 'YEAR 1 SEMESTER 1'));
    expect(d.flags.some((x) => x.code === 'check-failed' && x.severity === 'error')).toBe(true);
  });

  it('a year total, and the grand total', async () => {
    const d = await draftOf({}, (c, at) => {
      c[at.year1Total] = 25;
      c[at.grandTotal] = 40;
    });
    expect(failed(d).map((c) => c.message)).toEqual(expect.arrayContaining([
      'Year 1: the semesters add up to 24 AU but the year total says 25.',
      'The year totals add up to 38 AU but the grand total says 40.',
    ]));
  });

  it('a summary cell, a summary total, and the schedule against the summary', async () => {
    const d = await draftOf({}, (c, at) => {
      c[at.summaryY1Core] = 14;
    });
    const msgs = failed(d).map((c) => c.message);
    expect(msgs).toContain('Summary, Core: the years add up to 18 but the TOTAL row says 17.');
    expect(msgs).toContain('Summary, Y1: the buckets add up to 25 but Total AU says 24.');
    expect(msgs).toContain('Year 1, Core: the summary says 14 AU but the schedule has 13 AU.');
  });

  it('the MPE structure against the schedule, and its own total', async () => {
    const d = await draftOf({}, (c, at) => {
      c[at.mpeTotal] = 9;
    });
    expect(failed(d).map((c) => c.message)).toContain('MPE structure: the slots add up to 6 AU but its Total says 9.');
    const e = await draftOf({}, (c) => {
      const k = Object.keys(c).filter((a) => c[a] === 'MPE-2').sort((a, b) => Number(b.replace(/\D/g, '')) - Number(a.replace(/\D/g, '')))[0]; // the structure table's row
      if (k) c[k] = 'MPE-7';
    });
    const msgs = failed(e).map((c) => c.message);
    expect(msgs.some((m) => m.includes('MPE-7') && m.includes('no row of the schedule'))).toBe(true);
    expect(msgs.some((m) => m.includes('MPE-2') && m.includes('does not list it'))).toBe(true);
  });
});

// where the semester total for "YEAR n SEMESTER m" sits, read from the draft itself
function at(d: ImportDraft, heading: string): string | undefined {
  const s = d.semesters.find((x) => `YEAR ${x.year} SEMESTER ${x.semester}` === heading);
  return s?.total?.at.where;
}
