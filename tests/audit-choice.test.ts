import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { buildDegreeAudit } from '../src/domain/audit';
import { emptyPlan } from '../src/domain/plan/edit';
import { PlanEditError, setTargetSpecialisations } from '../src/domain/plan/planEdit';
import { orderTerms } from '../src/domain/plan/termOrder';
import { validatePlan } from '../src/domain/plan/validate';
import { createRuleContext } from '../src/domain/rules/Rule';
import { createDefaultRegistry } from '../src/domain/rules/registrations';
import type { Grade, ModuleDef, Plan, PlanModule, Term } from '../src/domain/model';

let uid = 0;
const mod = (code: string, over: Partial<PlanModule> = {}): PlanModule => ({
  id: `c${++uid}-${code}`, code, title: code, au: 3, type: 'MPE', gradingType: 'letter', status: 'planned', ...over,
});
const done = (code: string, grade: Grade) => mod(code, { status: 'completed', grade });
const term = (...modules: PlanModule[]): Term => ({ id: 't-Y3S1', kind: 'regular', slot: 'Y3S1', label: 'Y3S1', mode: 'normal', overloadApproved: false, overloadCap: null, modules });
const planOf = (modules: PlanModule[], over: Partial<Plan> = {}): Plan => ({ ...emptyPlan('main', 'sample-ay2025'), terms: [term(...modules)], ...over });

const catalogue = new Map<string, ModuleDef>();
const settings = syntheticProgramme.defaults;
async function audit(plan: Plan) {
  if (catalogue.size === 0) for (const m of await syntheticCatalogueSource().load()) catalogue.set(m.code.toUpperCase(), m);
  return buildDegreeAudit({ plan, terms: orderTerms(plan.terms), catalogue, programme: syntheticProgramme, settings });
}
const auditRules = (plan: Plan) =>
  createDefaultRegistry().run(createRuleContext({ plan, programme: syntheticProgramme, settings, catalogue: [...catalogue.values()] }), 'audit').filter((r) => r.ruleId === 'specialisation-targets');

const ai5 = ['QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4061'];
const sec5 = ['QA4010', 'QA4011', 'QA4012', 'QA4013', 'QA4014'];
const ds5 = ['QA4020', 'QA4021', 'QA4022', 'QA4024', 'QA4025'];
const three = () => planOf([...ai5, ...sec5, ...ds5].map((c) => mod(c)));

describe('the student makes the final call on specialisations', () => {
  it('with no choice the audit only suggests, and says so', async () => {
    const a = await audit(three());
    expect(a.chosen).toEqual([]);
    expect(a.showingSuggestion).toBe(true);
    expect(a.suggestion.awarded).toHaveLength(2);
    expect(a.activePlan.awarded).toEqual(a.suggestion.awarded);
    expect(a.specs.every((s) => !s.chosen)).toBe(true);
    expect(auditRules(three()).map((r) => r.severity)).toEqual(['pass']);
  });

  it('a choice overrides the suggestion: the chosen set is what is counted', async () => {
    const a = await audit({ ...three(), targetSpecialisations: ['data-science', 'security'] });
    expect(a.showingSuggestion).toBe(false);
    expect(a.chosen).toEqual(['data-science', 'security']);
    expect(a.specs.filter((s) => s.achievable).map((s) => s.id).sort()).toEqual(['data-science', 'security']);
    expect(a.specs.find((s) => s.id === 'ai')).toMatchObject({ chosen: false, achievable: false, leftOut: false }); // not chosen, so not "left out"
    expect(a.suggestion.awarded).toHaveLength(2); // still computed, never imposed
  });

  it('a single choice counts only that specialisation even when a better pair exists', async () => {
    const a = await audit({ ...three(), targetSpecialisations: ['security'] });
    expect(a.activePlan.awarded).toEqual(['security']);
    expect(a.specs.filter((s) => s.achievable).map((s) => s.id)).toEqual(['security']);
  });

  it('a chosen specialisation the plan cannot award is flagged, not silently dropped', async () => {
    const plan = { ...three(), targetSpecialisations: ['hpc', 'ai'] };
    const a = await audit(plan);
    expect(a.specs.find((s) => s.id === 'hpc')).toMatchObject({ chosen: true, chosenShort: true, achievable: false });
    expect(a.specs.find((s) => s.id === 'ai')).toMatchObject({ chosen: true, chosenShort: false, achievable: true });
    const r = auditRules(plan);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ severity: 'warn' });
    expect(r[0]?.message).toBe('You are aiming for Specialisation Delta, but the plan has 0 of 5 courses and 0 of 15 AU for it.');
  });

  it('choosing more than can be awarded is flagged; the best feasible subset of the choice is counted', async () => {
    const plan = { ...three(), targetSpecialisations: ['ai', 'security', 'data-science'] };
    const a = await audit(plan);
    expect(a.chosenOverLimit).toBe(true);
    expect(a.activePlan.awarded).toHaveLength(2);
    expect(auditRules(plan).map((r) => r.message)).toContain('You chose 3 specialisations, but at most 2 can be awarded.');
  });

  it('two chosen specialisations that need the same courses: one is flagged', async () => {
    const plan = planOf(['QA4000', 'QA4002', 'QA4001', 'QA4003', 'QA4061', 'QA4020', 'QA4021', 'QA4022'].map((c) => mod(c)), { targetSpecialisations: ['ai', 'data-science'] });
    const a = await audit(plan);
    expect(a.activePlan.awarded).toHaveLength(1);
    expect(a.specs.filter((s) => s.chosenShort)).toHaveLength(1);
    expect(auditRules(plan)[0]?.message).toMatch(/also needed by another specialisation you chose/);
  });

  it('ignores chosen ids that are not specialisations, and an empty choice means none', async () => {
    expect((await audit({ ...three(), targetSpecialisations: ['nope', 'ai', 'ai'] })).chosen).toEqual(['ai']);
    expect((await audit({ ...three(), targetSpecialisations: [] })).showingSuggestion).toBe(true);
  });

  it('the earned-only view follows the choice too', async () => {
    const plan = { ...planOf([...ai5, ...ds5].map((c) => done(c, 'B'))), targetSpecialisations: ['data-science'] };
    expect((await audit(plan)).nowPlan.awarded).toEqual(['data-science']);
  });

  it('setTargetSpecialisations validates, de-duplicates and clears; the plan stays valid', () => {
    const plan = planOf([]);
    const ok = setTargetSpecialisations(plan, ['ai', 'hpc', 'ai'], ['ai', 'hpc']);
    expect(ok.targetSpecialisations).toEqual(['ai', 'hpc']);
    expect('targetSpecialisations' in setTargetSpecialisations(ok, [], ['ai', 'hpc'])).toBe(false);
    expect(() => setTargetSpecialisations(plan, ['nope'], ['ai'])).toThrow(PlanEditError);
    expect(validatePlan(ok)).toEqual([]);
    expect(validatePlan(plan)).toEqual([]); // an older plan without the field is still valid
    expect(validatePlan({ ...ok, targetSpecialisations: [1] })).toEqual(['plan.targetSpecialisations must be a list of ids']);
  });

  it('is saved through the service and survives a reload', async () => {
    const clock = { now: () => '2026-03-04T05:06:07.000Z' };
    const s = composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
    let cur = await s.planner.addTerm(null, 'Y3S1');
    cur = await s.audit.setTargetSpecialisations(cur, ['security']);
    expect((await s.plans.load())?.plan.targetSpecialisations).toEqual(['security']);
    expect(() => s.audit.setTargetSpecialisations(cur, ['nope'])).toThrow(PlanEditError);
    cur = await s.audit.setTargetSpecialisations(cur, []);
    expect((await s.plans.load())?.plan.targetSpecialisations).toBeUndefined();
  });
});

describe('General modules are unrestricted electives, counted as BDE', () => {
  it('adds to the BDE bucket and counts toward a specialisation list like any BDE course', async () => {
    const a = await audit(planOf([mod('XX1234', { type: 'General', au: 4 }), ...ai5.map((c) => mod(c, { type: 'General' }))]));
    expect(a.buckets.find((b) => b.id === 'bde')?.planned).toBe(19);
    expect(a.specs.find((s) => s.id === 'ai')?.achievable).toBe(true);
  });
});
