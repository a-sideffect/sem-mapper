import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { buildDegreeAudit, planSpecialisations, type SpecCourse } from '../src/domain/audit';
import { addExchangeMapping, removeExchangeMapping, setTermMode, updateExchangeMapping, validateExchangeInput, type ExchangeInput } from '../src/domain/exchange/edit';
import { withExchangeModules } from '../src/domain/exchange/effective';
import { emptyPlan } from '../src/domain/plan/edit';
import { fillFromTemplate } from '../src/domain/plan/template';
import { PlanEditError, moveModule, removeTerm } from '../src/domain/plan/planEdit';
import { orderTerms } from '../src/domain/plan/termOrder';
import { validatePlan } from '../src/domain/plan/validate';
import { createRuleContext } from '../src/domain/rules/Rule';
import { createDefaultRegistry } from '../src/domain/rules/registrations';
import type { Grade, ModuleDef, Plan, PlanModule, Settings, Term } from '../src/domain/model';

const clock = { now: () => '2026-03-04T05:06:07.000Z' };
const services = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
const catalogueList: ModuleDef[] = [];
const catalogue = new Map<string, ModuleDef>();
const settings = syntheticProgramme.defaults;
async function init() {
  if (catalogueList.length === 0) {
    catalogueList.push(...(await syntheticCatalogueSource().load()));
    catalogueList.forEach((m) => catalogue.set(m.code.toUpperCase(), m));
  }
}
const ids = () => { const g = new CounterIdGenerator(); return (p: string) => g.next(p); };
const tpl = async (): Promise<Plan> => (await services().planner.applyTemplate(null)).saved.plan;
const run = async (plan: Plan, ruleId: string, s: Settings = settings) => {
  await init();
  return createDefaultRegistry().run(createRuleContext({ plan, programme: syntheticProgramme, settings: s, catalogue: catalogueList })).filter((r) => r.ruleId === ruleId);
};
const slot = (p: Plan, s: string) => p.terms.find((t) => t.slot === s) as Term;
const mod = (code: string, over: Partial<PlanModule> = {}): PlanModule => ({ id: `s-${code}-${Math.random().toString(36).slice(2, 7)}`, code, title: code, au: 3, type: 'MPE', gradingType: 'letter', status: 'planned', ...over });
const withTerm = (p: Plan, s: string, f: (t: Term) => Term): Plan => ({ ...p, terms: p.terms.map((t) => (t.slot === s ? f(t) : t)) });
const ex = (termId: string, over: Partial<ExchangeInput> = {}): ExchangeInput => ({
  termId, hostCode: 'CS101', hostTitle: 'Algorithms', hostAU: 3, target: { kind: 'bucket', bucket: 'bde' }, status: 'approved', ...over,
});
const withEx = (p: Plan, inputs: ExchangeInput[]): Plan => {
  const next = ids();
  return inputs.reduce((acc, i) => addExchangeMapping(acc, i, next), p);
};
const audit = async (plan: Plan) => {
  await init();
  return buildDegreeAudit({ plan, terms: orderTerms(plan.terms), catalogue, programme: syntheticProgramme, settings });
};
const severities = (r: { severity: string }[]) => r.map((x) => x.severity);

describe('exchange modules: editing', () => {
  it('adds, updates and removes a host module, normalising the codes', async () => {
    const p = await tpl();
    const t = slot(p, 'Y3S1').id;
    const added = addExchangeMapping(p, ex(t, { hostCode: ' cs101 ', target: { kind: 'equivalent', code: ' qa4001 ' } }), ids());
    expect(added.exchangeMappings[0]).toMatchObject({ hostCode: 'CS101', target: { kind: 'equivalent', code: 'QA4001' }, status: 'approved' });
    const id = added.exchangeMappings[0]!.id;
    const upd = updateExchangeMapping(added, id, ex(t, { status: 'pending', grade: 'Pass', hostAU: 4 }));
    expect(upd.exchangeMappings[0]).toMatchObject({ status: 'pending', grade: 'Pass', hostAU: 4 });
    expect(updateExchangeMapping(upd, id, ex(t, { grade: '' })).exchangeMappings[0]?.grade).toBeUndefined();
    expect(removeExchangeMapping(upd, id).exchangeMappings).toEqual([]);
    expect(validatePlan(upd)).toEqual([]);
  });

  it('refuses a bad host module with the reasons, and unknown ids and terms', async () => {
    const p = await tpl();
    const t = slot(p, 'Y3S1').id;
    expect(validateExchangeInput(ex(t, { hostCode: ' ', hostAU: 0 }))).toEqual(['Enter the host module code.', 'Enter the AU credited, above 0.']);
    expect(validateExchangeInput(ex(t, { target: { kind: 'equivalent', code: ' ' } }))).toEqual(['Enter the NTU module it is equivalent to.']);
    expect(() => addExchangeMapping(p, ex('nope'), ids())).toThrow(/term no longer exists/);
    expect(() => updateExchangeMapping(p, 'zzz', ex(t))).toThrow(PlanEditError);
    expect(() => removeExchangeMapping(p, 'zzz')).toThrow(PlanEditError);
  });

  it('removing a mapping or its term cleans the overrides that pointed at it', async () => {
    const p0 = await tpl();
    const t = slot(p0, 'Y3S1').id;
    const p = withEx(p0, [ex(t)]);
    const id = p.exchangeMappings[0]!.id;
    const marked = { ...p, bucketOverrides: { [id]: 'core' }, specialisationOverrides: { [id]: 'ai' } };
    expect(removeExchangeMapping(marked, id)).toMatchObject({ bucketOverrides: {}, specialisationOverrides: {} });
    expect(removeTerm(marked, t)).toMatchObject({ exchangeMappings: [], bucketOverrides: {}, specialisationOverrides: {} });
  });

  it('sets the semester type', async () => {
    const p = await tpl();
    const t = slot(p, 'Y3S1').id;
    expect(setTermMode(p, t, 'exchange').terms.find((x) => x.id === t)?.mode).toBe('exchange');
    expect(() => setTermMode(p, 'nope', 'exchange')).toThrow(PlanEditError);
    expect(() => setTermMode(p, t, 'holiday' as never)).toThrow(PlanEditError);
  });
});

describe('exchange modules: what counts', () => {
  it('counts approved modules only; pending, rejected, failed and orphaned ones are listed with a reason', async () => {
    await init();
    const p0 = await tpl();
    const t = slot(p0, 'Y3S1').id;
    let p = withEx(p0, [ex(t, { hostCode: 'A' }), ex(t, { hostCode: 'B', status: 'pending' }), ex(t, { hostCode: 'C', status: 'rejected' }), ex(t, { hostCode: 'D', grade: 'Fail' }), ex(t, { hostCode: 'E', grade: 'Pass' })]);
    p = { ...p, exchangeMappings: [...p.exchangeMappings, { ...p.exchangeMappings[0]!, id: 'orphan', hostCode: 'F', termId: 'gone' }] };
    const r = withExchangeModules(orderTerms(p.terms), p, catalogue);
    expect([...r.info.values()].map((i) => i.hostCode)).toEqual(['A', 'E']);
    expect(r.excluded.map((e) => [e.mapping.hostCode, e.reason])).toEqual([
      ['B', 'Not counted until it is approved.'], ['C', 'Rejected: it does not count.'], ['D', 'Failed: it earns no AU.'], ['F', 'Its semester no longer exists.'],
    ]);
    const mods = r.terms.find((x) => x.id === t)!.modules.filter((m) => m.id.startsWith('ex-'));
    expect(mods.map((m) => [m.status, m.gradingType, m.grade ?? null])).toEqual([['planned', 'pass-fail', null], ['completed', 'pass-fail', 'Pass']]);
  });

  it('maps the target to a category: bucket, MPE, generic MPE, or an NTU equivalent with its own type', async () => {
    await init();
    const p0 = await tpl();
    const t = slot(p0, 'Y3S1').id;
    const p = withEx(p0, [
      ex(t, { target: { kind: 'bucket', bucket: 'core' } }), ex(t, { target: { kind: 'bucket', bucket: 'icc' } }), ex(t, { target: { kind: 'bucket', bucket: 'mpe' } }),
      ex(t, { target: { kind: 'bucket', bucket: 'generic-mpe' } }), ex(t, { target: { kind: 'equivalent', code: 'QA4001' } }), ex(t, { target: { kind: 'equivalent', code: 'QQ0000' } }),
    ]);
    const r = withExchangeModules(orderTerms(p.terms), p, catalogue);
    const added = r.terms.find((x) => x.id === t)!.modules.filter((m) => m.id.startsWith('ex-'));
    expect(added.map((m) => [m.type, m.code])).toEqual([['Core', ''], ['ICC', ''], ['MPE', ''], ['MPE', ''], ['MPE', 'QA4001'], ['General', 'QQ0000']]);
    expect([...r.info.values()].map((i) => [i.generic, i.wildcardMpe])).toEqual([[false, false], [false, false], [false, true], [true, true], [false, false], [false, false]]);
  });
});

describe('exchange modules in the degree audit', () => {
  it('counts toward the bucket they were mapped to, earned once passed, and never reaches the GPA tools', async () => {
    const s = services();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const y3s1 = slot(cur.plan, 'Y3S1').id;
    const before = s.gpa.summarize(cur.plan, settings);
    cur = await s.planner.addExchange(cur, ex(y3s1, { target: { kind: 'bucket', bucket: 'core' }, hostAU: 4, grade: 'Pass' }));
    const a = await audit(cur.plan);
    const core = a.buckets.find((b) => b.id === 'core')!;
    expect(core.planned).toBe(69); // 65 + 4
    expect(core.earned).toBe(4);
    expect(a.assignment.modules.find((m) => m.exchange)).toMatchObject({ bucketId: 'core', state: 'earned', type: 'Core' });
    const after = s.gpa.summarize(cur.plan, settings);
    expect(after.cgpa).toBe(before.cgpa);
    expect(after.overall).toEqual(before.overall);
    expect(after.fgo).toEqual(before.fgo);
  });

  it('a generic MPE fills any MPE slot, even one that needs level 4; a pending one does not count', async () => {
    const s = services();
    let cur = await s.planner.addTerm(null, 'Y3S1');
    const t = cur.plan.terms[0]!.id;
    cur = await s.planner.addExchange(cur, ex(t, { hostCode: 'X1', target: { kind: 'bucket', bucket: 'generic-mpe' } }));
    cur = await s.planner.addExchange(cur, ex(t, { hostCode: 'X2', target: { kind: 'bucket', bucket: 'generic-mpe' }, status: 'pending' }));
    const a = await audit(cur.plan);
    expect(a.assignment.mpeSlots.filter((x) => x.occupant).map((x) => x.slotId)).toEqual(['MPE-1']);
    // with six slots to fill and only wildcards, it takes MPE-1 first; real level 4 courses take the strict slots first
    let withReal = cur;
    for (const c of ['QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4010']) {
      withReal = await s.planner.addModule(withReal, t, { code: c, title: c, au: 3, type: 'MPE', gradingType: 'letter', status: 'planned' });
    }
    const b = await audit(withReal.plan);
    expect(b.assignment.mpeMet).toBe(true);
    expect(b.assignment.mpeSlots.map((x) => x.occupant?.code || 'X1')).toHaveLength(6);
    expect(a.unmet.some((u) => /X2/.test(u.message) && /not counted until it is approved/i.test(u.message))).toBe(true);
    expect(a.exchangeExcluded.map((e) => e.mapping.hostCode)).toEqual(['X2']);
  });

  it('an NTU equivalent counts as that course: its category, level and specialisation lists', async () => {
    const p0 = await tpl();
    const t = slot(p0, 'Y3S1').id;
    const p = withEx(p0, [ex(t, { target: { kind: 'equivalent', code: 'QA4001' } })]);
    const a = await audit(p);
    const m = a.assignment.modules.find((x) => x.exchange)!;
    expect(m).toMatchObject({ code: 'QA4001', type: 'MPE', level: 4, bucketId: 'mpe' });
    expect(m.specialisations).toEqual(['ai']);
    expect(a.specs.find((x) => x.id === 'ai')?.standing.count).toBe(1);
  });

  it('a generic MPE counts toward a specialisation only when the student pins it', async () => {
    const p0 = await tpl();
    const t = slot(p0, 'Y3S1').id;
    const p = withEx(p0, [ex(t, { target: { kind: 'bucket', bucket: 'generic-mpe' } })]);
    expect((await audit(p)).specs.every((s) => s.standing.count === 0)).toBe(true);
    const id = p.exchangeMappings[0]!.id;
    const a = await audit({ ...p, specialisationOverrides: { [id]: 'security' } });
    expect(a.specs.find((s) => s.id === 'security')?.standing.count).toBe(1);
    const bad = await audit({ ...p, specialisationOverrides: { [id]: 'nope' } });
    expect(bad.invalidPins).toHaveLength(1);
  });

  it('the student can move an exchange host module to another bucket by hand', async () => {
    const p0 = await tpl();
    const p = withEx(p0, [ex(slot(p0, 'Y3S1').id, { target: { kind: 'bucket', bucket: 'icc' }, hostAU: 2 })]);
    const id = p.exchangeMappings[0]!.id;
    expect((await audit(p)).assignment.modules.find((m) => m.moduleId === id)).toMatchObject({ bucketId: 'icc', how: 'icc-unspecified' });
    const moved = await audit({ ...p, bucketOverrides: { [id]: 'icc.common' } });
    expect(moved.assignment.modules.find((m) => m.moduleId === id)).toMatchObject({ bucketId: 'icc.common', overridden: true });
  });
});

describe('specialisation limits on exchange courses', () => {
  const c = (code: string, specs: string[], over: Partial<SpecCourse> = {}): SpecCourse => ({ moduleId: code, code, title: code, au: 3, state: 'earned', specs, ...over });
  const rules = { minCourses: 5, minAU: 15, maxAwarded: 2, maxPassFailPerSpec: 2, maxGenericPerSpec: 1, maxGenericTotal: 2 };

  it('at most two pass/fail MPEs count toward one specialisation', () => {
    const normal = ['n1', 'n2', 'n3'].map((x) => c(x, ['ai']));
    const pf = (n: number) => Array.from({ length: n }, (_, i) => c(`p${i}`, ['ai'], { passFail: true }));
    expect(planSpecialisations([...normal, ...pf(2)], ['ai'], rules).awarded).toEqual(['ai']);
    expect(planSpecialisations([...normal, ...pf(3)], ['ai'], rules).awarded).toEqual(['ai']); // the third is simply not counted
    expect(planSpecialisations([...normal.slice(0, 2), ...pf(3)], ['ai'], rules).awarded).toEqual([]); // 2 + 2 counted = 4 < 5
    const plan = planSpecialisations([...normal, ...pf(3)], ['ai'], rules);
    expect(plan.assignment['ai']!.filter((x) => x.passFail)).toHaveLength(2);
  });

  it('at most one generic MPE per specialisation, and two in total', () => {
    const own = (s: string) => ['1', '2', '3', '4'].map((n) => c(`${s}${n}`, [s]));
    const g = (id: string, spec: string) => c(id, [spec], { passFail: true, generic: true, pinned: spec });
    // one generic completes AI (4 + 1), a second generic on the same spec does not help
    expect(planSpecialisations([...own('ai'), g('g1', 'ai')], ['ai'], rules).awarded).toEqual(['ai']);
    expect(planSpecialisations([...own('ai').slice(0, 3), g('g1', 'ai'), g('g2', 'ai')], ['ai'], rules).awarded).toEqual([]);
    // two specialisations, one generic each: fine (2 in total)
    expect(planSpecialisations([...own('ai'), ...own('sec'), g('g1', 'ai'), g('g2', 'sec')], ['ai', 'sec'], rules).awarded).toEqual(['ai', 'sec']);
    // three specialisations each needing a generic: only two generics can count in total
    const three = [...own('ai'), ...own('sec'), ...own('ds'), g('g1', 'ai'), g('g2', 'sec'), g('g3', 'ds')];
    const p = planSpecialisations(three, ['ai', 'sec', 'ds'], { ...rules, maxAwarded: 3 });
    expect(p.awarded).toHaveLength(2);
  });

  it('with no limits set the courses count freely', () => {
    const pf = Array.from({ length: 5 }, (_, i) => c(`p${i}`, ['ai'], { passFail: true, generic: true }));
    expect(planSpecialisations(pf, ['ai'], { minCourses: 5, minAU: 15, maxAwarded: 2 }).awarded).toEqual(['ai']);
  });

  it('the limits come from Settings in the audit', async () => {
    const p0 = await tpl();
    const t = slot(p0, 'Y3S1').id;
    const five = ['QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4061'];
    const p = withEx(p0, five.map((code) => ex(t, { hostCode: code, target: { kind: 'equivalent', code } })));
    await init();
    const free = buildDegreeAudit({ plan: p, terms: orderTerms(p.terms), catalogue, programme: syntheticProgramme, settings: { ...settings, requirementOverrides: { specialisations: { maxPassFailPerList: 99 } } } });
    expect(free.specs.find((s) => s.id === 'ai')?.achievable).toBe(true);
    const limited = await audit(p); // default: at most 2 pass/fail MPEs per specialisation
    expect(limited.specs.find((s) => s.id === 'ai')?.achievable).toBe(false);
    expect(limited.specs.find((s) => s.id === 'ai')?.standing.count).toBe(5); // on its own it looks complete; the limit is what stops it
  });
});

describe('rule: internship term', () => {
  it('the recommended schedule passes (QA3920 alone in Y3S2, letter graded)', async () => {
    expect(severities(await run(await tpl(), 'internship-term'))).toEqual(['pass']);
  });

  it('the internship semester can hold nothing else, wherever it is moved to', async () => {
    const p = await tpl();
    const internship = slot(p, 'Y3S2').modules[0]!;
    const crowded = withTerm(p, 'Y3S2', (t) => ({ ...t, modules: [...t.modules, mod('QA4000')] }));
    const r = await run(crowded, 'internship-term');
    expect(r[0]).toMatchObject({ severity: 'warn', termIds: [slot(p, 'Y3S2').id] });
    expect(r[0]?.message).toBe('Year 3 Semester 2 (Y3S2) holds the internship, so it can hold nothing else (QA4000).');
    // moved into Y4S1 next to the FYP: that term is now the internship semester and is crowded
    const moved = moveModule(p, internship.id, slot(p, 'Y4S1').id);
    expect(severities(await run(moved, 'internship-term'))).toEqual(['warn']);
  });

  it('a special term holding only the internship is fine', async () => {
    const s = services();
    let cur = (await s.planner.applyTemplate(null)).saved;
    cur = await s.planner.addSpecialTerm(cur, slot(cur.plan, 'Y2S2').id, 'Summer');
    const sp = cur.plan.terms.find((t) => t.kind === 'special')!;
    const internship = slot(cur.plan, 'Y3S2').modules[0]!;
    cur = await s.planner.moveModule(cur, internship.id, sp.id);
    expect(severities(await run(cur.plan, 'internship-term'))).toEqual(['pass']);
  });

  it('warns when a semester is marked as an internship but has none, and when the internship is pass/fail', async () => {
    const p = await tpl();
    expect((await run(setTermMode(p, slot(p, 'Y1S1').id, 'internship'), 'internship-term'))[0]?.message).toMatch(/marked as an internship semester but has no QA3920/);
    const pf = withTerm(p, 'Y3S2', (t) => ({ ...t, modules: t.modules.map((m) => ({ ...m, gradingType: 'pass-fail' as const })) }));
    expect((await run(pf, 'internship-term'))[0]?.message).toMatch(/letter-graded and counts toward CGPA/);
  });

  it('exchange modules in the internship semester count as "something else"', async () => {
    const p = await tpl();
    const r = await run(withEx(p, [ex(slot(p, 'Y3S2').id, { hostCode: 'ZZ9' })]), 'internship-term');
    expect(r[0]?.message).toMatch(/nothing else \(ZZ9\)/);
  });
});

describe('rule: CSL', () => {
  const cslOf = (p: Plan) => p.terms.flatMap((t) => t.modules.filter((m) => m.type === 'ICC' && m.part !== undefined && m.code === '').map((m) => ({ m, t })));

  it('the recommended schedule passes (part 1 in Y2S2 with 0 AU, part 2 in Y3S1 with all 3 AU)', async () => {
    const p = await tpl();
    expect(cslOf(p).map((c) => [c.t.slot, c.m.part, c.m.au])).toEqual([['Y2S2', 1, 0], ['Y3S1', 2, 3]]);
    expect(severities(await run(p, 'csl-parts'))).toEqual(['pass']);
  });

  it('the counted part is a programme setting: Part 1 gives 3/0, and a plan built for one setting warns under the other', async () => {
    const part1: Settings = { ...settings, requirementOverrides: { csl: { countedInPart: 1 } } };
    const p = await tpl(); // built with the default (part 2)
    const r = await run(p, 'csl-parts', part1);
    expect(r.map((x) => x.message)).toEqual([
      'CSL part 1 should be 3 AU (all 3 AU count in part 1 and part 2 is 0 AU), but it is 0.',
      'CSL part 2 should be 0 AU (all 3 AU count in part 1 and part 2 is 0 AU), but it is 3.',
    ]);
    // a schedule filled in under the Part 1 setting puts the AU in part 1 and passes
    const built = fillFromTemplate(emptyPlan('main', syntheticProgramme.id), syntheticProgramme, catalogue, {}, ids(), part1).plan;
    expect(cslOf(built).map((c) => [c.m.part, c.m.au])).toEqual([[1, 3], [2, 0]]);
    expect(severities(await run(built, 'csl-parts', part1))).toEqual(['pass']);
  });

  it('part 2 must be in the very next regular semester; special terms in between are skipped', async () => {
    const s = services();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const [p1, p2] = [cslOf(cur.plan)[0]!, cslOf(cur.plan)[1]!];
    // a special term between Y2S2 and Y3S1 does not break "consecutive"
    cur = await s.planner.addSpecialTerm(cur, slot(cur.plan, 'Y2S2').id, 'Summer');
    expect(severities(await run(cur.plan, 'csl-parts'))).toEqual(['pass']);
    // two semesters apart does
    const far = moveModule(cur.plan, p2.m.id, slot(cur.plan, 'Y3S2').id);
    const r = await run(far, 'csl-parts');
    expect(r.some((x) => /consecutive regular semesters/.test(x.message))).toBe(true);
    void p1;
  });

  it('neither part may be in an internship or exchange semester', async () => {
    const p = await tpl();
    const [p1, p2] = cslOf(p);
    const inIntern = await run(moveModule(p, p2!.m.id, slot(p, 'Y3S2').id), 'csl-parts');
    expect(inIntern.some((x) => /part 2 is in Year 3 Semester 2 \(Y3S2\), which is an internship semester/.test(x.message))).toBe(true);
    const exchange = await run(setTermMode(p, p1!.t.id, 'exchange'), 'csl-parts');
    expect(exchange.some((x) => /part 1 is in Year 2 Semester 2 \(Y2S2\), which is an exchange semester/.test(x.message))).toBe(true);
    const viaHost = await run(withEx(p, [ex(p1!.t.id)]), 'csl-parts');
    expect(viaHost.some((x) => /exchange semester/.test(x.message))).toBe(true);
  });

  it('checks the AU split and that both parts exist', async () => {
    const p = await tpl();
    const [, p2] = cslOf(p);
    const wrong = withTerm(p, 'Y3S1', (t) => ({ ...t, modules: t.modules.map((m) => (m.id === p2!.m.id ? { ...m, au: 2 } : m)) }));
    expect((await run(wrong, 'csl-parts'))[0]?.message).toBe('CSL part 2 should be 3 AU (all 3 AU count in part 2 and part 1 is 0 AU), but it is 2.');
    const noPart2 = withTerm(p, 'Y3S1', (t) => ({ ...t, modules: t.modules.filter((m) => !(m.type === 'ICC' && m.part === 2)) }));
    expect((await run(noPart2, 'csl-parts'))[0]?.message).toBe('CSL part 2 is missing.');
  });

  it('is quiet until CSL is planned at all', async () => {
    expect(severities(await run(emptyPlan('main', 'sample-ay2025'), 'csl-parts'))).toEqual(['pass']);
  });
});

describe('rule: FYP', () => {
  it('the recommended schedule passes', async () => {
    expect(severities(await run(await tpl(), 'fyp-parts'))).toEqual(['pass']);
  });

  it('warns for a missing part, a part in the wrong semester, or the wrong AU', async () => {
    const p = await tpl();
    const noPart2 = withTerm(p, 'Y4S2', (t) => ({ ...t, modules: t.modules.filter((m) => m.code !== 'QA4079') }));
    expect((await run(noPart2, 'fyp-parts'))[0]?.message).toBe('QA4079 part 2 is missing: it belongs in Y4S2.');
    const fyp2 = slot(p, 'Y4S2').modules.find((m) => m.code === 'QA4079')!;
    const wrongSem = moveModule(p, fyp2.id, slot(p, 'Y4S1').id);
    expect((await run(wrongSem, 'fyp-parts')).some((x) => /part 2 is in Year 4 Semester 1 \(Y4S1\), but the programme puts it in Y4S2/.test(x.message))).toBe(true);
    const wrongAU = withTerm(p, 'Y4S1', (t) => ({ ...t, modules: t.modules.map((m) => (m.code === 'QA4079' ? { ...m, au: 6 } : m)) }));
    expect((await run(wrongAU, 'fyp-parts'))[0]?.message).toBe('QA4079 part 1 is 6 AU, but the programme gives 4 AU.');
  });
});

describe('rule: exchange', () => {
  it('an exchange in the last semester (Y4S2) delays graduation, however it is marked', async () => {
    const p = await tpl();
    const byMode = await run(setTermMode(p, slot(p, 'Y4S2').id, 'exchange'), 'exchange-last-semester');
    expect(byMode[0]).toMatchObject({ severity: 'warn' });
    expect(byMode[0]?.message).toBe('Exchange in Year 4 Semester 2 (Y4S2) will delay your graduation: the exchange results cannot be confirmed in time, because confirmation comes after the year-end convocation in July.');
    const byHost = await run(withEx(p, [ex(slot(p, 'Y4S2').id)]), 'exchange-last-semester');
    expect(severities(byHost)).toEqual(['warn']);
    expect(severities(await run(withEx(p, [ex(slot(p, 'Y3S1').id)]), 'exchange-last-semester'))).toEqual(['pass']);
    expect(severities(await run(p, 'exchange-last-semester'))).toEqual(['pass']);
  });

  it('eligibility thresholds are blank by default, so nothing is checked and nothing is invented', async () => {
    expect(settings.exchange).toEqual({ minCGPA: null, minYearOfStudy: null, minAUCompleted: null });
    const p = withEx(await tpl(), [ex(slot(await tpl(), 'Y2S1').id)]);
    const r = await run(p, 'exchange-eligibility');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ severity: 'pass' });
    expect(r[0]?.message).toMatch(/No eligibility thresholds are set in Settings/);
  });

  it('checks the thresholds that are set, using what the student has BEFORE the exchange', async () => {
    const s = services();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const y1 = slot(cur.plan, 'Y1S1');
    const done = (id: string, grade: Grade) => (m: PlanModule) => (m.id === id ? { ...m, status: 'completed' as const, grade } : m);
    // two completed Y1S1 modules: B (3.5) and C (2.0), 3 AU each
    const [a, b] = [y1.modules[1]!, y1.modules[2]!];
    cur = { ...cur, plan: withTerm(cur.plan, 'Y1S1', (t) => ({ ...t, modules: t.modules.map(done(a.id, 'B')).map(done(b.id, 'C')) })) };
    const y2s1 = slot(cur.plan, 'Y2S1').id;
    const plan = withEx(cur.plan, [ex(y2s1)]);
    const thr = (over: Partial<Settings['exchange']>): Settings => ({ ...settings, exchange: { ...settings.exchange, ...over } });
    // CGPA before: (3.5*4 + 2.0*3) / 7 = 2.857 (QA1004 is 4 AU, QA1005 is 3 AU)
    expect((await run(plan, 'exchange-eligibility', thr({ minCGPA: 3.0 })))[0]?.message).toMatch(/Year 2 Semester 1 \(Y2S1\): CGPA before it is 2\.86, below the minimum 3/);
    expect(severities(await run(plan, 'exchange-eligibility', thr({ minCGPA: 2.5 })))).toEqual(['pass']);
    expect((await run(plan, 'exchange-eligibility', thr({ minYearOfStudy: 3 })))[0]?.message).toMatch(/it is in Year 2, below the minimum Year 3/);
    expect((await run(plan, 'exchange-eligibility', thr({ minAUCompleted: 40 })))[0]?.message).toMatch(/7 AU are completed before it, below the minimum 40/);
    expect(severities(await run(plan, 'exchange-eligibility', thr({ minAUCompleted: 7, minYearOfStudy: 2 })))).toEqual(['pass']);
    // with no graded modules before it a CGPA threshold cannot be checked, which is said plainly
    const fresh = withEx(await tpl(), [ex(slot(await tpl(), 'Y1S2').id)]);
    expect((await run(fresh, 'exchange-eligibility', thr({ minCGPA: 3.5 })))[0]?.message).toMatch(/CGPA cannot be checked yet/);
  });

  it('limits: more generic MPEs than allowed, and too many pinned to one specialisation, are warned about', async () => {
    const p0 = await tpl();
    const t = slot(p0, 'Y3S1').id;
    const three = withEx(p0, [1, 2, 3].map((n) => ex(t, { hostCode: `G${n}`, target: { kind: 'bucket', bucket: 'generic-mpe' } })));
    const pins = { ...three, specialisationOverrides: Object.fromEntries(three.exchangeMappings.map((m) => [m.id, 'ai'])) };
    const r = await run(pins, 'exchange-limits');
    expect(r.map((x) => x.message)).toEqual([
      '3 generic MPEs are planned, but at most 2 can count toward a specialisation.',
      '3 pass/fail exchange MPEs are pinned to Specialisation Alpha, but at most 2 can count toward one specialisation.',
      '3 generic MPEs are pinned to Specialisation Alpha, but at most 1 can count toward one specialisation.',
    ]);
    expect(severities(await run(p0, 'exchange-limits'))).toEqual(['pass']);
  });
});

describe('overrides on exchange host modules', () => {
  it('a bucket choice or a specialisation pin can point at an exchange module, and is saved', async () => {
    const s = services();
    let cur = await s.planner.addTerm(null, 'Y3S1');
    cur = await s.planner.addExchange(cur, ex(cur.plan.terms[0]!.id, { target: { kind: 'bucket', bucket: 'generic-mpe' } }));
    const id = cur.plan.exchangeMappings[0]!.id;
    cur = await s.audit.setBucket(cur, id, 'bde');
    cur = await s.audit.setSpecialisation(cur, id, 'security');
    expect(cur.plan.bucketOverrides).toEqual({ [id]: 'bde' });
    expect(cur.plan.specialisationOverrides).toEqual({ [id]: 'security' });
    const report = await s.audit.audit(cur.plan, settings);
    expect(report.audit.assignment.modules.find((m) => m.moduleId === id)).toMatchObject({ bucketId: 'bde', overridden: true });
    expect(report.audit.specs.find((x) => x.id === 'security')?.standing.count).toBe(1);
    expect(() => s.audit.setBucket(cur, 'unknown-id', 'bde')).toThrow(/no longer exists/);
  });
});

describe('PlannerService: exchange and semester type', () => {
  it('saves exchange modules and the semester type, and refuses bad input without saving', async () => {
    const s = services();
    let cur = await s.planner.addTerm(null, 'Y3S1');
    const t = cur.plan.terms[0]!.id;
    cur = await s.planner.setTermMode(cur, t, 'exchange');
    cur = await s.planner.addExchange(cur, ex(t, { target: { kind: 'bucket', bucket: 'mpe' } }));
    const id = cur.plan.exchangeMappings[0]!.id;
    cur = await s.planner.updateExchange(cur, id, ex(t, { status: 'rejected' }));
    expect((await s.plans.load())?.plan.exchangeMappings[0]).toMatchObject({ status: 'rejected' });
    expect((await s.plans.load())?.plan.terms[0]?.mode).toBe('exchange');
    const revision = cur.revision;
    await expect(s.planner.addExchange(cur, ex(t, { hostAU: 0 }))).rejects.toBeInstanceOf(PlanEditError);
    expect((await s.plans.load())?.revision).toBe(revision);
    cur = await s.planner.removeExchange(cur, id);
    expect(cur.plan.exchangeMappings).toEqual([]);
  });
});
