import { describe, expect, it } from 'vitest';
import { composeServices } from '../src/app/services/compose';
import { exchangeLimitsText } from '../src/domain/exchange/edit';
import type { Programme, RegularSlot } from '../src/domain/model';
import { multiPartAUMismatches } from '../src/domain/audit';
import { orderTerms } from '../src/domain/plan/termOrder';
import { lastRegularSlot } from '../src/domain/plan/template';
import { ruleParams } from '../src/domain/requirements';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { syntheticCatalogueSource, syntheticProgramme as prog } from './helpers/syntheticProgramme';

const clock = { now: () => '2026-12-01T00:00:00.000Z' };
const threeYears: Programme = { ...prog, template: prog.template.filter((t) => !t.slot.startsWith('Y4')) };

async function exchangeResults(programme: Programme, slot: RegularSlot) {
  const s = composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme, clock, ids: new CounterIdGenerator() });
  let cur = await s.planner.addTerm(null, slot);
  cur = await s.planner.setTermMode(cur, cur.plan.terms[0]!.id, 'exchange');
  const report = await s.planner.report(cur.plan, (await s.settings.load()).effective);
  return report.results.filter((r) => r.ruleId === 'exchange-last-semester');
}

describe('the last semester of a programme', () => {
  it('is the last one its recommended schedule uses, else Year 4 Semester 2', () => {
    expect(lastRegularSlot(prog)).toBe('Y4S2');
    expect(lastRegularSlot(threeYears)).toBe('Y3S2');
    expect(lastRegularSlot({ template: [] })).toBe('Y4S2');
    expect(lastRegularSlot({ template: [{ slot: 'Y2S1', items: [] }, { slot: 'Y1S1', items: [] }] })).toBe('Y2S1');
  });

  it('an exchange in it warns about graduating late, and an exchange in an earlier semester does not', async () => {
    const last = await exchangeResults(prog, 'Y4S2');
    expect(last.map((r) => r.severity)).toEqual(['warn']);
    expect(last[0]?.message).toContain('will delay your graduation');
    expect((await exchangeResults(prog, 'Y3S2')).map((r) => r.severity)).toEqual(['pass']);
  });

  it('follows a programme that is shorter: Year 3 Semester 2 is its last semester, Year 4 Semester 2 is nothing special', async () => {
    expect((await exchangeResults(threeYears, 'Y3S2')).map((r) => r.severity)).toEqual(['warn']);
    expect((await exchangeResults(threeYears, 'Y4S2')).map((r) => r.severity)).toEqual(['pass']);
  });
});

describe('the exchange limits the dialog quotes come from the programme', () => {
  it('says what the programme sets, and nothing when it sets nothing', () => {
    expect(exchangeLimitsText(null)).toBe('');
    expect(exchangeLimitsText({})).toBe('');
    expect(exchangeLimitsText({ maxGenericTotal: 1 })).toBe(' (at most 1 generic MPE in total)');
    expect(exchangeLimitsText({ maxGenericTotal: 3, maxGenericPerList: 2, maxPassFailPerList: 4 })).toBe(' (at most 3 generic MPEs in total, 2 per specialisation, at most 4 pass/fail MPEs per specialisation)');
    const award = ruleParams(prog, {}).award;
    expect(exchangeLimitsText(award)).toBe(` (at most ${award?.maxGenericTotal} generic MPEs in total, ${award?.maxGenericPerList} per specialisation, at most ${award?.maxPassFailPerList} pass/fail MPEs per specialisation)`);
  });
});

describe('the multi-part community module when the part that carries the AU is changed', () => {
  const cslId = ruleParams(prog, {}).csl!.instanceId;
  const services = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: prog, clock, ids: new CounterIdGenerator() });
  const partsOf = (plan: { terms: { modules: { part?: number; code: string; au: number }[] }[] }) =>
    plan.terms.flatMap((t) => t.modules).filter((m) => m.part !== undefined && m.code === '').map((m) => [m.part, m.au]); // the empty community-module places (the final year project has a code)

  it('finds the parts whose AU no longer match, and updates only those', async () => {
    const s = services();
    let cur = (await s.planner.applyTemplate(null)).saved;
    expect(partsOf(cur.plan)).toEqual([[1, 0], [2, 3]]);
    expect(await s.planner.multiPartMismatches(cur.plan, (await s.settings.load()).effective)).toEqual([]);

    await s.settings.update({ requirementOverrides: { [cslId]: { countedInPart: 1 } } });
    const settings = (await s.settings.load()).effective;
    const wrong = await s.planner.multiPartMismatches(cur.plan, settings);
    expect(wrong.map((w) => [w.part, w.have, w.want])).toEqual([[1, 0, 3], [2, 3, 0]]);
    // the check warns about both and says how to fix it
    const warn = (await s.planner.report(cur.plan, settings)).results.filter((r) => r.ruleId === 'csl-parts');
    expect(warn.map((r) => r.severity)).toEqual(['warn', 'warn']);
    expect(warn[0]?.fixHint).toContain('Update my plan');

    cur = await s.planner.alignMultiPartAU(cur);
    expect(partsOf(cur.plan)).toEqual([[1, 3], [2, 0]]);
    expect(await s.planner.multiPartMismatches(cur.plan, settings)).toEqual([]);
    expect((await s.planner.report(cur.plan, settings)).results.filter((r) => r.ruleId === 'csl-parts').map((r) => r.severity)).toEqual(['pass']);
  });

  it('never changes a part that is already completed', async () => {
    const s = services();
    let cur = (await s.planner.applyTemplate(null)).saved;
    const part2 = cur.plan.terms.flatMap((t) => t.modules).find((m) => m.part === 2)!;
    cur = await s.planner.updateModule(cur, part2.id, { code: '', title: part2.title, au: 3, type: part2.type, gradingType: 'pass-fail', status: 'completed', grade: 'Pass', expectedGrade: '', part: 2 });
    await s.settings.update({ requirementOverrides: { [cslId]: { countedInPart: 1 } } });
    const settings = (await s.settings.load()).effective;
    expect((await s.planner.multiPartMismatches(cur.plan, settings)).map((w) => w.part)).toEqual([1]); // part 2 is completed: left alone
    cur = await s.planner.alignMultiPartAU(cur);
    expect(partsOf(cur.plan)).toEqual([[1, 3], [2, 3]]);
  });

  it('is empty for a programme without such a module, or an empty plan', () => {
    const none: Programme = { ...prog, requirements: prog.requirements.filter((r) => r.id !== cslId) };
    const catalogue = new Map<string, never>();
    const plan = { id: 'p', name: 'p', programmeId: none.id, terms: [], manualModules: [], bucketOverrides: {}, specialisationOverrides: {}, exchangeMappings: [], gpa: { targetCGPA: null, remainingAU: null } };
    expect(multiPartAUMismatches({ plan, terms: orderTerms(plan.terms), catalogue, programme: none, settings: none.defaults })).toEqual([]);
    expect(multiPartAUMismatches({ plan, terms: [], catalogue, programme: prog, settings: prog.defaults })).toEqual([]);
  });
});
