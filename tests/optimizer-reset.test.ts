import { describe, expect, it } from 'vitest';
import { composeServices } from '../src/app/services/compose';
import type { Grade, Plan } from '../src/domain/model';
import { emptyPlan, fgoConversions, withFgoConversions, withoutFgoConversions } from '../src/domain/plan/edit';
import { validatePlan } from '../src/domain/plan/validate';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';

const clock = { now: () => '2026-12-01T00:00:00.000Z' };
const setup = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });

/** A plan with four completed Core modules of 3 AU each, graded as given. */
const planWith = (grades: Grade[]): Plan => ({
  ...emptyPlan('main', syntheticProgramme.id),
  terms: [
    {
      id: 't1', kind: 'regular', slot: 'Y1S1', label: 'Y1S1', mode: 'normal', overloadApproved: false, overloadCap: null,
      modules: grades.map((g, i) => ({ id: `m${i}`, code: `ZZ100${i}`, title: `Module ${i}`, au: 3, type: 'Core', gradingType: 'letter', status: 'completed', grade: g })),
    },
  ],
});
const gradesOf = (p: Plan) => p.terms.flatMap((t) => t.modules.map((m) => m.grade));

describe('remembering and restoring the grades the optimizer changed', () => {
  it('turns the named modules into S, remembering each grade before', () => {
    const next = withFgoConversions(planWith(['A', 'D', 'C', 'B']), ['m1', 'm2']);
    expect(gradesOf(next)).toEqual(['A', 'S', 'S', 'B']);
    expect(next.terms[0]!.modules.map((m) => m.fgoFrom)).toEqual([undefined, 'D', 'C', undefined]);
    expect(fgoConversions(next).map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('puts them back, and nothing else changes', () => {
    const before = planWith(['A', 'D', 'C', 'B']);
    const { plan, restored } = withoutFgoConversions(withFgoConversions(before, ['m1', 'm2']));
    expect(restored).toBe(2);
    expect(plan).toEqual(before); // including no leftover fgoFrom
    expect(withoutFgoConversions(before)).toEqual({ plan: before, restored: 0 });
  });

  it('applying twice keeps the first grade, and a grade changed since is left alone', () => {
    const once = withFgoConversions(planWith(['A', 'D']), ['m1']);
    expect(withFgoConversions(once, ['m1']).terms[0]!.modules[1]!.fgoFrom).toBe('D');
    // the student later sets the module to B by hand: a reset does not turn it back into D
    const edited: Plan = { ...once, terms: once.terms.map((t) => ({ ...t, modules: t.modules.map((m) => (m.id === 'm1' ? { ...m, grade: 'B' as const } : m)) })) };
    const { plan, restored } = withoutFgoConversions(edited);
    expect(restored).toBe(0);
    expect(gradesOf(plan)).toEqual(['A', 'B']);
    expect(plan.terms[0]!.modules[1]).not.toHaveProperty('fgoFrom');
  });

  it('the saved plan format accepts the remembered grade and rejects a bad one', () => {
    expect(validatePlan(withFgoConversions(planWith(['D']), ['m0']))).toEqual([]);
    const bad = withFgoConversions(planWith(['D']), ['m0']);
    (bad.terms[0]!.modules[0] as { fgoFrom?: string }).fgoFrom = 'Z';
    expect(validatePlan(bad)).toEqual(['terms[0].modules[0].fgoFrom is not a recognised grade']);
  });
});

describe('the optimizer and its reset through the services', () => {
  async function applied() {
    const s = setup();
    const saved = await s.plans.save(planWith(['A', 'D', 'C', 'B-']), null);
    const settings = (await s.settings.load()).effective;
    const before = s.gpa.summarize(saved.plan, settings);
    const result = s.gpa.optimize(saved.plan, settings);
    expect(result.suggestions.length).toBeGreaterThan(0);
    const { saved: after, changed } = await s.gpa.applyOptimization(saved, result);
    return { s, saved, after, changed, settings, before };
  }

  it('apply then reset gives back the original grades and CGPA', async () => {
    const { s, saved, after, changed, settings, before } = await applied();
    expect(changed).toBeGreaterThan(0);
    expect(s.gpa.optimizerChanges(after.plan)).toBe(changed);
    expect(gradesOf(after.plan)).toContain('S');
    expect(s.gpa.summarize(after.plan, settings).cgpa).not.toBe(before.cgpa);

    const { saved: reset, restored } = await s.gpa.resetOptimization(after);
    expect(restored).toBe(changed);
    expect(gradesOf(reset.plan)).toEqual(gradesOf(saved.plan));
    expect(s.gpa.optimizerChanges(reset.plan)).toBe(0);
    expect(s.gpa.summarize(reset.plan, settings).cgpa).toBe(before.cgpa);
  });

  it('a reset with nothing to reset saves nothing', async () => {
    const s = setup();
    const saved = await s.plans.save(planWith(['A', 'B']), null);
    const { saved: same, restored } = await s.gpa.resetOptimization(saved);
    expect(restored).toBe(0);
    expect(same.revision).toBe(saved.revision);
  });

  it('editing an optimized module in the planner forgets the old grade, so it is not reset later', async () => {
    const { s, after } = await applied();
    const m = after.plan.terms[0]!.modules.find((x) => x.fgoFrom !== undefined)!;
    const edited = await s.planner.updateModule(after, m.id, { code: m.code, title: m.title, au: m.au, type: m.type, gradingType: 'letter', status: 'completed', grade: 'B+', expectedGrade: '' });
    expect(edited.plan.terms[0]!.modules.find((x) => x.id === m.id)).not.toHaveProperty('fgoFrom');
    const { saved: reset } = await s.gpa.resetOptimization(edited);
    expect(reset.plan.terms[0]!.modules.find((x) => x.id === m.id)?.grade).toBe('B+');
  });
});
