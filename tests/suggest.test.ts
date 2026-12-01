import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { RevisionConflictError } from '../src/app/ports/Repository';
import { offeredIn, semesterOfSlot } from '../src/domain/plan/offering';
import type { ModuleDef, Plan, Settings } from '../src/domain/model';

const clock = { now: () => '2026-03-04T05:06:07.000Z' };
const settings = syntheticProgramme.defaults;
const setup = () => {
  const repo = new MemoryRepository(clock);
  return { repo, s: composeServices({ repo, catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() }) };
};
const catalogue = new Map<string, ModuleDef>();
async function defs() {
  if (catalogue.size === 0) for (const m of await syntheticCatalogueSource().load()) catalogue.set(m.code.toUpperCase(), m);
  return catalogue;
}
const slotOf = (p: Plan, id: string) => p.terms.find((t) => t.id === id)?.slot;

describe('suggestions for the recommended schedule: its six empty MPE places', () => {
  it('proposes six MPEs, each into the semester of the empty place it would fill', async () => {
    const { s } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const r = await s.suggest.find(saved.plan, settings);
    expect(r.suggestions).toHaveLength(6);
    expect(r.suggestions.every((x) => x.purpose === 'MPE' && x.type === 'MPE' && x.fillsModuleId)).toBe(true);
    // each fills a real placeholder in that very term
    for (const x of r.suggestions) {
      const term = saved.plan.terms.find((t) => t.id === x.termId)!;
      expect(term.modules.find((m) => m.id === x.fillsModuleId)).toMatchObject({ code: '', type: 'MPE' });
    }
    expect(new Set(r.suggestions.map((x) => x.code)).size).toBe(6);
  });

  it('every suggestion is offered in its semester, within the AU limit, and has no unmet prerequisite', async () => {
    const { s } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const r = await s.suggest.find(saved.plan, settings);
    const map = await defs();
    for (const x of r.suggestions) {
      expect(offeredIn(map.get(x.code)!.offering, semesterOfSlot(slotOf(saved.plan, x.termId)!)), x.code).not.toBe('no');
    }
    const applied = await s.suggest.apply(saved, r.suggestions);
    expect(applied.applied).toBe(6);
    const report = await s.planner.report(applied.saved.plan, settings);
    expect(Object.values(report.readiness)).not.toContain('unmet');
    expect(Object.values(report.loads).some((l) => l.warn)).toBe(false);
  });

  it('meets the QA4xxx minimum: at least four of the six are QA4xxx', async () => {
    const { s } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const r = await s.suggest.find(saved.plan, settings);
    const map = await defs();
    expect(r.suggestions.filter((x) => map.get(x.code)!.level === 4).length).toBeGreaterThanOrEqual(4);
  });

  it('says so when no specialisation is chosen, and stays quiet once one is', async () => {
    const { s } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const plain = await s.suggest.find(saved.plan, settings);
    expect(plain.notes[0]).toMatch(/No specialisation is chosen or close to being earned yet/);
    const chosen = await s.audit.setTargetSpecialisations(saved, ['ai']);
    expect((await s.suggest.find(chosen.plan, settings)).notes).toEqual([]);
  });

  it('leans toward the specialisation the student chose', async () => {
    const { s } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const chosen = await s.audit.setTargetSpecialisations(saved, ['security']);
    const r = await s.suggest.find(chosen.plan, settings);
    const map = await defs();
    const onList = r.suggestions.filter((x) => map.get(x.code)!.specialisations.includes('security')).length;
    expect(onList).toBeGreaterThanOrEqual(4);
    expect(r.suggestions.find((x) => map.get(x.code)!.specialisations.includes('security'))?.reasons.join(' ')).toMatch(/Specialisation Bravo, which you are aiming for/);
  });

  it('finding suggestions changes nothing; the plan only changes when the student applies some', async () => {
    const { s, repo } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const before = JSON.stringify((await repo.read({ collection: 'plan', id: 'main' }))?.data);
    const revision = (await s.plans.load())?.revision;
    const r = await s.suggest.find(saved.plan, settings);
    expect(JSON.stringify((await repo.read({ collection: 'plan', id: 'main' }))?.data)).toBe(before);
    expect((await s.plans.load())?.revision).toBe(revision);
    // approving only two of the six applies only those two
    const two = await s.suggest.apply(saved, r.suggestions.slice(0, 2));
    expect(two.applied).toBe(2);
    const filled = two.saved.plan.terms.flatMap((t) => t.modules).filter((m) => m.type === 'MPE' && m.code !== '');
    expect(filled.map((m) => m.code).sort()).toEqual(r.suggestions.slice(0, 2).map((x) => x.code).sort());
    expect(two.saved.plan.terms.flatMap((t) => t.modules).filter((m) => m.type === 'MPE' && m.code === '')).toHaveLength(4);
  });

  it('applying fills the placeholder in place (same module, now with a code and title)', async () => {
    const { s } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const r = await s.suggest.find(saved.plan, settings);
    const pick = r.suggestions[0]!;
    const out = await s.suggest.apply(saved, [pick]);
    const mod = out.saved.plan.terms.flatMap((t) => t.modules).find((m) => m.id === pick.fillsModuleId)!;
    expect(mod).toMatchObject({ code: pick.code, title: pick.title, au: pick.au, type: 'MPE', status: 'planned' });
  });

  it('a stale plan is refused, and a suggestion that is already in the plan is skipped', async () => {
    const { s } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const r = await s.suggest.find(saved.plan, settings);
    const first = await s.suggest.apply(saved, [r.suggestions[0]!]);
    const again = await s.suggest.apply(first.saved, [r.suggestions[0]!]);
    expect(again.applied).toBe(0);
    expect(again.skipped[0]).toMatch(/already in your plan/);
    expect(again.saved.revision).toBe(first.saved.revision); // nothing saved
    await expect(s.suggest.apply(saved, [r.suggestions[1]!])).rejects.toBeInstanceOf(RevisionConflictError);
  });
});

describe('suggestions for missing Core, ICC and BDE', () => {
  it('proposes a Core module the plan lacks, in a semester after its prerequisites', async () => {
    const { s } = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const qa2002 = cur.plan.terms.flatMap((t) => t.modules).find((m) => m.code === 'QA2002')!;
    cur = await s.planner.removeModule(cur, qa2002.id);
    const r = await s.suggest.find(cur.plan, settings);
    const x = r.suggestions.find((q) => q.code === 'QA2002')!;
    expect(x).toMatchObject({ type: 'Core', purpose: expect.stringContaining('Core') });
    expect(x.fillsModuleId).toBeUndefined();
    // QA2002 needs QA1003 or QA1007: whichever semester it lands in comes after one of them (Y1S1 / Y1S2)
    expect(['Y1S2', 'Y2S1', 'Y2S2', 'Y3S1', 'Y3S2', 'Y4S1', 'Y4S2']).toContain(slotOf(cur.plan, x.termId));
    const applied = await s.suggest.apply(cur, [x]);
    const report = await s.planner.report(applied.saved.plan, settings);
    expect(report.readiness[applied.saved.plan.terms.flatMap((t) => t.modules).find((m) => m.code === 'QA2002')!.id]).not.toBe('unmet');
  });

  it('proposes a Professional Series module that is missing, but cannot suggest CSL (it has no catalogue modules)', async () => {
    const { s } = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const hw = cur.plan.terms.flatMap((t) => t.modules).find((m) => m.code === 'HW0988')!;
    cur = await s.planner.removeModule(cur, hw.id);
    const csl = cur.plan.terms.flatMap((t) => t.modules).filter((m) => m.part !== undefined && m.code === '');
    for (const m of csl) cur = await s.planner.removeModule(cur, m.id);
    const r = await s.suggest.find(cur.plan, settings);
    expect(r.suggestions.find((q) => q.code === 'HW0988')).toMatchObject({ type: 'ICC' });
    expect(r.unresolved.some((u) => /Care, Serve, Learn: it has no modules in the catalogue/.test(u))).toBe(true);
  });

  it('proposes MPE-list modules for a BDE shortfall (they also count toward a specialisation)', async () => {
    const { s } = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    for (const m of cur.plan.terms.flatMap((t) => t.modules).filter((m) => m.type === 'BDE')) cur = await s.planner.removeModule(cur, m.id);
    const r = await s.suggest.find(cur.plan, settings);
    const bde = r.suggestions.filter((x) => x.purpose === 'BDE');
    expect(bde.length).toBeGreaterThanOrEqual(6); // 20 AU of 3 AU modules
    expect(bde.every((x) => x.type === 'BDE')).toBe(true);
    expect(bde.reduce((a, x) => a + x.au, 0)).toBeGreaterThanOrEqual(20);
    expect(bde[0]?.reasons.join(' ')).toMatch(/MPE-list module/);
  });
});

describe('where suggestions may go', () => {
  it('never into a semester that has completed modules or is before the last one that does', async () => {
    const { s } = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const y3s1 = cur.plan.terms.find((t) => t.slot === 'Y3S1')!;
    const m = y3s1.modules.find((x) => x.code === 'QA2079')!;
    cur = await s.planner.updateModule(cur, m.id, { code: 'QA2079', title: m.title, au: m.au, type: m.type, gradingType: 'letter', status: 'completed', grade: 'B' });
    cur = await s.planner.removeModule(cur, cur.plan.terms.find((t) => t.slot === 'Y4S1')!.modules.find((x) => x.code === 'ML0915')!.id);
    const r = await s.suggest.find(cur.plan, settings);
    for (const x of r.suggestions) {
      const idx = ['Y1S1', 'Y1S2', 'Y2S1', 'Y2S2', 'Y3S1', 'Y3S2', 'Y4S1', 'Y4S2'].indexOf(slotOf(cur.plan, x.termId)!);
      expect(idx, x.code).toBeGreaterThan(4); // Y3S1 holds a completed module, so only later semesters qualify
    }
    expect(r.suggestions.length).toBeGreaterThan(0);
  });

  it('never into an internship or exchange semester', async () => {
    const { s } = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    cur = await s.planner.removeModule(cur, cur.plan.terms.find((t) => t.slot === 'Y4S1')!.modules.find((x) => x.code === 'ML0915')!.id);
    const y4s1 = cur.plan.terms.find((t) => t.slot === 'Y4S1')!;
    cur = await s.planner.setTermMode(cur, y4s1.id, 'exchange');
    const r = await s.suggest.find(cur.plan, settings);
    const y3s2 = cur.plan.terms.find((t) => t.slot === 'Y3S2')!.id; // internship
    expect(r.suggestions.every((x) => x.termId !== y4s1.id && x.termId !== y3s2)).toBe(true);
  });

  it('respects the AU limit: with a tight limit nothing is crammed in', async () => {
    const { s } = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const tight: Settings = { ...settings, auCapPerTerm: 18 };
    const r = await s.suggest.find(saved.plan, tight);
    for (const x of r.suggestions) {
      const term = saved.plan.terms.find((t) => t.id === x.termId)!;
      const au = term.modules.filter((m) => m.id !== x.fillsModuleId).reduce((a, m) => a + m.au, 0) + x.au;
      expect(au, x.code).toBeLessThanOrEqual(18);
    }
  });

  it('says why when nothing can be suggested (every semester already has completed modules)', async () => {
    const { s } = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const last = cur.plan.terms.find((t) => t.slot === 'Y4S2')!;
    const m = last.modules.find((x) => x.code === 'QA4079')!;
    cur = await s.planner.updateModule(cur, m.id, { code: 'QA4079', title: m.title, au: m.au, type: m.type, gradingType: 'letter', status: 'completed', grade: 'B', part: 2 });
    const r = await s.suggest.find(cur.plan, settings);
    expect(r.suggestions).toEqual([]);
    expect(r.unresolved.length).toBeGreaterThan(0);
    expect(r.unresolved[0]).toMatch(/no eligible MPE fits/);
  });

  it('suggests nothing for a complete plan', async () => {
    const { s } = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const r1 = await s.suggest.find(cur.plan, settings);
    cur = (await s.suggest.apply(cur, r1.suggestions)).saved;
    const r2 = await s.suggest.find(cur.plan, settings);
    expect(r2.suggestions).toEqual([]); // the six MPE places are filled; BDE places stay free choices
    expect(r2.unresolved).toEqual([]);
  });
});
