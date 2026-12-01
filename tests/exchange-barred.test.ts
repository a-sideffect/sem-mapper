import { describe, expect, it } from 'vitest';
import { composeServices } from '../src/app/services/compose';
import { assembleProgramme, type Assembled, type ImportDraft } from '../src/domain/import';
import { exchangeBlock } from '../src/domain/exchange/barred';
import type { ModuleDef, Programme, TermMode } from '../src/domain/model';
import { createDefaultTemplateRegistry, ruleParams, type RequirementInstance } from '../src/domain/requirements';
import type { NoExchangeConstraint } from '../src/domain/requirements/templates/termConstraint';
import type { RequirementContext, TermFact } from '../src/domain/requirements/types';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { listDrafts, scheduleDrafts } from './helpers/draftsOf';
import { syntheticCatalogueFile, syntheticCatalogueSource, syntheticProgramme as base } from './helpers/syntheticProgramme';

const clock = { now: () => '2026-12-01T00:00:00.000Z' };
const registry = createDefaultTemplateRegistry();
const rule = (p: Partial<NoExchangeConstraint> = {}): RequirementInstance => ({ id: 'no-exchange', template: 'termConstraint', label: 'Not on exchange', params: { kind: 'no-exchange', buckets: ['icc'], codes: ['QA2079'], ...p } });
const withRule = (r: RequirementInstance | null = rule()): Programme => ({ ...base, requirements: [...base.requirements.filter((x) => x.id !== 'no-exchange'), ...(r ? [r] : [])] });
const cat = new Map<string, ModuleDef>(syntheticCatalogueFile.modules.map((m) => [m.code, m] as const));

describe('the no-exchange requirement (what cannot be done on exchange)', () => {
  it('checks its parameters: name at least one bucket or code', () => {
    expect(registry.validate(rule())).toEqual([]);
    expect(registry.validate(rule({ buckets: [], codes: [] }))).toEqual(['name at least one bucket or code']);
    expect(registry.validate(rule({ buckets: ['icc'], codes: undefined }))).toEqual([]);
    expect(registry.validate({ id: 'x', template: 'termConstraint', params: { kind: 'no-exchange', buckets: 'icc' } })).toEqual(['buckets and codes must be lists of text']);
  });

  const term = (id: string, isExchange: boolean): TermFact => ({ id, kind: 'regular', mode: (isExchange ? 'exchange' : 'normal') as TermMode, label: id, regularIndex: 0, hostCodes: [], isExchange, isInternship: false });
  const course = (id: string, code: string, bucketId: string | null, termId: string) => ({ id, code, au: 3, bucketId, state: 'planned' as const, gradingType: 'letter' as const, termId, termKind: 'regular' as const, termMode: 'normal' as const, regularIndex: 0 });
  const ctx = (courses: ReturnType<typeof course>[]): RequirementContext => ({
    courses,
    terms: [term('away', true), term('home', false)],
    leavesOf: (id) => (id === 'icc' ? ['icc.common', 'icc.professional', 'icc.csl'] : [id]),
    cgpa: null,
  });

  it('warns about a barred module in an exchange semester: by bucket, by the group above it, or by code', () => {
    const out = registry.evaluateAll(ctx([course('a', 'QB1111', 'icc.professional', 'away'), course('b', 'QB2222', 'icc', 'away'), course('c', 'QA2079', 'core', 'away')]), [rule()])[0]!;
    expect(out.severity).toBe('warn');
    expect(out.courseIds).toEqual([]);
    const issues = (out.detail?.issues ?? []) as { message: string; courseIds: string[] }[];
    expect(issues.map((i) => i.courseIds[0])).toEqual(['a', 'b', 'c']);
    expect(issues[2]?.message).toBe('QA2079 is in away, an exchange semester, but it cannot be done on exchange.');
  });

  it('passes for a barred module at NTU, and for an allowed module on exchange', () => {
    const out = registry.evaluateAll(ctx([course('a', 'QB1111', 'icc.common', 'home'), course('b', 'QA2079', 'core', 'home'), course('c', 'QA3000', 'core', 'away')]), [rule()])[0]!;
    expect(out.severity).toBe('pass');
  });
});

describe('can this exchange module be mapped there', () => {
  const p = withRule();
  const s = ruleParams(p, {});
  it('the programme names the buckets and codes', () => {
    expect(s.noExchange).toMatchObject({ kind: 'no-exchange', buckets: ['icc'], codes: ['QA2079'] });
  });

  it('an NTU module is blocked by its bucket (ICC, CSL, the internship) or its code, and others are not', () => {
    const icc = syntheticCatalogueFile.modules.find((m) => m.type === 'ICC')!;
    expect(exchangeBlock(p, {}, { kind: 'equivalent', code: icc.code }, cat)).toEqual({ blocked: true, reason: `${icc.code} cannot be done on exchange.` });
    expect(exchangeBlock(p, {}, { kind: 'equivalent', code: 'qa2079' }, cat).blocked).toBe(true); // by code, whatever its bucket, in any case
    const core = syntheticCatalogueFile.modules.find((m) => m.type === 'Core' && m.code !== 'QA2079')!;
    expect(exchangeBlock(p, {}, { kind: 'equivalent', code: core.code }, cat)).toEqual({ blocked: false, reason: '' });
    expect(exchangeBlock(p, {}, { kind: 'equivalent', code: 'ZZ9999' }, cat).blocked).toBe(false); // unknown to the catalogue: not named, so not blocked
  });

  it('a bucket with no specific module is blocked by the bucket the type table gives it', () => {
    expect(exchangeBlock(p, {}, { kind: 'bucket', bucket: 'icc' }, cat)).toEqual({ blocked: true, reason: 'ICC modules cannot be done on exchange.' });
    for (const b of ['core', 'mpe', 'generic-mpe', 'bde'] as const) expect(exchangeBlock(p, {}, { kind: 'bucket', bucket: b }, cat).blocked, b).toBe(false);
  });

  it('nothing is blocked when the programme names nothing', () => {
    const none = withRule(null);
    expect(ruleParams(none, {}).noExchange).toBeNull();
    expect(exchangeBlock(none, {}, { kind: 'bucket', bucket: 'icc' }, cat).blocked).toBe(false);
  });
});

describe('the exchange-allowed rule', () => {
  const setup = (programme: Programme) => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme, clock, ids: new CounterIdGenerator() });
  const results = async (s: ReturnType<typeof setup>, plan: Parameters<typeof s.planner.report>[0]) =>
    (await s.planner.report(plan, (await s.settings.load()).effective)).results.filter((r) => r.ruleId === 'exchange-allowed');

  it('says so when the programme has no such rule', async () => {
    const s = setup(withRule(null));
    const cur = await s.planner.addTerm(null, 'Y2S1');
    const r = await results(s, cur.plan);
    expect(r.map((x) => [x.severity, x.message])).toEqual([['pass', 'The programme names nothing that cannot be done on exchange.']]);
  });

  it('warns about an exchange module mapped to ICC or to a barred module, and not about one mapped to an allowed module', async () => {
    const s = setup(withRule());
    let cur = await s.planner.addTerm(null, 'Y2S1');
    const termId = cur.plan.terms[0]!.id;
    cur = await s.planner.setTermMode(cur, termId, 'exchange');
    const add = (hostCode: string, target: Parameters<typeof s.planner.addExchange>[1]['target']) =>
      s.planner.addExchange(cur, { termId, hostCode, hostTitle: 'Host', hostAU: 3, target, status: 'approved', grade: '' });
    cur = await add('H1', { kind: 'bucket', bucket: 'icc' });
    cur = await add('H2', { kind: 'equivalent', code: 'QA2079' });
    cur = await add('H3', { kind: 'bucket', bucket: 'core' });
    const r = await results(s, cur.plan);
    expect(r.map((x) => x.severity)).toEqual(['warn', 'warn']);
    expect(r[0]?.message).toContain('H1');
    expect(r[0]?.message).toContain('cannot be done on exchange');
    expect(r[1]?.message).toContain('H2');
    expect(r[0]?.fixHint).toContain('can be done on exchange');
  });

  it('warns about a barred module planned in an exchange semester', async () => {
    const s = setup(withRule());
    let cur = await s.planner.addTerm(null, 'Y2S1');
    const termId = cur.plan.terms[0]!.id;
    const icc = syntheticCatalogueFile.modules.find((m) => m.type === 'ICC')!;
    cur = await s.planner.addModule(cur, termId, { code: icc.code, title: icc.title, au: icc.au, type: 'ICC', gradingType: 'letter', status: 'planned' });
    expect((await results(s, cur.plan)).map((x) => x.severity)).toEqual(['pass']);
    cur = await s.planner.setTermMode(cur, termId, 'exchange');
    const r = await results(s, cur.plan);
    expect(r.map((x) => x.severity)).toEqual(['warn']);
    expect(r[0]?.message).toContain('cannot be done on exchange');
  });
});

describe('proposing it when a programme is imported', () => {
  const assemble = (drafts: ImportDraft[]): Assembled => assembleProgramme({ drafts, profile: ntuCcdsProfile });
  const sugg = (a: Assembled) => a.suggestions.find((x) => x.id === 'no-exchange');

  it('proposes the ICC buckets (and the group above them), as a rule of yours to confirm', async () => {
    const a = assemble([...(await scheduleDrafts()), ...(await listDrafts())]);
    const s = sugg(a)!;
    expect(s.basis).toBe('profile');
    expect(s.instance).toMatchObject({ template: 'termConstraint', label: 'Not on exchange' });
    const params = s.instance.params as NoExchangeConstraint;
    expect(params).toMatchObject({ kind: 'no-exchange', codes: [] });
    expect(params.buckets).toEqual(['icc.common', 'icc.professional', 'icc.csl', 'icc']);
    expect(s.why).toContain('cannot be done on exchange');
    expect(registry.validate(s.instance as RequirementInstance)).toEqual([]);
    // accepted, it is part of the programme
    expect(a.programme?.requirements.some((r) => r.id === 'no-exchange')).toBe(true);
  });

  it('adds a module found by its title (the design project)', async () => {
    const a = assemble([...(await scheduleDrafts({}, (c) => { c.C17 = 'Multidisciplinary Design Project'; })), ...(await listDrafts())]);
    expect((sugg(a)?.instance.params as NoExchangeConstraint).codes).toEqual(['AA1001']);
  });

  it('finds a capstone project by its title too, whatever its type', async () => {
    const a = assemble([...(await scheduleDrafts({}, (c) => { c.C17 = 'Capstone Project'; })), ...(await listDrafts())]);
    expect((sugg(a)?.instance.params as NoExchangeConstraint).codes).toEqual(['AA1001']);
  });
});
