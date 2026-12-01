import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { validatePlan } from '../src/domain/plan/validate';
import type { Settings } from '../src/domain/model';

let tick = 0;
const clock = { now: () => `2026-03-04T05:06:${String(++tick % 60).padStart(2, '0')}.000Z` };
const settings = syntheticProgramme.defaults;
const setup = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });

describe('scenarios are named Plan 1, Plan 2, ...', () => {
  it('saves, duplicates and keeps copies with automatic names', async () => {
    const s = setup();
    const { plan } = (await s.planner.applyTemplate(null)).saved;
    const a = await s.scenarios.saveAs(null, plan, 'main');
    const b = await s.scenarios.saveAs(null, plan, 'main');
    const c = await s.scenarios.duplicate(a.id);
    expect([a.name, b.name, c.name]).toEqual(['Plan 1', 'Plan 2', 'Plan 3']);
    expect(c.basedOn).toBe(a.id);
  });

  it('never reuses a number: a deleted Plan 3 does not make the next one Plan 3 again unless it is the highest gone', async () => {
    const s = setup();
    const { plan } = (await s.planner.applyTemplate(null)).saved;
    const a = await s.scenarios.saveAs(null, plan, 'main');
    const b = await s.scenarios.saveAs(null, plan, 'main');
    await s.scenarios.remove(a.id); // Plan 1 is gone, Plan 2 remains
    expect((await s.scenarios.saveAs(null, plan, 'main')).name).toBe('Plan 3');
    await s.scenarios.remove(b.id);
    expect((await s.scenarios.list()).map((x) => x.name)).toEqual(['Plan 3']);
  });

  it('a renamed scenario does not disturb the numbering, and a typed name is still accepted', async () => {
    const s = setup();
    const { plan } = (await s.planner.applyTemplate(null)).saved;
    const a = await s.scenarios.saveAs(null, plan, 'main');
    await s.scenarios.rename(a.id, 'My favourite');
    expect((await s.scenarios.saveAs(null, plan, 'main')).name).toBe('Plan 1');
    expect((await s.scenarios.saveAs('Custom', plan, 'main')).name).toBe('Custom');
  });

  it('making a scenario the working plan saves the old one as the next Plan N when asked', async () => {
    const s = setup();
    const cur = (await s.planner.applyTemplate(null)).saved;
    const alt = await s.scenarios.saveAs(null, cur.plan, 'main'); // Plan 1
    await s.scenarios.adopt(alt.id, cur, true);
    expect((await s.scenarios.list()).map((x) => x.name).sort()).toEqual(['Plan 1', 'Plan 2']);
    const cur2 = (await s.plans.load())!;
    await s.scenarios.adopt(alt.id, cur2, false);
    expect((await s.scenarios.list()).map((x) => x.name).sort()).toEqual(['Plan 1', 'Plan 2']); // false saves nothing
    await s.scenarios.adopt(alt.id, (await s.plans.load())!, null);
    expect((await s.scenarios.list())).toHaveLength(2);
  });
});

describe('suggestions can use an exchange semester', () => {
  /** No ordinary semester has room (a tiny AU limit), no empty placeholders, and Y3S1 is an exchange semester. */
  async function tightPlanWithExchange() {
    const s = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    for (const m of cur.plan.terms.flatMap((t) => t.modules).filter((m) => m.code === '' && m.type === 'MPE')) cur = await s.planner.removeModule(cur, m.id);
    cur = await s.planner.setTermMode(cur, cur.plan.terms.find((t) => t.slot === 'Y3S1')!.id, 'exchange');
    const tight: Settings = { ...settings, auCapPerTerm: 12 };
    return { s, cur, tight };
  }

  it('offers an elective as an exchange equivalent when no ordinary semester has room', async () => {
    const { s, cur, tight } = await tightPlanWithExchange();
    const r = await s.suggest.find(cur.plan, tight);
    const ex = r.suggestions.filter((x) => x.exchange);
    expect(ex.length).toBeGreaterThan(0);
    expect(ex.every((x) => x.termLabel === 'Year 3 Semester 1' && (x.type === 'MPE' || x.type === 'BDE'))).toBe(true);
    expect(ex[0]?.cautions.join(' ')).toMatch(/taken on exchange as an equivalent/);
    expect(ex[0]?.cautions.join(' ')).toMatch(/only once it is approved/);
    expect(new Set(r.suggestions.map((x) => x.code)).size).toBe(r.suggestions.length); // never the same module twice
  });

  it('prefers an ordinary semester whenever one fits', async () => {
    const { s, cur } = await tightPlanWithExchange();
    const r = await s.suggest.find(cur.plan, settings); // the normal limit: ordinary semesters have room
    expect(r.suggestions.length).toBeGreaterThan(0);
    expect(r.suggestions.some((x) => x.exchange)).toBe(false);
  });

  it('never into the exchange semester as an ordinary module, and never to fill an empty placeholder', async () => {
    const s = setup();
    let cur = (await s.planner.applyTemplate(null)).saved;
    cur = await s.planner.setTermMode(cur, cur.plan.terms.find((t) => t.slot === 'Y3S1')!.id, 'exchange');
    const r = await s.suggest.find(cur.plan, { ...settings, auCapPerTerm: 12 });
    const y3s1 = cur.plan.terms.find((t) => t.slot === 'Y3S1')!.id;
    expect(r.suggestions.filter((x) => x.termId === y3s1 && !x.exchange)).toEqual([]);
    expect(r.suggestions.filter((x) => x.fillsModuleId && x.exchange)).toEqual([]);
  });

  it('applying one saves a pending exchange module (equivalent to the NTU module) that the audit lists but does not count', async () => {
    const { s, cur, tight } = await tightPlanWithExchange();
    const r = await s.suggest.find(cur.plan, tight);
    const pick = r.suggestions.find((x) => x.exchange)!;
    const out = await s.suggest.apply(cur, [pick]);
    expect(out.applied).toBe(1);
    expect(out.saved.plan.exchangeMappings).toHaveLength(1);
    expect(out.saved.plan.exchangeMappings[0]).toMatchObject({ hostCode: 'TBD', status: 'pending', hostAU: pick.au, target: { kind: 'equivalent', code: pick.code } });
    expect(validatePlan(out.saved.plan)).toEqual([]);
    const audit = (await s.audit.audit(out.saved.plan, settings)).audit;
    expect(audit.exchangeExcluded.map((x) => x.mapping.target)).toContainEqual({ kind: 'equivalent', code: pick.code });
    // applying it again is skipped, not duplicated
    const again = await s.suggest.apply(out.saved, [pick]);
    expect(again.applied).toBe(0);
    expect(again.skipped[0]).toMatch(/already in your plan/);
  });
});
