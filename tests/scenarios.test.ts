import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { RepositoryError, RevisionConflictError } from '../src/app/ports/Repository';
import { emptyPlan } from '../src/domain/plan/edit';
import { graduationTerm } from '../src/domain/scenario';
import { setTermMode } from '../src/domain/exchange/edit';
import type { Plan, PlanModule } from '../src/domain/model';

let tick = 0;
const clock = { now: () => `2026-03-04T05:06:${String(++tick % 60).padStart(2, '0')}.000Z` };
const settings = syntheticProgramme.defaults;
function setup() {
  const repo = new MemoryRepository(clock);
  const services = composeServices({ repo, catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
  return { repo, s: services };
}
const tpl = async (s: ReturnType<typeof setup>['s']) => (await s.planner.applyTemplate(null)).saved;
const without = (p: Plan, code: string): Plan => ({ ...p, terms: p.terms.map((t) => ({ ...t, modules: t.modules.filter((m) => m.code !== code) })) });
const slot = (p: Plan, sl: string) => p.terms.find((t) => t.slot === sl)!;

describe('graduation term', () => {
  it('is the last semester that holds something, and null for an empty plan', async () => {
    expect(graduationTerm(emptyPlan('main', 'x'))).toBeNull();
    const { s } = setup();
    const { plan } = await tpl(s);
    expect(graduationTerm(plan)).toMatchObject({ label: 'Year 4 Semester 2', slot: 'Y4S2', delayed: false });
    const noY4S2 = { ...plan, terms: plan.terms.map((t) => (t.slot === 'Y4S2' ? { ...t, modules: [] } : t)) };
    expect(graduationTerm(noY4S2)).toMatchObject({ slot: 'Y4S1' });
  });

  it('flags an exchange in the last semester as delaying graduation', async () => {
    const { s } = setup();
    const { plan } = await tpl(s);
    expect(graduationTerm(setTermMode(plan, slot(plan, 'Y4S2').id, 'exchange'))?.delayed).toBe(true);
    expect(graduationTerm(setTermMode(plan, slot(plan, 'Y3S1').id, 'exchange'))?.delayed).toBe(false);
  });

  it('counts a special term after the last regular semester', async () => {
    const { s } = setup();
    let cur = await tpl(s);
    cur = await s.planner.addSpecialTerm(cur, slot(cur.plan, 'Y4S2').id, 'Summer');
    cur = await s.planner.addModule(cur, cur.plan.terms.find((t) => t.kind === 'special')!.id, { code: 'ZZ1000', title: 'x', au: 3, type: 'BDE', gradingType: 'letter', status: 'planned' });
    expect(graduationTerm(cur.plan)).toMatchObject({ label: 'Summer', slot: null, delayed: false });
  });
});

describe('saving, duplicating, renaming and deleting scenarios', () => {
  it('saves a COPY of the plan: later edits to the working plan do not change the scenario', async () => {
    const { s } = setup();
    let cur = await tpl(s);
    const info = await s.scenarios.saveAs('  Plan A ', cur.plan, 'main');
    expect(info).toMatchObject({ name: 'Plan A', basedOn: 'main', terms: 8 });
    expect(info.plannedAU).toBe(syntheticProgramme.totalAU);
    expect(info.graduation?.slot).toBe('Y4S2');
    cur = await s.planner.removeTerm(cur, slot(cur.plan, 'Y4S2').id);
    const saved = await s.scenarios.get(info.id);
    expect(saved.terms).toHaveLength(8);
    expect(saved.id).toBe(info.id);
    expect(cur.plan.terms).toHaveLength(7);
  });

  it('lists newest first with name and lineage, duplicates, renames and deletes', async () => {
    const { s } = setup();
    const { plan } = await tpl(s);
    const a = await s.scenarios.saveAs('A', plan, 'main');
    const b = await s.scenarios.duplicate(a.id, 'A copy');
    expect(b.basedOn).toBe(a.id);
    expect((await s.scenarios.list()).map((x) => x.name)).toEqual(['A copy', 'A']);
    const r = await s.scenarios.rename(a.id, 'Renamed');
    expect(r.name).toBe('Renamed');
    expect((await s.scenarios.get(a.id)).name).toBe('Renamed');
    await s.scenarios.remove(a.id);
    expect((await s.scenarios.list()).map((x) => x.id)).toEqual([b.id]);
    await expect(s.scenarios.get(a.id)).rejects.toBeInstanceOf(RepositoryError);
  });

  it('refuses an empty or very long name, and an unknown scenario', async () => {
    const { s } = setup();
    const { plan } = await tpl(s);
    await expect(s.scenarios.saveAs('   ', plan, 'main')).rejects.toThrow(/Give the scenario a name/);
    await expect(s.scenarios.saveAs('x'.repeat(81), plan, 'main')).rejects.toThrow(/80 characters/);
    await expect(s.scenarios.rename('sc-999', 'x')).rejects.toThrow(/no longer exists/);
    await expect(s.scenarios.duplicate('sc-999', 'x')).rejects.toThrow(/no longer exists/);
  });

  it('leaves out a scenario that cannot be read instead of breaking the list', async () => {
    const { s, repo } = setup();
    const { plan } = await tpl(s);
    const ok = await s.scenarios.saveAs('Good', plan, 'main');
    await repo.write({ collection: 'scenarios', id: 'sc-broken' }, { nonsense: true }, { expectedRevision: null, schemaVersion: 1 });
    expect((await s.scenarios.list()).map((x) => x.id)).toEqual([ok.id]);
  });
});

describe('making a scenario the working plan', () => {
  it('replaces the working plan, and saves the old one as a scenario first when asked', async () => {
    const { s } = setup();
    const cur = await tpl(s);
    const alt = await s.scenarios.saveAs('Without internship', without(cur.plan, 'QA3920'), 'main');
    const loaded = await s.scenarios.adopt(alt.id, cur, 'Before switching');
    expect(loaded.plan.id).toBe('main');
    expect(loaded.plan.basedOn).toBe(alt.id);
    expect(loaded.plan.terms.flatMap((t) => t.modules).some((m) => m.code === 'QA3920')).toBe(false);
    expect((await s.plans.load())?.plan.terms.flatMap((t) => t.modules).some((m) => m.code === 'QA3920')).toBe(false);
    const names = (await s.scenarios.list()).map((x) => x.name);
    expect(names).toContain('Before switching');
    const kept = (await s.scenarios.list()).find((x) => x.name === 'Before switching')!;
    expect((await s.scenarios.get(kept.id)).terms.flatMap((t) => t.modules).some((m) => m.code === 'QA3920')).toBe(true);
  });

  it('can skip saving the old plan, and works when there is no working plan yet', async () => {
    const { s } = setup();
    const cur = await tpl(s);
    const sc = await s.scenarios.saveAs('S', cur.plan, 'main');
    await s.scenarios.adopt(sc.id, cur, null);
    expect((await s.scenarios.list()).map((x) => x.name)).toEqual(['S']);
    const fresh = setup();
    const sc2 = await fresh.s.scenarios.saveAs('Only', cur.plan, 'main');
    const loaded = await fresh.s.scenarios.adopt(sc2.id, null, 'unused');
    expect(loaded.plan.id).toBe('main');
    expect(loaded.revision).toBe(1);
  });

  it('refuses when the working plan changed in another tab (a stale revision)', async () => {
    const { s } = setup();
    const cur = await tpl(s);
    const sc = await s.scenarios.saveAs('S', cur.plan, 'main');
    await s.planner.addSpecialTerm(cur, slot(cur.plan, 'Y1S1').id, 'x'); // a newer revision is saved
    await expect(s.scenarios.adopt(sc.id, cur, null)).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it('the scenario itself is untouched by becoming the working plan', async () => {
    const { s } = setup();
    const cur = await tpl(s);
    const sc = await s.scenarios.saveAs('S', cur.plan, 'main');
    const loaded = await s.scenarios.adopt(sc.id, cur, null);
    await s.planner.addSpecialTerm(loaded, slot(loaded.plan, 'Y1S1').id, 'Summer');
    expect((await s.scenarios.get(sc.id)).terms).toHaveLength(8);
  });
});

describe('comparing scenarios side by side', () => {
  const mod = (code: string, over: Partial<PlanModule> = {}) => ({ code, title: code, au: 3, type: 'Core' as const, gradingType: 'letter' as const, status: 'planned' as const, ...over });

  it('puts graduation term, AU per bucket, CGPA, class, specialisations and the check in one column per plan', async () => {
    const { s } = setup();
    const cur = await tpl(s);
    const noIntern = without(cur.plan, 'QA3920');
    const exchangeLast = setTermMode(cur.plan, slot(cur.plan, 'Y4S2').id, 'exchange');
    const cols = await s.scenarios.compare(
      [{ key: 'main', label: 'Working plan', plan: cur.plan }, { key: 'a', label: 'No internship', plan: noIntern }, { key: 'b', label: 'Exchange last', plan: exchangeLast }],
      settings,
    );
    const [base, a, b] = cols as [(typeof cols)[0], (typeof cols)[0], (typeof cols)[0]];
    expect(base).toMatchObject({ label: 'Working plan', totalPlanned: syntheticProgramme.totalAU, hardShortfalls: 0 });
    expect(base.graduation).toMatchObject({ slot: 'Y4S2', delayed: false });
    expect(base.check.ready).toBe(true);
    expect(base.buckets.map((x) => [x.id, x.depth, x.planned, x.required])).toEqual([
      ['core', 0, 65, 65], ['mpe', 0, 18, 18], ['icc', 0, 33, 33], ['icc.common', 1, 14, 14], ['icc.professional', 1, 16, 16], ['icc.csl', 1, 3, 3], ['bde', 0, 20, 20],
    ]);
    // the internship (10 AU of Professional Series) is gone: a hard shortfall, and the check is not ready
    expect(a.totalPlanned).toBe(126);
    expect(a.hardShortfalls).toBe(1);
    expect(a.buckets.find((x) => x.id === 'icc.professional')?.shortfall).toBe(10);
    expect(a.check.ready).toBe(false);
    // an exchange in the last semester delays graduation (and is a warning, not a failure)
    expect(b.graduation?.delayed).toBe(true);
    expect(b.check.warn).toBeGreaterThan(base.check.warn);
    expect(b.check.ready).toBe(true);
  });

  it('shows the projected CGPA with best and worst case, the class, and the specialisations counted', async () => {
    const { s } = setup();
    let cur = await tpl(s);
    const y1 = slot(cur.plan, 'Y1S1').modules;
    cur = await s.planner.updateModule(cur, y1[1]!.id, { code: 'QA1004', title: 'x', au: 4, type: 'Core', gradingType: 'letter', status: 'completed', grade: 'A' });
    cur = await s.planner.addModule(cur, slot(cur.plan, 'Y4S1').id, mod('QA4000', { type: 'MPE', expectedGrade: 'A' }));
    const picked = await s.audit.setTargetSpecialisations(cur, ['ai']);
    const [col] = await s.scenarios.compare([{ key: 'x', label: 'x', plan: picked.plan }], settings);
    expect(col!.cgpa.now).toBe(5);
    expect(col!.cgpa.projected).toBe(5); // A completed, and the only planned module with an expected grade is an A
    expect(col!.cgpa.best as number).toBeLessThanOrEqual(5);
    expect(col!.cgpa.worst as number).toBeLessThan(col!.cgpa.projected as number);
    expect(col!.classes.now).toBe('Distinction'); // Highest Distinction also needs the FYP
    expect(col!.specialisations).toMatchObject({ chosen: true, names: [] }); // one AI course is not a specialisation
    const base = (await s.scenarios.compare([{ key: 'y', label: 'y', plan: cur.plan }], settings))[0]!;
    expect(base.specialisations.chosen).toBe(false);
  });

  it('compares an empty plan without error', async () => {
    const { s } = setup();
    const [col] = await s.scenarios.compare([{ key: 'e', label: 'Empty', plan: emptyPlan('main', 'x') }], settings);
    expect(col).toMatchObject({ graduation: null, totalPlanned: 0, cgpa: { now: null, projected: null } });
    expect(col!.hardShortfalls).toBeGreaterThan(5);
  });
});
