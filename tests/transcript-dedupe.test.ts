import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { checkRows, defaultTargets, type TranscriptEntry } from '../src/app/import/transcriptCommit';
import { parseTranscriptText } from '../src/app/import/transcriptParser';
import type { LoadedPlan } from '../src/app/services/PlanService';
import { removeTerm } from '../src/domain/plan/planEdit';

const settings = syntheticProgramme.defaults;
const clock = { now: () => '2026-03-04T05:06:07.000Z' };
const setup = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });

// A transcript shaped like an NTU PDF's text: a summary line after each semester, a page footer and header in the middle, an
// end-of-results notice at the end, and a course title wrapped over two lines. (The name and matric number are made up.)
const TRANSCRIPT = [
  'NANYANG TECHNOLOGICAL UNIVERSITY',
  'EXAMINATION RESULTS',
  'NAME OF STUDENT : A STUDENT',
  'MATRIC NO : U0000000X',
  'PROGRAMME :',
  'SAMPLE PROGRAMME (SYNTHETIC ENGINEERING) YEAR OF STUDY 2',
  'COURSE CODE COURSE TITLE AU GRADE GRADE POINT',
  'Academic Year 2025-26 Semester 1',
  'QA1003 MODULE QA1003 3.0 A 5.00',
  'QA1004 MODULE QA1004 4.0 B+ 4.00',
  'QA1005 MODULE QA1005 3.0 B 3.50',
  'No. of Academic Units Earned : 10 Cumulative Grade Point Average : 4.20',
  'Academic Year 2025-26 Semester 2',
  'QA1006 MODULE QA1006 3.0 A- 4.50',
  'QA1007 MODULE QA1007 3.0 B 3.50',
  'No. of Academic Units Earned : 6 Cumulative Grade Point Average : 4.00',
  'TOTAL ACADEMIC UNITS EARNED : 16',
  'Page 1 of 2',
  'NANYANG TECHNOLOGICAL UNIVERSITY',
  'EXAMINATION RESULTS',
  'NAME OF STUDENT : A STUDENT',
  'MATRIC NO : U0000000X',
  'PROGRAMME :',
  'SAMPLE PROGRAMME (SYNTHETIC ENGINEERING) YEAR OF STUDY 2',
  'QA2000 SAMPLE MODULE',
  'FOR 3.0 C+ 2.50',
  'WRAPPING No. of Academic Units Earned : 3 Cumulative Grade Point Average : 2.79',
  'TOTAL ACADEMIC UNITS EARNED : 19',
  'XXX END OF RESULTS XXX',
  'A COMPLETE TRANSCRIPT WILL BE ISSUED UPON CONFERMENT OF DEGREE.',
  'Print date : 3 JUNE 2026 This is a computer generated document and no signature is required. Page 2 of 2',
].join('\n');

const allRows = (text: string) => parseTranscriptText(text).flatMap((g) => g.rows);

describe('the parser stops at the end of the module table', () => {
  it('the last module does not swallow the footer, the page header or the end-of-results notice', () => {
    const rows = allRows(TRANSCRIPT);
    const last = rows.find((r) => r.code === 'QA2000')!;
    expect(last.name).toBe('SAMPLE MODULE FOR WRAPPING');
    expect(last).toMatchObject({ au: '3.0', grade: 'C+' });
    expect(last.name).not.toMatch(/Academic Units|Cumulative|TRANSCRIPT|NANYANG|MATRIC|Page|computer generated/i);
  });

  it('the summary line after a semester does not end up in that semester\'s last module', () => {
    const groups = parseTranscriptText(TRANSCRIPT);
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.code)])).toEqual([
      ['Academic Year 2025-26 Semester 1', ['QA1003', 'QA1004', 'QA1005']],
      ['Academic Year 2025-26 Semester 2', ['QA1006', 'QA1007', 'QA2000']], // page 2 carries on in semester 2
    ]);
    expect(groups[0]!.rows.map((r) => r.name)).toEqual(['MODULE QA1003', 'MODULE QA1004', 'MODULE QA1005']);
    expect(groups[1]!.rows.map((r) => r.name)).toEqual(['MODULE QA1006', 'MODULE QA1007', 'SAMPLE MODULE FOR WRAPPING']);
  });

  it('the page header is not read as a semester heading, even though it mentions a year', () => {
    const labels = parseTranscriptText(TRANSCRIPT).map((g) => g.label);
    expect(labels.some((l) => /YEAR OF STUDY|PROGRAMME/i.test(l))).toBe(false);
  });

  it('cuts the furniture off in the middle of a line, keeping what came before it', () => {
    const g = parseTranscriptText(['Semester 1', 'QA1005 SAMPLE', '3.0 B 3.50 LOGIC No. of Academic Units Earned : 3 Cumulative Grade Point Average : 3.50'].join('\n'));
    expect(g[0]!.rows[0]).toMatchObject({ code: 'QA1005', name: 'SAMPLE LOGIC', au: '3.0', grade: 'B' });
  });

  it('a transcript with no furniture parses exactly as before', () => {
    const g = parseTranscriptText('Year 1 Semester 1\nQA1003 PROGRAMMING 3.0 A 5.00\nQA1004 ALGEBRA 4.0 B+ 4.00');
    expect(g[0]!.rows.map((r) => [r.code, r.name, r.au, r.grade])).toEqual([['QA1003', 'PROGRAMMING', '3.0', 'A'], ['QA1004', 'ALGEBRA', '4.0', 'B+']]);
  });
});

/** Parse, choose the default targets, and import. */
async function importText(s: ReturnType<typeof setup>, cur: LoadedPlan | null, text: string) {
  const groups = await s.imports.parseTranscript(text);
  const targets = s.imports.defaultTranscriptTargets(cur, groups);
  const entries: TranscriptEntry[] = groups.map((g, i) => ({ rows: g.rows, target: targets[i]! }));
  return { ...(await s.imports.commitTranscript(cur, entries)), entries };
}
const codes = (p: LoadedPlan['plan']) => p.terms.flatMap((t) => t.modules.map((m) => `${t.label}/${m.code}`));

describe('duplicates are replaced, never added twice', () => {
  it('uploading the same transcript again changes nothing and double counts nothing', async () => {
    const s = setup();
    const first = await importText(s, null, TRANSCRIPT);
    const cgpa1 = s.gpa.summarize(first.saved.plan, settings).cgpa;
    expect(first.result).toMatchObject({ imported: 6, replaced: 0 });
    const second = await importText(s, first.saved, TRANSCRIPT);
    expect(second.result).toMatchObject({ imported: 6, replaced: 6, createdTerms: 0 });
    expect(codes(second.saved.plan)).toEqual(codes(first.saved.plan));
    expect(second.saved.plan.terms).toHaveLength(2);
    expect(s.gpa.summarize(second.saved.plan, settings)).toMatchObject({ cgpa: cgpa1, overall: first.result.plan ? s.gpa.summarize(first.saved.plan, settings).overall : undefined });
  });

  it('after deleting one semester, re-uploading the whole transcript brings it back and leaves the others alone', async () => {
    const s = setup();
    const first = await importText(s, null, TRANSCRIPT);
    const sem1 = first.saved.plan.terms.find((t) => t.label === 'Academic Year 2025-26 Semester 1')!;
    const without = await s.plans.save(removeTerm(first.saved.plan, sem1.id), first.saved.revision);
    expect(without.plan.terms).toHaveLength(1);
    const again = await importText(s, without, TRANSCRIPT);
    expect(again.result.replaced).toBe(3); // the three modules of semester 2 were already there
    expect(again.saved.plan.terms.flatMap((t) => t.modules)).toHaveLength(6); // not 9
    expect(new Set(codes(again.saved.plan)).size).toBe(6);
    expect(again.saved.plan.terms.map((t) => t.label).sort()).toEqual(['Academic Year 2025-26 Semester 1', 'Academic Year 2025-26 Semester 2']);
  });

  it('recognises a semester by its modules when the term has been renamed', async () => {
    const s = setup();
    const first = await importText(s, null, TRANSCRIPT);
    const renamed = await s.planner.renameTerm(first.saved, first.saved.plan.terms[0]!.id, 'My first semester');
    const again = await importText(s, renamed, TRANSCRIPT);
    expect(again.saved.plan.terms).toHaveLength(2); // no third semester
    expect(again.result.replaced).toBe(6);
    expect(again.saved.plan.terms.flatMap((t) => t.modules)).toHaveLength(6);
  });

  it('importing into a plan built from the schedule turns the planned modules into completed ones (no copies)', async () => {
    const s = setup();
    const tpl = (await s.planner.applyTemplate(null)).saved;
    const before = tpl.plan.terms.flatMap((t) => t.modules).length;
    const out = await importText(s, tpl, 'Academic Year 2025-26 Semester 1\nQA1003 INTRO 3.0 A 5.00\nQA1004 ALGEBRA 4.0 B+ 4.00\nQA1005 MODULE QA1005 3.0 B 3.50\nQA1013 PHYSICS 2.0 A 5.00\nQC1001 ENGINEERS 2.0 A- 4.50\nCC0903 ETHICS 2.0 B 3.50\nCC0915 HEALTH 2.0 B+ 4.00');
    expect(out.result).toMatchObject({ replaced: 7, createdTerms: 0 });
    expect(out.saved.plan.terms.flatMap((t) => t.modules)).toHaveLength(before); // same number of modules
    const y1s1 = out.saved.plan.terms.find((t) => t.slot === 'Y1S1')!;
    expect(y1s1.modules.every((m) => m.status === 'completed' && m.grade)).toBe(true);
  });

  it('a replaced module keeps its id, so a bucket choice or pin on it survives', async () => {
    const s = setup();
    const first = await importText(s, null, 'Semester 1\nQA4000 MODULE QA4000 3.0 B 3.50');
    const id = first.saved.plan.terms[0]!.modules[0]!.id;
    const pinned = await s.audit.setSpecialisation(await s.audit.setBucket(first.saved, id, 'bde'), id, 'ai');
    const again = await importText(s, pinned, 'Semester 1\nQA4000 MODULE QA4000 3.0 A 5.00');
    const m = again.saved.plan.terms[0]!.modules[0]!;
    expect(m.id).toBe(id);
    expect(m.grade).toBe('A'); // the new grade
    expect(again.saved.plan.bucketOverrides).toEqual({ [id]: 'bde' });
    expect(again.saved.plan.specialisationOverrides).toEqual({ [id]: 'ai' });
  });

  it('repeated rows in one upload: the last one wins and it is counted once', async () => {
    const s = setup();
    const out = await importText(s, null, 'Semester 1\nQA1003 PROGRAMMING 3.0 C 2.00\nQA1003 PROGRAMMING 3.0 A 5.00\nQA1004 ALGEBRA 4.0 B 3.50');
    expect(out.result).toMatchObject({ imported: 3, replaced: 0, repeatedInUpload: 1 });
    const mods = out.saved.plan.terms[0]!.modules;
    expect(mods.map((m) => [m.code, m.grade])).toEqual([['QA1003', 'A'], ['QA1004', 'B']]);
  });
});

describe('a module in another semester is a retake, not a duplicate', () => {
  it('is added, not replaced, and flagged as a retake', async () => {
    const s = setup();
    const first = await importText(s, null, 'Year 1 Semester 1\nQA1003 PROGRAMMING 3.0 F 0.00\nQA1004 ALGEBRA 4.0 B 3.50');
    const groups = await s.imports.parseTranscript('Year 1 Semester 2\nQA1003 PROGRAMMING 3.0 C 2.00\nQA1006 ARCHITECTURE 3.0 B 3.50\nQA1007 DSA 3.0 B 3.50\nQA1008 C++ 3.0 A 5.00');
    const targets = s.imports.defaultTranscriptTargets(first.saved, groups);
    expect(targets[0]).toMatchObject({ kind: 'slot', slot: 'Y1S2' }); // one shared code out of four is not enough to treat it as the same semester
    const entries = groups.map((g, i) => ({ rows: g.rows, target: targets[i]! }));
    const check = s.imports.checkTranscript(first.saved, entries)[0]!;
    expect(check[0]).toMatchObject({ state: 'new', elsewhere: 'Year 1 Semester 1' });
    expect(check.slice(1).every((c) => c.state === 'new' && !c.elsewhere)).toBe(true);
    const out = await s.imports.commitTranscript(first.saved, entries);
    expect(out.result.replaced).toBe(0);
    expect(codes(out.saved.plan).filter((c) => c.endsWith('/QA1003'))).toHaveLength(2);
    expect(s.gpa.summarize(out.saved.plan, settings).retakes.retakeIds.size).toBe(1);
  });
});

describe('the checker tells the review screen what each row will do', () => {
  it('says new, replace (with what it replaces), and repeated, before anything is saved', async () => {
    const s = setup();
    const first = await importText(s, null, 'Semester 1\nQA1003 PROGRAMMING 3.0 A 5.00');
    const planned = await s.planner.addModule(first.saved, first.saved.plan.terms[0]!.id, { code: 'QA1004', title: 'x', au: 4, type: 'Core', gradingType: 'letter', status: 'planned' });
    const groups = parseTranscriptText('Semester 1\nQA1003 PROGRAMMING 3.0 A 5.00\nQA1004 ALGEBRA 4.0 B 3.50\nQA1005 LOGIC 3.0 B 3.50\nQA1005 LOGIC 3.0 A 5.00');
    const targets = defaultTargets(planned.plan, groups);
    const entries = groups.map((g, i) => ({ rows: g.rows, target: targets[i]! }));
    const before = JSON.stringify(planned.plan);
    const check = checkRows(planned.plan, entries)[0]!;
    expect(check.map((c) => [c.state, c.replacesStatus ?? null])).toEqual([['replace', 'completed'], ['replace', 'planned'], ['repeated', null], ['new', null]]);
    expect(JSON.stringify(planned.plan)).toBe(before); // checking changes nothing
  });

  it('ignores unticked rows and rows without a code', () => {
    const groups = parseTranscriptText('Semester 1\nQA1003 PROGRAMMING 3.0 A 5.00');
    const rows = [{ ...groups[0]!.rows[0]!, include: false }, { ...groups[0]!.rows[0]!, id: 'x', code: '' }];
    const out = checkRows(null, [{ rows, target: { kind: 'slot', slot: 'Y1S1', label: 'Semester 1' } }]);
    expect(out[0]!.map((c) => c.state)).toEqual(['new', 'new']);
  });
});
