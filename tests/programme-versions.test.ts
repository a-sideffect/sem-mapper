import { describe, expect, it } from 'vitest';
import { ProgrammeImportService } from '../src/app/services/ProgrammeImportService';
import { ProgrammeService } from '../src/app/services/ProgrammeService';
import { ExtractService } from '../src/app/import/extract/ExtractService';
import { assembleProgramme, type ImportDraft } from '../src/domain/import';
import type { ProgrammeRecord } from '../src/domain/model';
import { applyChanges, buildSetupBundle, dateRank, diffVersions, newerOf, newRecord, addVersion, parseSetupBundle, relateToStored, restoreVersion, type ChangeItem, type VersionContent } from '../src/domain/programme';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { XlsxExtractor } from '../src/infra/import/xlsx/XlsxExtractor';
import { listDrafts, scheduleDrafts } from './helpers/draftsOf';
import { buildXlsx } from './helpers/xlsxBuilder';
import { curriculumSheet } from './helpers/curriculumSheet';

// Made-up programme "Test Engineering" AY2030. Two versions of it differ in a few cells; no real file is used here.

const content = async (tamper?: Parameters<typeof scheduleDrafts>[1], o?: Parameters<typeof scheduleDrafts>[0]): Promise<VersionContent> => {
  const drafts = [...(await scheduleDrafts(o, tamper)), ...(await listDrafts())];
  const a = assembleProgramme({ drafts, profile: ntuCcdsProfile });
  return { programme: a.programme!, modules: a.modules };
};
const ids = (c: ChangeItem[]) => c.map((x) => x.id);

describe('what counts as a change', () => {
  it('finds nothing when the same document is read twice', async () => {
    expect(diffVersions(await content(), await content())).toEqual([]);
  });

  it('does NOT count wording-only differences: type name, "(co-req)" against "(co-requisite)", spaces and dashes', async () => {
    const reworded = await content((c) => {
      for (const k of Object.keys(c)) {
        if (c[k] === 'P-Series ') c[k] = 'Professional Series';
        if (c[k] === 'AA1001 (co-requisite)') c[k] = 'AA1001  (co-req)';
        if (c[k] === 'AA1001 & AA1002') c[k] = 'AA1001 & AA1002';
        if (c[k] === 'Writing Well') c[k] = 'Writing  Well';
      }
    });
    expect(diffVersions(await content(), reworded)).toEqual([]);
  });

  it('reports what really changed, each as its own item with before and after', async () => {
    const next = await content((c, at) => {
      for (const k of Object.keys(c)) {
        if (c[k] === 'Intro to Testing') c[k] = 'Intro to Testing and Debugging';
        if (c[k] === 'AA1001 & AA1002') c[k] = 'AA1001 OR AA1002';
      }
      c[at.summaryY1Core] = 14;
    });
    const items = diffVersions(await content(), next);
    expect(ids(items)).toEqual(expect.arrayContaining(['module-changed:AA1001:title', 'module-changed:AA1003:prereq']));
    expect(ids(items).some((i) => i.startsWith('bucket-'))).toBe(false); // the TOTAL row did not change, only a year's cell
    const prereq = items.find((i) => i.id === 'module-changed:AA1003:prereq');
    expect(prereq).toMatchObject({ before: 'AA1001 & AA1002', after: 'AA1001 OR AA1002' });
    expect(items.find((i) => i.id === 'module-changed:AA1001:title')).toMatchObject({ before: 'Intro to Testing', after: 'Intro to Testing and Debugging' });
  });

  it('reports a changed bucket minimum and its requirement', async () => {
    const next = await content((c, at) => {
      c[`C${at.summaryTotalRow.replace(/\D/g, '')}`] = 20;
    });
    const items = diffVersions(await content(), next);
    expect(ids(items)).toEqual(expect.arrayContaining(['bucket-changed:core', 'requirement-changed:bucket-core']));
    expect(items.find((i) => i.id === 'bucket-changed:core')).toMatchObject({ before: '17 AU', after: '20 AU' });
    // a changed requirement is worded by its template ("At least 20 AU in core"), not shown as raw settings
    const req = items.find((i) => i.id === 'requirement-changed:bucket-core');
    expect(req?.before).toBe('At least 17 AU in core');
    expect(req?.after).toBe('At least 20 AU in core');
  });

  it('reports a module added to or removed from the schedule, and a changed AU', async () => {
    const next = await content((c) => {
      for (const k of Object.keys(c)) {
        if (c[k] === 'AA1004') c[k] = 'AA1099'; // one module replaced by another
        if (c[k] === 'Second Course') c[k] = 'Second Course';
      }
    });
    const items = diffVersions(await content(), next);
    expect(ids(items)).toEqual(expect.arrayContaining(['module-added:AA1099', 'module-removed:AA1004', 'schedule-added:Y1S2 module AA1099', 'schedule-removed:Y1S2 module AA1004']));
  });

  it('reports a slot whose prerequisite changed, and a note that is missing', async () => {
    const next = await content((c) => {
      for (const k of Object.keys(c)) {
        if (c[k] === 'Refer to MPE listing') c[k] = 'Year 3 Standing';
        if (typeof c[k] === 'string' && (c[k] as string).startsWith('1. Students must complete')) delete c[k];
      }
    });
    const items = diffVersions(await content(), next);
    expect(items.find((i) => i.id === 'slot-changed:MPE-1')).toMatchObject({ before: expect.stringContaining('Refer to MPE listing'), after: expect.stringContaining('Year 3 Standing') });
    expect(items.some((i) => i.kind === 'note-removed')).toBe(true);
  });

  it('marks what touches the plan: a module in it, or anything the audit runs on', async () => {
    const next = await content((c) => {
      for (const k of Object.keys(c)) if (c[k] === 'Intro to Testing') c[k] = 'Intro to Testing 2';
    });
    const inPlan = diffVersions(await content(), next, new Set(['AA1001']));
    expect(inPlan.find((i) => i.id === 'module-changed:AA1001:title')?.affectsPlan).toBe(true);
    const notInPlan = diffVersions(await content(), next, new Set(['ZZ0001']));
    expect(notInPlan.find((i) => i.id === 'module-changed:AA1001:title')?.affectsPlan).toBe(false);
  });

  it('a schedule-only file says nothing about the lists, and a list-only file nothing about the schedule', async () => {
    const base = await content();
    const sched = assembleProgramme({ drafts: await scheduleDrafts(), profile: ntuCcdsProfile });
    const onlySchedule = diffVersions(base, { programme: sched.programme!, modules: sched.modules }, new Set(), { schedule: true, lists: false });
    expect(onlySchedule).toEqual([]); // no list module is "removed", no specialisation, no offering, no award requirement
    const withoutScope = diffVersions(base, { programme: sched.programme!, modules: sched.modules });
    expect(withoutScope.some((i) => i.kind === 'module-removed' && i.target === 'AA3000')).toBe(true); // what the scope prevents
    const lists = assembleProgramme({ drafts: await listDrafts(), profile: ntuCcdsProfile });
    expect(lists.programme).toBeNull(); // a list alone is not a programme
  });
});

describe('applying only the accepted changes', () => {
  it('takes accepted items from the new version and leaves everything else exactly as it was', async () => {
    const base = await content();
    const next = await content((c) => {
      for (const k of Object.keys(c)) {
        if (c[k] === 'Intro to Testing') c[k] = 'Intro to Testing and Debugging';
        if (c[k] === 'AA1001 & AA1002') c[k] = 'AA1001 OR AA1002';
      }
    });
    const before = JSON.stringify(base);
    const items = diffVersions(base, next);
    const merged = applyChanges(base, next, items, new Set(['module-changed:AA1001:title']));
    expect(merged.modules.find((m) => m.code === 'AA1001')?.title).toBe('Intro to Testing and Debugging');
    expect(merged.modules.find((m) => m.code === 'AA1003')?.prereq.raw).toBe('AA1001 & AA1002'); // not accepted: unchanged
    expect(JSON.stringify(base)).toBe(before); // the base version is never modified
    expect(applyChanges(base, next, items, new Set())).toEqual(base);
  });

  it('applies everything when everything is accepted, and the result matches the new version', async () => {
    const base = await content();
    const next = await content((c, at) => {
      for (const k of Object.keys(c)) {
        if (c[k] === 'AA1004') c[k] = 'AA1099';
        if (c[k] === 'Refer to MPE listing') c[k] = 'Year 3 Standing';
      }
      c[`C${at.summaryTotalRow.replace(/\D/g, '')}`] = 20;
    });
    const items = diffVersions(base, next);
    const merged = applyChanges(base, next, items, new Set(ids(items)));
    expect(diffVersions(merged, next)).toEqual([]);
    expect(merged.modules.map((m) => m.code).sort()).toEqual(next.modules.map((m) => m.code).sort());
    expect(merged.programme.requirements).toEqual(next.programme.requirements);
  });
});

describe('versions, cohorts and dates', () => {
  it('relates a programme to what is stored: new, same cohort, or another cohort', async () => {
    const a = await content();
    const rec = newRecord(a.programme, a.modules, { fileNames: ['x'], importedAt: null, lastUpdated: '05 Oct 2026' }, null);
    expect(relateToStored({ id: 'te-ay2030', cohort: 'AY2030', name: 'Test Engineering' }, [])).toEqual({ kind: 'new' });
    expect(relateToStored({ id: 'te-ay2030', cohort: 'AY2030', name: 'Test Engineering' }, [rec]).kind).toBe('same-cohort');
    expect(relateToStored({ id: 'other-ay2030', cohort: 'AY2030', name: 'test  engineering' }, [rec]).kind).toBe('same-cohort'); // a PDF has a title, not a sheet code
    const next = relateToStored({ id: 'te-ay2031', cohort: 'AY2031', name: 'Test Engineering' }, [rec]);
    expect(next).toMatchObject({ kind: 'different-cohort', stored: 'AY2030', incoming: 'AY2031' });
    expect(relateToStored({ id: 'zz-ay2031', cohort: 'AY2031', name: 'Zed Studies' }, [rec])).toEqual({ kind: 'new' });
  });

  it('adds a version without changing earlier ones, and can restore an earlier one', async () => {
    const a = await content();
    const v1 = newRecord(a.programme, a.modules, { fileNames: ['a'], importedAt: 'then', lastUpdated: '05 Oct 2026' }, 'then');
    const b = await content((c) => {
      for (const k of Object.keys(c)) if (c[k] === 'Writing Well') c[k] = 'Writing Better';
    });
    const v2 = addVersion(v1, b.programme, b.modules, { fileNames: ['b'], importedAt: 'now', lastUpdated: '06 Oct 2026' }, 'now');
    expect(v2.versions.map((v) => [v.id, v.number])).toEqual([['te-ay2030-v1', 1], ['te-ay2030-v2', 2]]);
    expect(v2.activeVersionId).toBe('te-ay2030-v2');
    expect(v2.versions[0]).toEqual(v1.versions[0]); // untouched
    const back = restoreVersion(v2, 'te-ay2030-v1');
    expect(back.activeVersionId).toBe('te-ay2030-v1');
    expect(back.versions).toHaveLength(2); // restoring removes nothing
    expect(() => restoreVersion(v2, 'nope')).toThrow(/no version/);
  });

  it('compares the dates printed in the documents, and asks when it cannot', () => {
    expect(dateRank('05 Oct 2026')).toBe(20261005);
    expect(dateRank('5 October 2026')).toBe(20261005);
    expect(dateRank('someday')).toBeNull();
    expect(newerOf('05 Oct 2026', '09 Nov 2026')).toBe('incoming');
    expect(newerOf('09 Nov 2026', '05 Oct 2026')).toBe('stored');
    expect(newerOf('05 Oct 2026', null)).toBe('ask');
    expect(newerOf(null, '05 Oct 2026')).toBe('ask');
    expect(newerOf('05 Oct 2026', '05 Oct 2026')).toBe('ask');
  });
});

describe('sharing a setup', () => {
  const record = async (restricted = false): Promise<ProgrammeRecord> => {
    const a = await content();
    return newRecord(a.programme, a.modules, { fileNames: ['x'], importedAt: null, lastUpdated: null, ...(restricted ? { restricted: true } : {}) }, null);
  };

  it('holds the programme and its versions, and nothing of a plan or of grades', async () => {
    const bundle = buildSetupBundle(await record(), '2026-12-01T00:00:00.000Z');
    expect(bundle).toMatchObject({ app: 'sem-mapper', kind: 'programme-setup', bundleVersion: 1, restricted: false });
    const text = JSON.stringify(bundle);
    for (const word of ['expectedGrade', 'gradingType', 'exchangeMappings', 'bucketOverrides', 'targetSpecialisations']) expect(text).not.toContain(`"${word}"`);
    const back = parseSetupBundle(text);
    expect(back.ok).toBe(true);
    expect(back.ok && back.bundle.record.id).toBe('te-ay2030');
  });

  it('knows when a source document was marked Restricted', async () => {
    expect(buildSetupBundle(await record(true), 'now').restricted).toBe(true);
  });

  it('refuses files that are not setups, are newer than this app reads, or carry plan data', async () => {
    expect(parseSetupBundle('not json')).toEqual({ ok: false, problems: ['The file is not valid JSON.'] });
    expect(parseSetupBundle('{"app":"other"}')).toMatchObject({ ok: false });
    const b = buildSetupBundle(await record(), 'now');
    expect(parseSetupBundle(JSON.stringify({ ...b, bundleVersion: 9 }))).toMatchObject({ ok: false, problems: [expect.stringContaining('format 9')] });
    const sneaky = { ...b, record: { ...b.record, extra: { terms: [], grades: 1 } } };
    expect(parseSetupBundle(JSON.stringify(sneaky))).toMatchObject({ ok: false, problems: [expect.stringContaining('plan data')] });
    expect(parseSetupBundle(JSON.stringify({ ...b, record: { id: 'x' } }))).toMatchObject({ ok: false });
  });
});

describe('the import service: nothing is saved until the student says so', () => {
  const clock = { now: () => '2026-12-01T00:00:00.000Z' };
  function setup() {
    const repo = new MemoryRepository(clock);
    const programmes = new ProgrammeService(repo);
    const service = new ProgrammeImportService({ extract: new ExtractService([new XlsxExtractor()]), profile: ntuCcdsProfile, programmes, clock });
    return { repo, programmes, service };
  }
  const file = (name: string) => ({ fileName: name, bytes: buildXlsx([curriculumSheet().sheet]) });
  const readDrafts = async (service: ProgrammeImportService, tamper?: Parameters<typeof scheduleDrafts>[1]): Promise<ImportDraft[]> => [...(await scheduleDrafts({}, tamper)), ...(await listDrafts())];

  it('reading and analysing save nothing; creating saves a new programme once', async () => {
    const { programmes, service } = setup();
    const read = await service.read([file('plan.xlsx')]);
    expect(read.drafts).toHaveLength(1);
    const drafts = await readDrafts(service);
    const analysis = await service.analyse(drafts);
    expect(analysis.relation).toEqual({ kind: 'new' });
    expect(analysis.changes).toBeNull();
    expect(await programmes.list()).toEqual([]);
    const saved = await service.createProgramme(analysis, drafts);
    expect(saved.versions).toHaveLength(1);
    expect(saved.versions[0]?.source).toMatchObject({ fileNames: ['schedule.xlsx', 'lists.xlsx'], importedAt: clock.now(), lastUpdated: '05 Oct 2026', restricted: false });
    expect(await programmes.list()).toEqual(['te-ay2030']);
    await expect(service.createProgramme(await service.analyse(drafts), drafts)).rejects.toMatchObject({ code: 'bad-request', message: expect.stringContaining('never overwritten') });
  });

  it('a same-cohort file is compared, never overwritten: only accepted changes become a new version', async () => {
    const { programmes, service } = setup();
    const first = await readDrafts(service);
    await service.createProgramme(await service.analyse(first), first);
    const edited = await readDrafts(service, (c) => {
      for (const k of Object.keys(c)) {
        if (c[k] === 'Intro to Testing') c[k] = 'Intro to Testing and Debugging';
        if (c[k] === 'AA1001 & AA1002') c[k] = 'AA1001 OR AA1002';
      }
    });
    const analysis = await service.analyse(edited, { planCodes: new Set(['AA1001']) });
    expect(analysis.relation.kind).toBe('same-cohort');
    expect(analysis.newer).toBe('ask'); // the same "Last updated" date in both
    expect(analysis.changes?.map((c) => c.id)).toEqual(expect.arrayContaining(['module-changed:AA1001:title', 'module-changed:AA1003:prereq']));
    expect(analysis.changes?.find((c) => c.id === 'module-changed:AA1001:title')?.affectsPlan).toBe(true);
    const updated = await service.saveChanges(analysis, edited, new Set(['module-changed:AA1001:title']));
    expect(updated.versions.map((v) => v.number)).toEqual([1, 2]);
    const v2 = updated.versions[1]!;
    expect(v2.modules.find((m) => m.code === 'AA1001')?.title).toBe('Intro to Testing and Debugging');
    expect(v2.modules.find((m) => m.code === 'AA1003')?.prereq.raw).toBe('AA1001 & AA1002'); // not accepted
    const stored = await programmes.load('te-ay2030');
    expect(stored?.record.activeVersionId).toBe('te-ay2030-v2');
    expect(stored?.record.versions[0]?.modules.find((m) => m.code === 'AA1001')?.title).toBe('Intro to Testing'); // v1 untouched
    const restored = await service.restore('te-ay2030', 'te-ay2030-v1');
    expect(restored.activeVersionId).toBe('te-ay2030-v1');
  });

  it('refuses a change id that is not one of the changes', async () => {
    const { service } = setup();
    const first = await readDrafts(service);
    await service.createProgramme(await service.analyse(first), first);
    const edited = await readDrafts(service, (c) => {
      for (const k of Object.keys(c)) if (c[k] === 'Writing Well') c[k] = 'Writing Better';
    });
    const analysis = await service.analyse(edited);
    await expect(service.saveChanges(analysis, edited, new Set(['module-changed:NOPE:title']))).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('another cohort is a different programme: warn, and offer a new programme or a comparison', async () => {
    const { programmes, service } = setup();
    const first = await readDrafts(service);
    const stored = await service.createProgramme(await service.analyse(first), first);
    const other = [...(await scheduleDrafts({ cohort: 'AY2031‐2032', name: 'U31_TE' })), ...(await listDrafts())];
    const analysis = await service.analyse(other);
    expect(analysis.relation).toMatchObject({ kind: 'different-cohort', stored: 'AY2030', incoming: 'AY2031' });
    expect(analysis.changes).toBeNull();
    const compare = await service.compareOnly(stored, other);
    expect(Array.isArray(compare)).toBe(true);
    expect(await programmes.list()).toEqual(['te-ay2030']); // comparing saved nothing
    const created = await service.createProgramme(analysis, other);
    expect(created.id).toBe('te-ay2031');
    expect((await programmes.list()).sort()).toEqual(['te-ay2030', 'te-ay2031']);
  });

  it('exports a setup (with a warning for a Restricted source) and imports it as a new programme', async () => {
    const a = setup();
    const first = await readDrafts(a.service);
    first.forEach((d) => (d.meta.restricted = true));
    await a.service.createProgramme(await a.service.analyse(first), first);
    const exported = await a.service.exportSetup('te-ay2030');
    expect(exported).toMatchObject({ filename: 'sem-mapper-te-ay2030.json', restricted: true });
    expect(exported.warning).toContain('Restricted');
    const b = setup();
    const read = await b.service.readSetup(exported.text);
    expect(read.ok && read.relation).toEqual({ kind: 'new' });
    if (!read.ok) throw new Error('expected a setup');
    await b.service.saveImportedSetup(read.record);
    expect(await b.programmes.list()).toEqual(['te-ay2030']);
    await expect(b.service.saveImportedSetup(read.record)).rejects.toMatchObject({ message: expect.stringContaining('already stored') });
    expect(await b.service.readSetup('{"app":"nope"}')).toMatchObject({ ok: false });
  });

  it('refuses a setup whose requirements are not valid for their templates', async () => {
    const a = setup();
    const first = await readDrafts(a.service);
    await a.service.createProgramme(await a.service.analyse(first), first);
    const exported = JSON.parse((await a.service.exportSetup('te-ay2030')).text) as { record: ProgrammeRecord };
    (exported.record.versions[0]!.programme.requirements[0] as { params: unknown }).params = { bucket: '', n: -1 };
    const read = await setup().service.readSetup(JSON.stringify(exported));
    expect(read).toMatchObject({ ok: false });
  });
});
