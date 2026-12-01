import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import type { ExchangeInput } from '../src/domain/exchange/edit';

const clock = { now: () => '2026-03-04T05:06:07.000Z' };
const settings = syntheticProgramme.defaults;
const setup = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
const base = { title: 'x', au: 3, type: 'Core' as const, gradingType: 'letter' as const, status: 'planned' as const };
const ex = (termId: string, over: Partial<ExchangeInput> = {}): ExchangeInput => ({
  termId, hostCode: 'CS101', hostTitle: 'Programming', hostAU: 3, target: { kind: 'equivalent', code: 'QA1003' }, status: 'approved', ...over,
});

/** QA1007 needs QA1003. QA1003 is only available as an exchange equivalent in Y1S1. */
async function scenario(over: Partial<ExchangeInput> = {}, exchangeSlot: 'Y1S1' | 'Y1S2' = 'Y1S1') {
  const s = setup();
  let cur = await s.planner.addTerm(null, 'Y1S1');
  cur = await s.planner.addTerm(cur, 'Y1S2');
  const [a, b] = cur.plan.terms.map((t) => t.id) as [string, string];
  cur = await s.planner.addModule(cur, b, { ...base, code: 'QA1007' });
  cur = await s.planner.addExchange(cur, ex(exchangeSlot === 'Y1S1' ? a : b, over));
  const id = cur.plan.terms[1]!.modules[0]!.id;
  return { s, cur, id };
}

describe('an approved exchange equivalent counts as having taken that NTU module for prerequisites', () => {
  it('QA1007 is ready when QA1003 is an approved equivalent in an earlier semester', async () => {
    const { s, cur, id } = await scenario();
    const report = await s.planner.report(cur.plan, settings);
    expect(report.readiness[id]).toBe('met');
    const info = await s.prereqs.explain(cur.plan, 'QA1007', id);
    expect(info?.evaluation?.status).toBe('met');
    expect(info?.evaluation?.root?.detail).toBe('QA1003: planned in Year 1 Semester 1.');
  });

  it('counts as completed once it has a Pass', async () => {
    const { s, cur, id } = await scenario({ grade: 'Pass' });
    expect((await s.prereqs.explain(cur.plan, 'QA1007', id))?.evaluation?.root?.detail).toBe('QA1003: completed in Year 1 Semester 1.');
  });

  it('does not count when pending, rejected, failed, or in the same or a later semester', async () => {
    for (const over of [{ status: 'pending' as const }, { status: 'rejected' as const }, { grade: 'Fail' as const }]) {
      const { s, cur, id } = await scenario(over);
      expect((await s.planner.report(cur.plan, settings)).readiness[id], JSON.stringify(over)).toBe('unmet');
    }
    const same = await scenario({}, 'Y1S2');
    expect((await same.s.planner.report(same.cur.plan, settings)).readiness[same.id]).toBe('unmet');
  });

  it('an exchange module with no NTU equivalent satisfies nothing', async () => {
    const { s, cur, id } = await scenario({ target: { kind: 'bucket', bucket: 'core' } });
    expect((await s.planner.report(cur.plan, settings)).readiness[id]).toBe('unmet');
  });

  it('the exchange host itself is never given a prerequisite badge or warning', async () => {
    const { s, cur } = await scenario({ target: { kind: 'equivalent', code: 'QA1007' } });
    const report = await s.planner.report(cur.plan, settings);
    const hostId = cur.plan.exchangeMappings[0]!.id;
    expect(report.readiness[hostId]).toBeUndefined();
    expect(report.results.every((r) => !r.moduleIds.includes(hostId))).toBe(true);
  });

  it('"what it unlocks" and the explanation ignore the exchange host as a placement', async () => {
    const { s, cur } = await scenario();
    const info = await s.prereqs.explain(cur.plan, 'QA1003');
    expect(info?.placement).toBeNull(); // QA1003 itself is not a module in the plan, only an exchange equivalent
    expect(info?.unlocks.find((u) => u.code === 'QA1007')?.inPlan).toMatchObject({ termLabel: 'Year 1 Semester 2', status: 'met' });
  });
});

describe('MPE: the requirement is the number of courses and how many are QA4xxx; the slot labels are a guide', () => {
  async function audit(codes: string[]) {
    const s = setup();
    let cur = await s.planner.addTerm(null, 'Y3S1');
    const t = cur.plan.terms[0]!.id;
    for (const c of codes) cur = await s.planner.addModule(cur, t, { ...base, code: c, type: 'MPE' });
    return (await s.audit.audit(cur.plan, settings)).audit;
  }

  it('says how many MPE courses are planned and how many are QA4xxx, in one item', async () => {
    const a = await audit(['QA3000', 'QA4000', 'QA4001', 'QA4002']);
    const mpe = a.unmet.filter((u) => u.kind === 'mpe-slot');
    expect(mpe).toHaveLength(1);
    expect(mpe[0]).toMatchObject({ hard: true });
    expect(mpe[0]?.message).toBe('MPE: 4 of 6 MPE courses are planned, so 2 more are needed. At least 4 of the 6 must be QA4xxx (3 so far).');
  });

  it('six courses with four at QA4xxx is enough, whichever slot labels they land on', async () => {
    const a = await audit(['QA3000', 'QA3010', 'QA4000', 'QA4001', 'QA4002', 'QA4003']);
    expect(a.unmet.filter((u) => u.kind === 'mpe-slot')).toEqual([]);
    const b = await audit(['QA4000', 'QA4001', 'QA4002', 'QA4003', 'QA4010', 'QA4011']);
    expect(b.unmet.filter((u) => u.kind === 'mpe-slot')).toEqual([]);
  });

  it('too many level 3 courses is a shortfall in the number of QA4xxx', async () => {
    const a = await audit(['QA3000', 'QA3010', 'QA3020', 'QA4000', 'QA4001', 'QA4002']);
    expect(a.unmet.find((u) => u.kind === 'mpe-slot')?.message).toBe('MPE: 5 of 6 MPE courses are planned, so 1 more is needed. At least 4 of the 6 must be QA4xxx (3 so far).');
  });
});
