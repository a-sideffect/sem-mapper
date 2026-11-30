import { describe, expect, it } from 'vitest';
import { ProgrammeService } from '../src/app/services/ProgrammeService';
import { builtInCatalogueFile, builtInProgramme, builtInRecord } from '../src/infra/builtin/ce2025';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { PROGRAMME_SCHEMA_VERSION, type ProgrammeRecord } from '../src/domain/model';
import { activeVersion, recordProblems } from '../src/domain/programme';
import { createDefaultTemplateRegistry } from '../src/domain/requirements';

const clock = { now: () => '2026-11-30T00:00:00.000Z' };
const newRepo = () => new MemoryRepository(clock);

/** A made-up programme record, not derived from any curriculum file. */
function synthetic(id: string, cohort = 'AY2030'): ProgrammeRecord {
  const programme = { ...builtInProgramme, id, name: 'Synthetic', cohort };
  return {
    id,
    name: 'Synthetic',
    cohort,
    activeVersionId: `${id}-v1`,
    versions: [{ id: `${id}-v1`, number: 1, createdAt: null, source: { fileNames: ['x.xlsx'], importedAt: null, lastUpdated: null }, programme, modules: [] }],
  };
}

describe('v1 data wrapped as a v2 programme record', () => {
  it('has one version that is the active one, at schema 2', () => {
    expect(builtInRecord.versions).toHaveLength(1);
    expect(activeVersion(builtInRecord)?.programme).toBe(builtInProgramme);
    expect(builtInProgramme.schemaVersion).toBe(PROGRAMME_SCHEMA_VERSION);
    expect(builtInRecord.versions[0]?.source).toEqual({ fileNames: builtInProgramme.source.files, importedAt: null, lastUpdated: builtInProgramme.source.lastUpdated });
    expect(builtInRecord.versions[0]?.modules).toEqual(builtInCatalogueFile.modules);
    expect(recordProblems(builtInRecord)).toEqual([]);
  });

  it('keeps every v1 field the rule code reads', () => {
    expect(builtInProgramme.totalAU).toBe(136);
    expect(builtInProgramme.mpe!.slots).toHaveLength(6);
    expect(builtInProgramme.special!.internship.code).toBeTruthy();
  });

  it('turns the schedule into slots: 6 MPE places and 2 CSL parts, each in a semester', () => {
    const kinds = builtInProgramme.slots.reduce<Record<string, number>>((m, s) => ({ ...m, [s.kind]: (m[s.kind] ?? 0) + 1 }), {});
    expect(kinds['mpe']).toBe(6);
    expect(kinds['csl']).toBe(2);
    expect(builtInProgramme.slots.every((s) => s.termSlot && s.au >= 0 && s.bucketId)).toBe(true);
    expect(builtInProgramme.slots.find((s) => s.id === 'MPE-1')?.allowedLevels).toEqual([3, 4]);
    const bde = builtInProgramme.slots.filter((s) => s.kind === 'bde');
    expect(bde.map((s) => s.id)).toEqual(bde.map((_, i) => `BDE-${i + 1}`));
  });

  it('writes every fixed v1 parameter as a valid requirement instance with a unique id', () => {
    const reg = createDefaultTemplateRegistry();
    const reqs = builtInProgramme.requirements;
    expect(new Set(reqs.map((r) => r.id)).size).toBe(reqs.length);
    for (const r of reqs) expect(reg.validate(r), r.id).toEqual([]);
    const byId = new Map(reqs.map((r) => [r.id, r.params as Record<string, unknown>]));
    expect(byId.get('total')).toMatchObject({ bucket: '*', n: 136 });
    expect(['core', 'mpe', 'icc', 'icc.common', 'icc.professional', 'icc.csl', 'bde'].map((b) => (byId.get(`bucket-${b}`) as { n: number }).n)).toEqual([65, 18, 33, 14, 16, 3, 20]);
    expect(byId.get('mpe-count')).toMatchObject({ bucket: 'mpe', n: 6 });
    expect(byId.get('mpe-level-4')).toMatchObject({ bucket: 'mpe', codePattern: 'QA4*', n: 4 });
    expect(byId.get('specialisations')).toMatchObject({ minCourses: 5, minAU: 15, maxAwards: 2, noDoubleCount: true, maxPassFailPerList: 2, maxGenericTotal: 2, maxGenericPerList: 1 });
    expect((byId.get('specialisations') as { lists: unknown[] }).lists).toHaveLength(5);
    expect(byId.get('distinction')).toMatchObject({ minCGPA: 4.5, minGrade: 'B+' });
    expect((byId.get('honours-bands') as { bands: unknown[] }).bands).toHaveLength(5);
    expect(byId.get('csl')).toMatchObject({ kind: 'consecutive-parts', totalAU: 3, partCount: 2 });
  });

  it('lists a spill after the requirement it waits for', () => {
    const ids = builtInProgramme.requirements.map((r) => r.id);
    expect(ids.indexOf('mpe-count')).toBeLessThan(ids.indexOf('mpe-spill'));
  });
});

describe('recordProblems', () => {
  it('flags an unusable record without throwing', () => {
    expect(recordProblems(null)).toEqual(['not an object']);
    expect(recordProblems({})).toContain('has no versions');
    expect(recordProblems({ ...synthetic('a-b'), activeVersionId: 'nope' })).toContain('activeVersionId does not match a version');
    const noReqs = synthetic('a-b');
    (noReqs.versions[0] as { programme: unknown }).programme = { ...noReqs.versions[0]!.programme, requirements: undefined };
    expect(recordProblems(noReqs)[0]).toContain('is incomplete');
  });
});

describe('ProgrammeService.resolveActive', () => {
  it('reports "none" when nothing is stored and there is no fallback', async () => {
    const s = new ProgrammeService(newRepo());
    expect(await s.resolveActive(null)).toEqual({ ok: false, reason: 'none' });
  });

  it('uses the fallback when nothing is stored and the plan agrees with it (or there is no plan)', async () => {
    const s = new ProgrammeService(newRepo(), builtInRecord);
    const none = await s.resolveActive(null);
    expect(none.ok && none.active.revision).toBeNull();
    const withPlan = await s.resolveActive({ programmeId: builtInRecord.id });
    expect(withPlan.ok && withPlan.active.programme).toBe(builtInProgramme);
  });

  it('never silently switches a plan to another programme', async () => {
    const s = new ProgrammeService(newRepo(), builtInRecord);
    await s.save(synthetic('xx-ay2030'), null);
    expect(await s.resolveActive({ programmeId: 'other-ay2031' })).toEqual({ ok: false, reason: 'plan-programme-missing', programmeId: 'other-ay2031' });
  });

  it('picks the stored programme the plan links to', async () => {
    const s = new ProgrammeService(newRepo(), builtInRecord);
    await s.save(synthetic('xx-ay2030'), null);
    await s.save(synthetic('yy-ay2030'), null);
    const r = await s.resolveActive({ programmeId: 'yy-ay2030' });
    expect(r.ok && r.active.record.id).toBe('yy-ay2030');
    expect(r.ok && r.active.revision).toBe(1);
  });

  it('with no plan, a stored programme wins over the fallback', async () => {
    const s = new ProgrammeService(newRepo(), builtInRecord);
    await s.save(synthetic('xx-ay2030'), null);
    const r = await s.resolveActive(null);
    expect(r.ok && r.active.record.id).toBe('xx-ay2030');
  });

  it('refuses a stored record that is unusable or newer than this app knows', async () => {
    const repo = newRepo();
    const s = new ProgrammeService(repo);
    await repo.write({ collection: 'programmes', id: 'bad-one' }, { id: 'bad-one' }, { expectedRevision: null, schemaVersion: 1 });
    await expect(s.load('bad-one')).rejects.toMatchObject({ code: 'corrupt-document' });
    await repo.write({ collection: 'programmes', id: 'future' }, synthetic('future'), { expectedRevision: null, schemaVersion: 99 });
    await expect(s.load('future')).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('refuses to save an unusable record and guards against a stale revision', async () => {
    const s = new ProgrammeService(newRepo());
    await expect(s.save({ ...synthetic('xx-ay2030'), versions: [] }, null)).rejects.toMatchObject({ code: 'bad-request' });
    await s.save(synthetic('xx-ay2030'), null);
    await expect(s.save(synthetic('xx-ay2030'), null)).rejects.toMatchObject({ code: 'revision-conflict' });
  });

  it('gives the active programme its own module source', async () => {
    const s = new ProgrammeService(newRepo(), builtInRecord);
    const r = await s.resolveActive(null);
    if (!r.ok) throw new Error('expected a programme');
    expect((await s.catalogueOf(r.active).load()).length).toBe(builtInCatalogueFile.modules.length);
  });
});
