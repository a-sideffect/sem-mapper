import { describe, expect, it } from 'vitest';
import { ProgrammeEditService } from '../src/app/services/ProgrammeEditService';
import { ProgrammeService } from '../src/app/services/ProgrammeService';
import { assembleProgramme } from '../src/domain/import';
import type { Settings } from '../src/domain/model';
import { manualId, manualProblems, manualProgramme, newRecord, type ManualProgrammeInput } from '../src/domain/programme';
import { createDefaultTemplateRegistry } from '../src/domain/requirements';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { listDrafts, scheduleDrafts } from './helpers/draftsOf';

const clock = { now: () => '2026-12-01T00:00:00.000Z' };
const defaults = { ...(ntuCcdsProfile.data.settingsDefaults as object), requirementOverrides: {} } as Settings;
const input = (): ManualProgrammeInput => ({
  name: 'Made Up Studies',
  cohort: 'ay2031',
  buckets: [
    { label: 'Core', requiredAU: 40, kind: 'Core' },
    { label: 'Electives', requiredAU: 20, kind: 'MPE' },
    { label: 'Common Core', requiredAU: 12, kind: 'ICC', group: 'ICC' },
    { label: 'Service', requiredAU: 3, kind: 'ICC', group: 'ICC' },
    { label: 'Free', requiredAU: 10, kind: 'BDE' },
  ],
});

describe('a programme made by hand', () => {
  it('checks the form: a name, a cohort like AY2025, buckets with names and AU', () => {
    expect(manualProblems(input())).toEqual([]);
    expect(manualProblems({ ...input(), name: ' ', cohort: '2025', buckets: [] }).map((p) => p.field)).toEqual(['name', 'cohort', 'buckets']);
    expect(manualProblems({ ...input(), buckets: [{ label: 'A', requiredAU: 1, kind: 'Core' }, { label: 'a', requiredAU: 1, kind: 'Core' }] })[0]?.message).toContain('same name');
    expect(manualProblems({ ...input(), buckets: [{ label: 'A', requiredAU: -1, kind: 'Core' }] })[0]?.message).toContain('0 or more');
  });

  it('builds the buckets (a group over its parts), the type table and a minimum requirement for each', () => {
    const p = manualProgramme(input(), defaults);
    expect(p).toMatchObject({ id: 'made-up-studies-ay2031', cohort: 'AY2031', totalAU: 85, template: [], slots: [] });
    expect(p.buckets.map((b) => [b.id, b.requiredAU, b.children?.map((c) => c.id)])).toEqual([
      ['core', 40, undefined],
      ['electives', 20, undefined],
      ['icc', 15, ['icc.common-core', 'icc.service']],
      ['free', 10, undefined],
    ]);
    expect(p.typeMap.Core).toEqual({ type: 'Core', bucketId: 'core' });
    expect(p.typeMap.MPE).toEqual({ type: 'MPE', bucketId: 'electives' });
    expect(p.typeMap.ICC).toEqual({ type: 'ICC', bucketId: 'icc.common-core' });
    expect(p.typeMap.BDE).toEqual({ type: 'BDE', bucketId: 'free' });
    expect(p.requirements.map((r) => [r.id, r.params])).toEqual([
      ['total', { bucket: '*', n: 85 }],
      ['bucket-core', { bucket: 'core', n: 40 }],
      ['bucket-electives', { bucket: 'electives', n: 20 }],
      ['bucket-icc', { bucket: 'icc', n: 15 }],
      ['bucket-icc.common-core', { bucket: 'icc.common-core', n: 12 }],
      ['bucket-icc.service', { bucket: 'icc.service', n: 3 }],
      ['bucket-free', { bucket: 'free', n: 10 }],
    ]);
    const reg = createDefaultTemplateRegistry();
    for (const r of p.requirements) expect(reg.validate(r), r.id).toEqual([]);
    expect(manualId({ name: 'Made Up Studies', cohort: 'AY2031' })).toBe('made-up-studies-ay2031');
  });
});

describe('the edit service', () => {
  const setup = () => {
    const programmes = new ProgrammeService(new MemoryRepository(clock));
    return { programmes, edits: new ProgrammeEditService(programmes, clock) };
  };
  const stored = async (programmes: ProgrammeService) => {
    const a = assembleProgramme({ drafts: [...(await scheduleDrafts()), ...(await listDrafts())], profile: ntuCcdsProfile });
    await programmes.save(newRecord(a.programme!, a.modules, { fileNames: ['x'], importedAt: null, lastUpdated: '05 Oct 2026' }, null), null);
    return a;
  };

  it('creates a manual programme once, and refuses the same name and cohort again', async () => {
    const { programmes, edits } = setup();
    const r = await edits.createManual(input(), defaults);
    expect(r.versions[0]?.source.fileNames).toEqual(['(made by hand)']);
    expect(await programmes.list()).toEqual(['made-up-studies-ay2031']);
    await expect(edits.createManual(input(), defaults)).rejects.toMatchObject({ message: expect.stringContaining('already stored') });
    await expect(edits.createManual({ ...input(), name: '' }, defaults)).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('saves a requirement edit as a new version, keeping the first, and the bucket minimum follows', async () => {
    const { programmes, edits } = setup();
    const a = await stored(programmes);
    const reqs = a.programme!.requirements.map((r) => (r.id === 'bucket-core' ? { ...r, params: { bucket: 'core', n: 20 } } : r));
    const updated = await edits.saveEdit('te-ay2030', { requirements: reqs });
    expect(updated.versions.map((v) => v.number)).toEqual([1, 2]);
    const v2 = updated.versions[1]!;
    expect(v2.programme.buckets.find((b) => b.id === 'core')?.requiredAU).toBe(20);
    expect(v2.programme.requirements.find((r) => r.id === 'bucket-core')?.params).toEqual({ bucket: 'core', n: 20 });
    expect(updated.versions[0]?.programme.buckets.find((b) => b.id === 'core')?.requiredAU).toBe(17); // v1 untouched
    expect(v2.source.fileNames).toEqual(['(edited in the app)']);
    expect(v2.modules).toEqual(updated.versions[0]?.modules);
  });

  it('refuses a requirement that is not valid for its template, or a repeated id, and saves nothing', async () => {
    const { programmes, edits } = setup();
    const a = await stored(programmes);
    const bad = [...a.programme!.requirements, { id: 'x', template: 'minAU', params: { bucket: '', n: -1 } }];
    await expect(edits.saveEdit('te-ay2030', { requirements: bad })).rejects.toMatchObject({ code: 'bad-request', message: expect.stringContaining('not valid') });
    const dup = [...a.programme!.requirements, a.programme!.requirements[0]!];
    await expect(edits.saveEdit('te-ay2030', { requirements: dup })).rejects.toMatchObject({ message: expect.stringContaining('have the id') });
    expect((await programmes.load('te-ay2030'))?.record.versions).toHaveLength(1);
  });

  it('saves a catalogue edit: an added module, a changed one, and refuses bad codes', async () => {
    const { programmes, edits } = setup();
    const a = await stored(programmes);
    const mods = a.modules.map((m) => (m.code === 'AA1001' ? { ...m, title: 'Intro (edited)', au: 5 } : m));
    mods.push({ ...a.modules[0]!, code: ' zz9001 ', title: 'Added by hand', source: 'manual' });
    const updated = await edits.saveEdit('te-ay2030', { modules: mods });
    const v2 = updated.versions[1]!;
    expect(v2.modules.find((m) => m.code === 'AA1001')).toMatchObject({ title: 'Intro (edited)', au: 5 });
    expect(v2.modules.find((m) => m.code === 'ZZ9001')).toMatchObject({ title: 'Added by hand', source: 'manual' });
    await expect(edits.saveEdit('te-ay2030', { modules: [...mods, { ...mods[0]! }] })).rejects.toMatchObject({ message: expect.stringContaining('twice') });
    await expect(edits.saveEdit('te-ay2030', { modules: [{ ...mods[0]!, code: '' }] })).rejects.toMatchObject({ message: expect.stringContaining('needs a code') });
    await expect(edits.saveEdit('te-ay2030', { modules: [{ ...mods[0]!, au: -1 }] })).rejects.toMatchObject({ message: expect.stringContaining('0 or more') });
    await expect(edits.saveEdit('nope', { modules: [] })).rejects.toMatchObject({ code: 'not-found' });
  });
});
