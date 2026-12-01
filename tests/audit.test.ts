import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { PlanEditError, setBucketOverride, setSpecialisationOverride } from '../src/domain/plan/planEdit';
import { assignBuckets, buildDegreeAudit, earnsAU, leafBucketIds, planSpecialisations, selectCountable, standingOf, type SpecCourse } from '../src/domain/audit';
import { orderTerms } from '../src/domain/plan/termOrder';
import { emptyPlan } from '../src/domain/plan/edit';
import { createRuleContext } from '../src/domain/rules/Rule';
import { createDefaultRegistry } from '../src/domain/rules/registrations';
import type { Grade, ModuleDef, ModuleType, Plan, PlanModule, Term } from '../src/domain/model';

let uid = 0;
const mod = (code: string, over: Partial<PlanModule> = {}): PlanModule => ({
  id: `m${++uid}-${code || 'blank'}`, code, title: code, au: 3, type: 'Core', gradingType: 'letter', status: 'planned', ...over,
});
const done = (code: string, grade: Grade, over: Partial<PlanModule> = {}) => mod(code, { status: 'completed', grade, ...over });
const term = (slot: NonNullable<Term['slot']>, ...modules: PlanModule[]): Term => ({
  id: `t-${slot}`, kind: 'regular', slot, label: slot, mode: 'normal', overloadApproved: false, overloadCap: null, modules,
});
const planOf = (terms: Term[], over: Partial<Plan> = {}): Plan => ({ ...emptyPlan('main', 'sample-ay2025'), terms, ...over });

const catalogue = new Map<string, ModuleDef>();
const settings = syntheticProgramme.defaults;
async function load() {
  if (catalogue.size === 0) for (const m of await syntheticCatalogueSource().load()) catalogue.set(m.code.toUpperCase(), m);
}
const audit = async (plan: Plan) => {
  await load();
  return buildDegreeAudit({ plan, terms: orderTerms(plan.terms), catalogue, programme: syntheticProgramme, settings });
};
const assign = async (terms: Term[], bucketOverrides: Record<string, string> = {}) => {
  await load();
  return assignBuckets({ terms: orderTerms(terms), catalogue, programme: syntheticProgramme, bucketOverrides });
};
const bucketOf = (a: Awaited<ReturnType<typeof assign>>, id: string) => a.modules.find((m) => m.moduleId === id);
const mpe = (code: string, over: Partial<PlanModule> = {}) => mod(code, { type: 'MPE', ...over });

describe('which modules count', () => {
  it('earned AU needs a passing grade; F, U, Fail, MC, LOA and Exempted do not count', () => {
    for (const g of ['A+', 'A', 'B-', 'C', 'D', 'S', 'Pass'] as const) expect(earnsAU(g), g).toBe(true);
    for (const g of ['F', 'U', 'Fail', 'MC', 'LOA', 'Exempted'] as const) expect(earnsAU(g), g).toBe(false);
    expect(earnsAU(undefined)).toBe(false);
  });

  it('counts planned modules, drops failed ones, and counts a repeated code once (earned beats planned, earlier beats later)', () => {
    const f = done('QA1003', 'F');
    const retake = done('QA1003', 'C');
    const planned = mod('QA1003');
    const later = done('QA1003', 'B');
    const { counted, ignored } = selectCountable(orderTerms([term('Y1S1', f), term('Y1S2', retake), term('Y2S1', later, planned)]));
    expect(counted.map((c) => [c.module.id, c.state])).toEqual([[retake.id, 'earned']]);
    expect(ignored.map((i) => i.module.id).sort()).toEqual([f.id, later.id, planned.id].sort());
    expect(ignored.find((i) => i.module.id === f.id)?.reason).toMatch(/does not earn AU/);
    expect(ignored.find((i) => i.module.id === later.id)?.reason).toMatch(/already counts in Y1S2/);
  });

  it('counts blank-code placeholders, each on its own', () => {
    const { counted } = selectCountable([term('Y1S1', mod('', { type: 'MPE' }), mod('', { type: 'MPE' }))]);
    expect(counted).toHaveLength(2);
  });
});

describe('assigning buckets', () => {
  it('uses the module category, and the catalogue for the ICC part (QA1003 is Professional Series)', async () => {
    const mods = [mod('QA1004'), mod('XX0000', { type: 'BDE' }), mod('CC0903', { type: 'ICC' }), mod('QA1003', { type: 'ICC' }), mod('HW0988', { type: 'ICC' }), mod('QA3920', { type: 'ICC', au: 10 })];
    const a = await assign([term('Y1S1', ...mods)]);
    expect(mods.map((m) => bucketOf(a, m.id)?.bucketId)).toEqual(['core', 'bde', 'icc.common', 'icc.professional', 'icc.professional', 'icc.professional']);
  });

  it('puts a multi-part ICC module with no catalogue entry in CSL, and an ICC module of unknown part in neither', async () => {
    const csl = mod('', { type: 'ICC', au: 3, part: 1 });
    const unknown = mod('QQ1234', { type: 'ICC' });
    const general = mod('QQ9999', { type: 'General' });
    const a = await assign([term('Y2S2', csl, unknown, general)]);
    expect(bucketOf(a, csl.id)?.bucketId).toBe('icc.csl');
    expect(bucketOf(a, unknown.id)).toMatchObject({ bucketId: 'icc', how: 'icc-unspecified' });
    expect(bucketOf(a, general.id)).toMatchObject({ bucketId: 'bde', how: 'general' });
  });

  it('a bucket the student chose wins, and an invalid choice is ignored', async () => {
    const x = mod('QA1004');
    const y = mod('QA1005');
    const a = await assign([term('Y1S1', x, y)], { [x.id]: 'bde', [y.id]: 'not-a-bucket' });
    expect(bucketOf(a, x.id)).toMatchObject({ bucketId: 'bde', how: 'override', overridden: true });
    expect(bucketOf(a, y.id)).toMatchObject({ bucketId: 'core', overridden: false });
  });

  it('lists the programme\'s leaf buckets', () => {
    expect(leafBucketIds(syntheticProgramme.buckets)).toEqual(['core', 'mpe', 'icc.common', 'icc.professional', 'icc.csl', 'bde']);
  });
});

describe('MPE slots, the level rule and spilling into BDE', () => {
  const l4 = ['QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4010', 'QA4011', 'QA4012'];
  const l3 = ['QA3000', 'QA3010', 'QA3020'];

  it('two level 3 and four level 4 fill all six slots (MPE-1 and MPE-2 take level 3)', async () => {
    const a3 = mpe(l3[0]!), a4 = mpe(l3[1]!);
    const fours = l4.slice(0, 4).map((c) => mpe(c));
    const a = await assign([term('Y3S1', a3, a4, ...fours)]);
    expect(a.mpeMet).toBe(true);
    expect(a.mpeSlots.map((s) => s.occupant?.code)).toEqual(['QA3000', 'QA3010', 'QA4000', 'QA4001', 'QA4002', 'QA4003']);
  });

  it('level 3 never blocks a level 4 slot: with one level 3 course, a level 4 course takes MPE-2', async () => {
    const mods = [mpe('QA3000'), ...l4.slice(0, 5).map((c) => mpe(c))];
    const a = await assign([term('Y3S1', ...mods)]);
    expect(a.mpeMet).toBe(true);
    expect(a.mpeSlots.map((s) => s.occupant?.code)).toEqual(['QA3000', 'QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4010']);
  });

  it('a third level 3 course cannot fill a level 4 slot, so the slot stays empty and the extra is "unplaced", not BDE', async () => {
    const mods = [mpe('QA3000'), mpe('QA3010'), mpe('QA3020'), ...l4.slice(0, 3).map((c) => mpe(c))];
    const a = await assign([term('Y3S1', ...mods)]);
    expect(a.mpeMet).toBe(false);
    expect(a.mpeSlots.map((s) => s.occupant?.code ?? null)).toEqual(['QA3000', 'QA3010', 'QA4000', 'QA4001', 'QA4002', null]);
    const extra = a.modules.find((m) => m.code === 'QA3020')!;
    expect(extra).toMatchObject({ bucketId: null, how: 'unplaced-mpe' });
    expect(extra.note).toMatch(/only once every MPE slot is filled/);
  });

  it('extras spill into BDE only once all six slots are filled', async () => {
    const mods = l4.map((c) => mpe(c)); // seven level 4 courses
    const a = await assign([term('Y3S1', ...mods)]);
    expect(a.mpeMet).toBe(true);
    const spilled = a.modules.filter((m) => m.how === 'mpe-spill');
    expect(spilled.map((m) => m.code)).toEqual(['QA4012']);
    expect(spilled[0]?.bucketId).toBe('bde');
    expect(a.modules.filter((m) => m.bucketId === 'mpe')).toHaveLength(6);
  });

  it('a level 3 extra beyond two spills to BDE when the level 4 slots are full', async () => {
    const mods = [mpe('QA3000'), mpe('QA3010'), mpe('QA3020'), ...l4.slice(0, 4).map((c) => mpe(c))];
    const a = await assign([term('Y3S1', ...mods)]);
    expect(a.mpeMet).toBe(true);
    expect(a.modules.find((m) => m.code === 'QA3020')).toMatchObject({ bucketId: 'bde', how: 'mpe-spill' });
  });

  it('earned courses take slots before planned ones', async () => {
    const planned = l4.slice(0, 6).map((c) => mpe(c));
    const earned = done('QA4012', 'B', { type: 'MPE' });
    const a = await assign([term('Y3S1', ...planned), term('Y4S1', earned)]);
    expect(a.mpeSlots.some((s) => s.occupant?.code === 'QA4012')).toBe(true);
    expect(a.modules.find((m) => m.code === 'QA4003' || m.code === 'QA4002' || m.code === 'QA4001')).toBeDefined();
    expect(a.modules.filter((m) => m.how === 'mpe-spill')).toHaveLength(1); // one planned course is pushed out
  });

  it('empty MPE placeholders hold the remaining slots but do not count as the requirement being met', async () => {
    const mods = [mpe('QA4000'), mpe('QA4001'), mpe('', { title: 'MPE slot' }), mpe('', { title: 'MPE slot' }), mpe('', { title: 'MPE slot' }), mpe('', { title: 'MPE slot' })];
    const a = await assign([term('Y3S1', ...mods)]);
    expect(a.mpeMet).toBe(false);
    expect(a.mpeSlots.filter((s) => s.occupant?.placeholder)).toHaveLength(4);
    expect(a.modules.filter((m) => m.bucketId === 'mpe')).toHaveLength(6);
  });

  it('the student can send an MPE to BDE by hand, and a BDE module to MPE', async () => {
    const m = mpe('QA4000');
    const b = mod('QA4001', { type: 'BDE' });
    const a = await assign([term('Y3S1', m, b)], { [m.id]: 'bde', [b.id]: 'mpe' });
    expect(bucketOf(a, m.id)).toMatchObject({ bucketId: 'bde', how: 'override' });
    expect(a.mpeSlots[0]?.occupant?.moduleId).toBe(b.id); // unknown level: cannot fill a slot
  });

  it('a course of unknown level cannot fill a slot', async () => {
    const a = await assign([term('Y3S1', mpe('QQ0001'))]);
    expect(a.modules[0]).toMatchObject({ bucketId: null, how: 'unplaced-mpe' });
    expect(a.modules[0]?.note).toMatch(/does not fit any MPE slot/);
  });
});

describe('degree audit: minimums, surplus and ICC', () => {
  async function templatePlan(): Promise<Plan> {
    const s = composeServices({ repo: new MemoryRepository({ now: () => 'x' }), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock: { now: () => 'x' }, ids: new CounterIdGenerator() });
    return (await s.planner.applyTemplate(null)).saved.plan;
  }

  it('the recommended schedule meets every minimum exactly, with no hard shortfall', async () => {
    const a = await audit(await templatePlan());
    expect(a.buckets.map((b) => [b.id, b.required, b.planned, b.shortfall])).toEqual([
      ['core', 65, 65, 0],
      ['mpe', 18, 18, 0],
      ['icc', 33, 33, 0],
      ['bde', 20, 20, 0],
    ]);
    expect(a.buckets[2]?.children?.map((c) => [c.id, c.planned])).toEqual([['icc.common', 14], ['icc.professional', 16], ['icc.csl', 3]]);
    expect(a.totalPlanned).toBe(syntheticProgramme.totalAU);
    expect(a.unmet.filter((u) => u.hard)).toEqual([]);
    expect(a.totalEarned).toBe(0);
  });

  it('the empty MPE places in the schedule are suggestions to fill, not failures', async () => {
    const a = await audit(await templatePlan());
    const open = a.unmet.filter((u) => u.kind === 'open-slot');
    expect(open).toHaveLength(1);
    expect(open[0]?.hard).toBe(false);
    expect(open[0]?.moduleIds).toHaveLength(6);
    expect(open[0]?.message).toBe('6 MPE places are still empty placeholders: pick the courses (at least 4 of the 6 must be QA4xxx; the first two may be QA3xxx).');
  });

  it('more than a minimum never warns: 22 AU of BDE and 138 AU in total are fine', async () => {
    const plan = await templatePlan();
    const extra = [mod('XX2001', { type: 'BDE' }), mod('XX2002', { type: 'BDE', au: 2 })]; // 20 + 5 = 25? placeholders already give 20
    const bigger: Plan = { ...plan, terms: plan.terms.map((t, i) => (i === 7 ? { ...t, modules: [...t.modules, ...extra] } : t)) };
    const a = await audit(bigger);
    const bde = a.buckets.find((b) => b.id === 'bde')!;
    expect(bde.planned).toBe(25);
    expect(bde.shortfall).toBe(0);
    expect(a.totalPlanned).toBe(141);
    expect(a.unmet.filter((u) => u.hard || u.bucketId === 'bde')).toEqual([]);
    const results = createDefaultRegistry().run(createRuleContext({ plan: bigger, programme: syntheticProgramme, settings, catalogue: [...catalogue.values()] }), 'audit');
    expect(results.filter((r) => r.severity === 'fail')).toEqual([]);
    expect(results.find((r) => r.ruleId === 'bucket-minimums')?.severity).toBe('pass');
  });

  it('a shortfall in any bucket is a hard item with the exact gap, and surplus elsewhere does not cover it', async () => {
    const plan = await templatePlan();
    const without = (code: string): Plan => ({ ...plan, terms: plan.terms.map((t) => ({ ...t, modules: t.modules.filter((m) => m.code !== code) })) });
    const a = await audit(without('QA3920')); // the 10 AU internship is in Professional Series
    const hard = a.unmet.filter((u) => u.hard);
    expect(hard).toHaveLength(1);
    expect(hard[0]?.message).toBe('Interdisciplinary Collaborative Core (ICC), Professional Series: 6 of 16 AU planned, 10 AU short.');
    expect(a.buckets[2]?.shortfall).toBe(10);
    // Core is untouched, and an extra 20 AU of Core cannot make up for the ICC gap
    const richer: Plan = { ...without('QA3920'), terms: without('QA3920').terms.map((t, i) => (i === 0 ? { ...t, modules: [...t.modules, mod('QA9999', { au: 20 })] } : t)) };
    const b = await audit(richer);
    expect(b.buckets[0]?.planned).toBe(85);
    expect(b.unmet.filter((u) => u.hard)).toHaveLength(1);
    const results = createDefaultRegistry().run(createRuleContext({ plan: richer, programme: syntheticProgramme, settings, catalogue: [...catalogue.values()] }), 'audit');
    const fails = results.filter((r) => r.severity === 'fail');
    expect(fails).toHaveLength(1);
    expect(fails[0]).toMatchObject({ ruleId: 'bucket-minimums' });
    expect(fails[0]?.fixHint).toMatch(/minimum for graduation/);
  });

  it('separates earned from planned AU', async () => {
    const a = await audit(planOf([term('Y1S1', done('QA1004', 'B', { au: 4 }), done('QA1005', 'F'), mod('QA1006'))]));
    const core = a.buckets[0]!;
    expect([core.earned, core.planned]).toEqual([4, 7]); // the F earns nothing and counts nowhere
    expect(a.assignment.ignored.map((i) => i.module.code)).toEqual(['QA1005']);
  });

  it('an ICC module of unknown part counts in the ICC total but in no part, and is suggested to be sorted', async () => {
    const a = await audit(planOf([term('Y1S1', mod('QQ1234', { type: 'ICC', au: 2 }))]));
    expect(a.buckets[2]?.planned).toBe(2);
    expect(a.buckets[2]?.children?.every((c) => c.planned === 0)).toBe(true);
    expect(a.unmet.some((u) => u.kind === 'advice' && /not known to be Common Core/.test(u.message))).toBe(true);
  });

  it('an empty plan fails every bucket by its full minimum', async () => {
    const a = await audit(planOf([]));
    expect(a.unmet.filter((u) => u.kind === 'bucket').map((u) => u.bucketId)).toEqual(['core', 'mpe', 'icc.common', 'icc.professional', 'icc.csl', 'bde']);
    const mpe = a.unmet.filter((u) => u.kind === 'mpe-slot');
    expect(mpe).toHaveLength(1); // one item about the number of MPE courses, not one per slot label
    expect(mpe[0]?.hard).toBe(true);
    expect(mpe[0]?.message).toBe('MPE: 0 of 6 MPE courses are planned, so 6 more are needed. At least 4 of the 6 must be QA4xxx (0 so far).');
  });

  it('audit rules do not appear among the planning results', async () => {
    const s = composeServices({ repo: new MemoryRepository({ now: () => 'x' }), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock: { now: () => 'x' }, ids: new CounterIdGenerator() });
    const planning = await s.planner.report(planOf([]), settings);
    expect(planning.results.filter((r) => ['bucket-minimums', 'mpe-slots', 'audit-suggestions', 'specialisation-pins', 'specialisation-targets', 'exchange-limits', 'honours-standing', 'requirement-checks'].includes(r.ruleId))).toEqual([]);
    const report = await s.audit.audit(planOf([]), settings);
    expect(report.results.every((r) => ['bucket-minimums', 'mpe-slots', 'audit-suggestions', 'specialisation-pins', 'specialisation-targets', 'exchange-limits', 'honours-standing', 'requirement-checks'].includes(r.ruleId))).toBe(true);
    expect(report.results.filter((r) => r.severity === 'fail').length).toBeGreaterThan(5);
  });
});

// ---- specialisations -------------------------------------------------------------------------------------------

const course = (code: string, specs: string[], over: Partial<SpecCourse> = {}): SpecCourse => ({ moduleId: code, code, title: code, au: 3, state: 'earned', specs, ...over });
const rules = { minCourses: 5, minAU: 15, maxAwarded: 2 };

describe('planSpecialisations', () => {
  it('awards a specialisation with 5 courses and 15 AU', () => {
    const p = planSpecialisations(['a', 'b', 'c', 'd', 'e'].map((c) => course(c, ['ai'])), ['ai', 'security'], rules);
    expect(p.awarded).toEqual(['ai']);
    expect(p.assignment['ai']).toHaveLength(5);
  });

  it('needs BOTH the course count and the AU', () => {
    const twoAU = (n: number) => Array.from({ length: n }, (_, i) => course(`c${i}`, ['ai'], { au: 2 }));
    expect(planSpecialisations(twoAU(5), ['ai'], rules).awarded).toEqual([]); // 5 courses but 10 AU
    expect(planSpecialisations(twoAU(7), ['ai'], rules).awarded).toEqual([]); // 14 AU
    expect(planSpecialisations(twoAU(8), ['ai'], rules).awarded).toEqual(['ai']); // 16 AU
    const fourCourses = Array.from({ length: 4 }, (_, i) => course(`d${i}`, ['ai'], { au: 10 }));
    expect(planSpecialisations(fourCourses, ['ai'], rules).awarded).toEqual([]); // 40 AU but 4 courses
  });

  it('a course shared by two specialisations counts toward only one of them', () => {
    const shared = [course('s1', ['ai', 'ds']), course('s2', ['ai', 'ds'])];
    const aiOnly = ['a1', 'a2', 'a3'].map((c) => course(c, ['ai']));
    const dsOnly = ['d1', 'd2', 'd3'].map((c) => course(c, ['ds']));
    const both = planSpecialisations([...shared, ...aiOnly, ...dsOnly], ['ai', 'ds'], rules);
    expect(both.awarded).toHaveLength(1); // each needs both shared courses
    expect(both.alternatives).toEqual([['ai'], ['ds']]);
    // with enough own courses in DS, the shared ones go to AI and both are awarded
    const dsFull = ['d1', 'd2', 'd3', 'd4', 'd5'].map((c) => course(c, ['ds']));
    const two = planSpecialisations([...shared, ...aiOnly, ...dsFull], ['ai', 'ds'], rules);
    expect(two.awarded).toEqual(['ai', 'ds']);
    const ids = Object.values(two.assignment).flat().map((c) => c.moduleId);
    expect(new Set(ids).size).toBe(ids.length); // nothing counted twice
    expect(two.assignment['ai']!.map((c) => c.moduleId).sort()).toEqual(['a1', 'a2', 'a3', 's1', 's2']);
  });

  it('awards at most the allowed number, preferring the set that uses the most courses', () => {
    const three = ['ai', 'sec', 'ds'].flatMap((s) => ['1', '2', '3', '4', '5', '6'].map((n) => course(`${s}${n}`, [s])));
    const p = planSpecialisations(three, ['ai', 'sec', 'ds'], rules);
    expect(p.awarded).toHaveLength(2);
    expect(p.alternatives).toHaveLength(3); // any pair works
    expect(planSpecialisations(three, ['ai', 'sec', 'ds'], { ...rules, maxAwarded: 3 }).awarded).toHaveLength(3);
    expect(planSpecialisations(three, ['ai', 'sec', 'ds'], { ...rules, maxAwarded: 1 }).awarded).toHaveLength(1);
    expect(planSpecialisations(three, ['ai', 'sec', 'ds'], { ...rules, maxAwarded: 0 }).awarded).toEqual([]);
  });

  it('settings drive the thresholds', () => {
    const four = ['a', 'b', 'c', 'd'].map((c) => course(c, ['ai']));
    expect(planSpecialisations(four, ['ai'], rules).awarded).toEqual([]);
    expect(planSpecialisations(four, ['ai'], { minCourses: 4, minAU: 12, maxAwarded: 2 }).awarded).toEqual(['ai']);
  });

  it('a pinned course counts toward its pinned specialisation only', () => {
    const shared = [course('s1', ['ai', 'ds'], { pinned: 'ds' }), course('s2', ['ai', 'ds'])];
    const ai = ['a1', 'a2', 'a3'].map((c) => course(c, ['ai']));
    const p = planSpecialisations([...shared, ...ai], ['ai'], rules);
    expect(p.awarded).toEqual([]); // s1 is pinned away, leaving 4 courses
    expect(standingOf([...shared, ...ai], 'ai', rules)).toMatchObject({ count: 4, au: 12, needCourses: 1, needAU: 3 });
    expect(standingOf([...shared, ...ai], 'ds', rules).count).toBe(2);
  });

  it('handles many shared courses exactly (no greedy mistakes)', () => {
    // 10 courses all in both specs: only 10 courses exist, 5 each is just enough
    const all = Array.from({ length: 10 }, (_, i) => course(`x${i}`, ['ai', 'ds']));
    const p = planSpecialisations(all, ['ai', 'ds'], rules);
    expect(p.awarded).toEqual(['ai', 'ds']);
    expect(p.assignment['ai']).toHaveLength(5);
    expect(planSpecialisations(all.slice(0, 9), ['ai', 'ds'], rules).awarded).toHaveLength(1);
  });
});

describe('specialisations in the degree audit', () => {
  const ai5 = ['QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4061'];

  it('counts earned and planned courses, and says what can be awarded now versus once the plan is done', async () => {
    const a = await audit(planOf([term('Y3S1', ...ai5.slice(0, 3).map((c) => done(c, 'B', { type: 'MPE' }))), term('Y4S1', ...ai5.slice(3).map((c) => mpe(c)))]));
    const ai = a.specs.find((s) => s.id === 'ai')!;
    expect(ai.awardedNow).toBe(false);
    expect(ai.standingEarned.count).toBe(3);
    expect(ai.achievable).toBe(true);
    expect(ai.counted).toHaveLength(5);
    expect(a.activePlan.awarded).toEqual(['ai']);
    expect(ai.standing).toMatchObject({ count: 5, au: 15, needCourses: 0, needAU: 0 });
  });

  it('awarded now once five earned courses are done; FGO-graded (S) courses count', async () => {
    const mods = ai5.map((c, i) => done(c, i === 0 ? 'S' : 'A', { type: 'MPE' }));
    const a = await audit(planOf([term('Y3S1', ...mods)]));
    expect(a.specs.find((s) => s.id === 'ai')?.awardedNow).toBe(true);
    expect(a.nowPlan.awarded).toEqual(['ai']);
  });

  it('courses read as BDE count too, but Core courses, placeholders and unplaced MPEs do not', async () => {
    const asBde = ai5.map((c) => mod(c, { type: 'BDE' })); // typed BDE: still on the AI list
    const a = await audit(planOf([term('Y3S1', ...asBde)]));
    expect(a.specs.find((s) => s.id === 'ai')?.achievable).toBe(true);
    const placeholders = Array.from({ length: 5 }, () => mod('', { type: 'BDE' }));
    expect((await audit(planOf([term('Y3S1', ...placeholders)]))).specs.every((s) => s.standing.count === 0)).toBe(true);
    const unplaced = mpe('QA3000'), more = ['QA3010', 'QA3020', 'QA3021'].map((c) => mpe(c));
    // four level 3 MPEs: two fit slots 1-2 and count, two are unplaced and do not
    const b = await audit(planOf([term('Y3S1', unplaced, ...more)]));
    expect(b.assignment.modules.filter((m) => m.how === 'unplaced-mpe')).toHaveLength(2);
    expect(b.specs.reduce((n, s) => n + s.standing.count, 0)).toBe(2); // QA3000 (ai) and QA3010 (security); the others do not count
  });

  it('an extra MPE that spills to BDE still counts toward a specialisation', async () => {
    const fours = ['QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4010', 'QA4011', 'QA4061'].map((c) => mpe(c));
    const a = await audit(planOf([term('Y3S1', ...fours)]));
    expect(a.assignment.modules.filter((m) => m.how === 'mpe-spill')).toHaveLength(1);
    expect(a.specs.find((s) => s.id === 'ai')?.standing.count).toBe(5); // 4000, 4001, 4002, 4003, 4061 (one of them may be the spilled one)
  });

  it('a pin moves a shared course to the chosen specialisation, and a bad pin is reported and ignored', async () => {
    const shared = mpe('QA4000'); // ai and data-science
    const plan = planOf([term('Y3S1', shared)], { specialisationOverrides: { [shared.id]: 'data-science' } });
    const a = await audit(plan);
    expect(a.specs.find((s) => s.id === 'ai')?.standing.count).toBe(0);
    expect(a.specs.find((s) => s.id === 'data-science')?.standing.count).toBe(1);
    const bad = await audit(planOf([term('Y3S1', shared)], { specialisationOverrides: { [shared.id]: 'hpc' } }));
    expect(bad.invalidPins).toEqual([{ moduleId: shared.id, code: 'QA4000', specId: 'hpc' }]);
    expect(bad.specs.find((s) => s.id === 'ai')?.standing.count).toBe(1); // the pin is ignored
    const results = createDefaultRegistry().run(createRuleContext({ plan: planOf([term('Y3S1', shared)], { specialisationOverrides: { [shared.id]: 'hpc' } }), programme: syntheticProgramme, settings, catalogue: [...catalogue.values()] }), 'audit');
    expect(results.find((r) => r.ruleId === 'specialisation-pins')).toMatchObject({ severity: 'warn' });
  });

  it('flags a specialisation that meets the minimums but was left out because only two can be awarded', async () => {
    const lists = {
      ai: ['QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4061'],
      security: ['QA4010', 'QA4011', 'QA4012', 'QA4013', 'QA4014'],
      hpc: ['QA4050', 'QA4051', 'QA4052', 'QA4054', 'QA4055'],
    };
    // 15 MPE-typed courses: six fill slots, nine spill to BDE; all still count toward specialisations
    const mods = Object.values(lists).flat().map((c) => mpe(c));
    const a = await audit(planOf([term('Y3S1', ...mods)]));
    expect(a.activePlan.awarded).toHaveLength(2);
    const left = a.specs.filter((s) => s.leftOut).map((s) => s.id);
    expect(left).toHaveLength(1);
  });
});

describe('overrides through the service', () => {
  const clock = { now: () => '2026-03-04T05:06:07.000Z' };
  const setup = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
  const base = { title: 'x', au: 3, type: 'MPE' as const, gradingType: 'letter' as const, status: 'planned' as const };

  it('saves a bucket choice and a pin, and clears them again', async () => {
    const s = setup();
    let cur = await s.planner.addTerm(null, 'Y3S1');
    cur = await s.planner.addModule(cur, cur.plan.terms[0]!.id, { ...base, code: 'QA4000' });
    const id = cur.plan.terms[0]!.modules[0]!.id;
    cur = await s.audit.setBucket(cur, id, 'bde');
    expect(cur.plan.bucketOverrides).toEqual({ [id]: 'bde' });
    cur = await s.audit.setSpecialisation(cur, id, 'data-science');
    expect(cur.plan.specialisationOverrides).toEqual({ [id]: 'data-science' });
    const report = await s.audit.audit(cur.plan, syntheticProgramme.defaults);
    expect(report.audit.assignment.modules[0]).toMatchObject({ bucketId: 'bde', overridden: true });
    cur = await s.audit.setBucket(cur, id, null);
    cur = await s.audit.setSpecialisation(cur, id, null);
    expect(cur.plan.bucketOverrides).toEqual({});
    expect(cur.plan.specialisationOverrides).toEqual({});
  });

  it('refuses a bucket or specialisation that does not exist, and an unknown module, without saving', async () => {
    const s = setup();
    let cur = await s.planner.addTerm(null, 'Y3S1');
    cur = await s.planner.addModule(cur, cur.plan.terms[0]!.id, { ...base, code: 'QA4000' });
    const id = cur.plan.terms[0]!.modules[0]!.id;
    expect(() => s.audit.setBucket(cur, id, 'nope')).toThrow(PlanEditError);
    expect(() => s.audit.setBucket(cur, id, 'icc')).toThrow(PlanEditError); // only leaf buckets can be chosen
    expect(() => s.audit.setSpecialisation(cur, id, 'nope')).toThrow(PlanEditError);
    expect(() => s.audit.setBucket(cur, 'zzz', 'bde')).toThrow(/no longer exists/);
    expect((await s.plans.load())?.revision).toBe(cur.revision);
  });

  it('lists the choosable buckets with readable labels', () => {
    const labels = setup().audit.bucketChoices();
    expect(labels.map((b) => b.id)).toEqual(['core', 'mpe', 'icc.common', 'icc.professional', 'icc.csl', 'bde']);
    expect(labels[3]?.label).toMatch(/Professional Series/);
  });

  it('pure edits do not mutate their input', () => {
    const plan = planOf([term('Y1S1', mod('QA1004'))]);
    const id = plan.terms[0]!.modules[0]!.id;
    const frozen = JSON.stringify(plan);
    setBucketOverride(plan, id, 'bde', ['core', 'bde']);
    setSpecialisationOverride(plan, id, 'ai', ['ai']);
    expect(JSON.stringify(plan)).toBe(frozen);
  });
});

void ({} as ModuleType);
