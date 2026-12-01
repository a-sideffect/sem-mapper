import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { composeServices } from '../src/app/services/compose';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { CounterIdGenerator } from '../src/infra/system/system';
import { CompositeCatalogueSource, ManualCatalogueSource, StaticCatalogueSource } from '../src/app/ports/CatalogueSource';
import { RepositoryError, RevisionConflictError } from '../src/app/ports/Repository';
import type { ModuleDef } from '../src/domain/model';

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'gpa-mapper-sample.json'), 'utf8');
const clock = { now: () => '2026-01-01T00:00:00.000Z' };

function setup() {
  const repo = new MemoryRepository(clock);
  const services = composeServices({
    repo,
    catalogue: syntheticCatalogueSource(),
    programme: syntheticProgramme,
    clock,
    ids: new CounterIdGenerator(),
  });
  return { repo, services };
}

describe('ImportService + PlanService', () => {
  it('previewing does not write anything', async () => {
    const { repo, services } = setup();
    const preview = services.imports.previewGpaMapperImport(fixture);
    expect(preview.stats.modules).toBe(10);
    expect(await repo.read({ collection: 'plan', id: 'main' })).toBeNull();
    expect(await services.plans.load()).toBeNull();
  });

  it('commits the plan as revision 1 and the theme into settings', async () => {
    const { repo, services } = setup();
    const preview = services.imports.previewGpaMapperImport(fixture);
    const saved = await services.imports.commitGpaMapperImport(preview, null);
    expect(saved.revision).toBe(1);
    expect((await services.plans.load())?.plan.terms).toHaveLength(3);
    expect((await repo.read({ collection: 'settings', id: 'main' }))?.data).toEqual({ theme: 'dark' });
  });

  it('replaces an existing plan only when the caller knows its revision', async () => {
    const { services } = setup();
    const preview = services.imports.previewGpaMapperImport(fixture);
    await services.imports.commitGpaMapperImport(preview, null);
    await expect(services.imports.commitGpaMapperImport(preview, null)).rejects.toBeInstanceOf(RevisionConflictError);
    const again = await services.imports.commitGpaMapperImport(preview, 1);
    expect(again.revision).toBe(2);
  });

  it('merges the theme into existing settings without losing other settings', async () => {
    const { repo, services } = setup();
    await repo.write({ collection: 'settings', id: 'main' }, { auCapPerTerm: 26 }, { expectedRevision: null, schemaVersion: 1 });
    const preview = services.imports.previewGpaMapperImport(fixture);
    await services.imports.commitGpaMapperImport(preview, null);
    const settings = await repo.read({ collection: 'settings', id: 'main' });
    expect(settings?.data).toEqual({ auCapPerTerm: 26, theme: 'dark' });
    expect(settings?.revision).toBe(2);
  });

  it('refuses to load a plan saved in a newer format than it understands', async () => {
    const { repo, services } = setup();
    await repo.write({ collection: 'plan', id: 'main' }, {}, { expectedRevision: null, schemaVersion: 99 });
    await expect(services.plans.load()).rejects.toThrow(/newer than this app/);
  });

  it('refuses to load a corrupt stored plan', async () => {
    const { repo, services } = setup();
    await repo.write({ collection: 'plan', id: 'main' }, { terms: 5 }, { expectedRevision: null, schemaVersion: 1 });
    await expect(services.plans.load()).rejects.toMatchObject({ code: 'corrupt-document' });
    await expect(services.plans.load()).rejects.toBeInstanceOf(RepositoryError);
  });

  it('rejects settings updates with a stale expectedRevision', async () => {
    const { services } = setup();
    const first = await services.settings.update({ theme: 'dark' }, null);
    expect(first.revision).toBe(1);
    await services.settings.update({ auCapPerTerm: 24 }, first.revision);
    await expect(services.settings.update({ theme: 'light' }, first.revision)).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it('creates no orphan scenario when adopt hits a revision conflict', async () => {
    const { services } = setup();
    const preview = services.imports.previewGpaMapperImport(fixture);
    const saved = await services.imports.commitGpaMapperImport(preview, null);
    const sc = await services.scenarios.saveAs('Alt', saved.plan, 'main');
    // Advance main plan revision so `saved` is now stale
    await services.plans.save({ ...saved.plan, name: 'Updated' }, saved.revision);
    await expect(services.scenarios.adopt(sc.id, saved, 'Backup')).rejects.toBeInstanceOf(RevisionConflictError);
    const scenarios = await services.scenarios.list();
    expect(scenarios.map((s) => s.name)).toEqual(['Alt']);
  });
});

describe('CatalogueSource', () => {
  const def = (code: string, title: string, source: ModuleDef['source'] = 'ce-curriculum'): ModuleDef => ({
    code,
    title,
    au: 3,
    type: 'Core',
    bucketId: 'core',
    sheetType: null,
    level: 1,
    offering: { s1: 'unknown', s2: 'unknown' },
    prereq: { raw: '' },
    mpeList: false,
    specialisations: [],
    source,
  });

  it('the built-in source loads all 76 modules', async () => {
    const mods = await syntheticCatalogueSource().load();
    expect(mods).toHaveLength(76);
    expect(mods.find((m) => m.code === 'QA4000')?.title).toBe('Module QA4000');
  });

  it('returns copies, so callers cannot change the built-in data', async () => {
    const src = syntheticCatalogueSource();
    const first = await src.load();
    (first[0] as ModuleDef).title = 'CHANGED';
    expect((await src.load())[0]?.title).not.toBe('CHANGED');
  });

  it('the first source wins when two define the same code, so manual entries override built-in', async () => {
    const manual = new ManualCatalogueSource(() => [def('QA9999', 'Mine'), def('QA1003', 'My own title', 'manual')]);
    const builtIn = new StaticCatalogueSource('b', [def('QA1003', 'Built-in title'), def('QA1004', 'Other')]);
    const merged = await new CompositeCatalogueSource([manual, builtIn]).load();
    expect(merged.map((m) => [m.code, m.title]).sort()).toEqual([
      ['QA1003', 'My own title'],
      ['QA1004', 'Other'],
      ['QA9999', 'Mine'],
    ]);
  });

  it('marks manual entries with source "manual" and re-reads them on every load', async () => {
    let entries: ModuleDef[] = [];
    const manual = new ManualCatalogueSource(() => entries);
    expect(await manual.load()).toEqual([]);
    entries = [def('QA9999', 'Later')];
    expect((await manual.load())[0]?.source).toBe('manual');
  });
});
