import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { emptyPlan } from '../src/domain/plan/edit';
import { addModule, addRegularTerm } from '../src/domain/plan/planEdit';
import type { ModuleInput } from '../src/domain/plan/moduleInput';
import type { Plan } from '../src/domain/model';

/** The optimizer, summary and estimator must cope with whatever is in the plan: nothing, only plans, placeholders, a mix. */
const clock = { now: () => '2026-03-04T05:06:07.000Z' };
const setup = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
const settings = syntheticProgramme.defaults;
const input = (over: Partial<ModuleInput> = {}): ModuleInput => ({ code: 'QA1007', title: 'x', au: 3, type: 'Core', gradingType: 'letter', status: 'planned', ...over });

describe('GPA tools with whatever is in the plan', () => {
  it('an empty plan: no error, nothing to optimize', () => {
    const { gpa } = setup();
    const plan = emptyPlan('main', syntheticProgramme.id);
    expect(() => gpa.optimize(plan, settings)).not.toThrow();
    const opt = gpa.optimize(plan, settings);
    expect(opt.currentCGPA).toBeNull();
    expect(opt.suggestions).toEqual([]);
    expect(gpa.summarize(plan, settings).cgpa).toBeNull();
  });

  it('the whole recommended schedule with nothing completed: no error, nothing to optimize, no FGO used', async () => {
    const { planner, gpa } = setup();
    const { saved } = await planner.applyTemplate(null);
    const opt = gpa.optimize(saved.plan, settings);
    expect(opt.currentCGPA).toBeNull();
    expect(opt.suggestions).toEqual([]);
    const s = gpa.summarize(saved.plan, settings);
    expect(s.cgpa).toBeNull();
    expect(s.fgo.every((u) => u.usedAU === 0)).toBe(true);
    expect(s.series.every((p) => p.gpa === null && p.cgpa === null)).toBe(true);
  });

  it('placeholders (blank code), planned modules and one completed module together: only the completed one counts', async () => {
    const { planner, gpa } = setup();
    const { saved } = await planner.applyTemplate(null);
    const first = saved.plan.terms[0]!;
    const withDone = await planner.addModule(saved, first.id, input({ code: 'ZZ1000', status: 'completed', grade: 'B', type: 'Core' }));
    const opt = gpa.optimize(withDone.plan, settings);
    expect(opt.currentCGPA).toBe(3.5);
    expect(() => gpa.summarize(withDone.plan, settings)).not.toThrow();
    // one completed B can be moved to S (an FGO conversion that lifts nothing but is allowed), never a planned module
    for (const s of opt.suggestions) expect(s.code).toBe('ZZ1000');
  });

  it('works on any completed modules that have been added, in any term, including a special term', async () => {
    const { planner, gpa } = setup();
    let cur = await planner.addTerm(null, 'Y1S1');
    cur = await planner.addSpecialTerm(cur, cur.plan.terms[0]!.id, 'Summer');
    const [a, sp] = cur.plan.terms.map((t) => t.id) as [string, string];
    cur = await planner.addModule(cur, a, input({ code: 'QA1007', status: 'completed', grade: 'A' }));
    cur = await planner.addModule(cur, a, input({ code: 'QA1006', status: 'completed', grade: 'C' }));
    cur = await planner.addModule(cur, sp, input({ code: 'ZZ2000', status: 'completed', grade: 'D', type: 'BDE' }));
    const opt = gpa.optimize(cur.plan, settings);
    expect(opt.currentCGPA).not.toBeNull();
    expect(opt.optimizedCGPA as number).toBeGreaterThanOrEqual(opt.currentCGPA as number);
    expect(opt.suggestions.length).toBeGreaterThan(0);
    // the optimized plan can be applied and saved
    const applied = await gpa.applyOptimization(cur, opt);
    expect(gpa.summarize(applied.saved.plan, settings).cgpa).toBe(opt.optimizedCGPA);
  });

  it('a plan whose only completed modules are pass/fail or already S/U has nothing to optimize and does not throw', async () => {
    const { planner, gpa } = setup();
    let cur = await planner.addTerm(null, 'Y1S1');
    const a = cur.plan.terms[0]!.id;
    cur = await planner.addModule(cur, a, input({ code: 'CC0903', status: 'completed', grade: 'S', type: 'ICC' }));
    cur = await planner.addModule(cur, a, input({ code: 'EX1000', status: 'completed', gradingType: 'pass-fail', grade: 'Pass' }));
    const opt = gpa.optimize(cur.plan, settings);
    expect(opt.currentCGPA).toBeNull();
    expect(opt.suggestions).toEqual([]);
  });

  it('estimator and what-if cope with no graded modules at all', async () => {
    const { planner, gpa } = setup();
    const { saved } = await planner.applyTemplate(null);
    const plan: Plan = { ...saved.plan, gpa: { targetCGPA: 4, remainingAU: syntheticProgramme.totalAU } };
    expect(() => gpa.estimate(plan, 4, syntheticProgramme.totalAU)).not.toThrow();
    expect(gpa.estimate(plan, 4, syntheticProgramme.totalAU).required).toBe(4);
    expect(() => gpa.paceByTerm(plan)).not.toThrow();
  });
});

void [addModule, addRegularTerm];
