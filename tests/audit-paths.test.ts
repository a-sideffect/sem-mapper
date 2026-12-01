import { describe, expect, it } from 'vitest';
import { composeServices } from '../src/app/services/compose';
import { StaticCatalogueSource } from '../src/app/ports/CatalogueSource';
import { assignBuckets } from '../src/domain/audit';
import type { ModuleDef, PlanModule, Programme, Settings, Term } from '../src/domain/model';
import { manualProgramme } from '../src/domain/programme';
import { ruleParams, type RequirementInstance } from '../src/domain/requirements';
import { coveredElsewhere } from '../src/domain/rules/requirement-checks.rule';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { syntheticProgramme } from './helpers/syntheticProgramme';

const clock = { now: () => '2026-12-01T00:00:00.000Z' };
const defaults = { ...(ntuCcdsProfile.data.settingsDefaults as object), requirementOverrides: {} } as Settings;

/** A programme made by hand: buckets and AU only, no MPE places, no schedule. */
const handMade = (extra: RequirementInstance[] = []): Programme => {
  const p = manualProgramme(
    {
      name: 'Made Up Studies',
      cohort: 'AY2031',
      buckets: [
        { label: 'Core', requiredAU: 6, kind: 'Core' },
        { label: 'Electives', requiredAU: 6, kind: 'MPE' },
        { label: 'Free', requiredAU: 3, kind: 'BDE' },
      ],
    },
    defaults,
  );
  return { ...p, requirements: [...p.requirements, ...extra] };
};
const def = (code: string, type: ModuleDef['type'], bucketId: string): ModuleDef => ({
  code, title: `Module ${code}`, au: 3, type, bucketId, sheetType: null, level: Number(code[2]), offering: { s1: 'yes', s2: 'yes' }, prereq: { raw: '' }, mpeList: false, specialisations: [], source: 'manual',
});
const catalogue = [def('ZZ1001', 'Core', 'core'), def('ZZ1002', 'Core', 'core'), def('ZZ2001', 'MPE', 'electives'), def('ZZ2002', 'MPE', 'electives'), def('ZZ2003', 'MPE', 'electives'), def('ZZ3001', 'BDE', 'free')];

async function run(programme: Programme, codes: string[]) {
  const s = composeServices({ repo: new MemoryRepository(clock), catalogue: new StaticCatalogueSource('x', catalogue), programme, clock, ids: new CounterIdGenerator() });
  let cur = await s.planner.addTerm(null, 'Y1S1');
  for (const code of codes) {
    const m = catalogue.find((x) => x.code === code) as ModuleDef;
    cur = await s.planner.addModule(cur, cur.plan.terms[0]!.id, { code, title: m.title, au: m.au, type: m.type, gradingType: 'letter', status: 'planned' });
  }
  return s.audit.audit(cur.plan, (await s.settings.load()).effective);
}
const bucketAU = (r: Awaited<ReturnType<typeof run>>, id: string) => r.audit.buckets.find((b) => b.id === id)?.planned;

describe('a programme whose MPE requirement has no places of its own', () => {
  it('counts MPE modules in the MPE bucket, never in the spill bucket', async () => {
    const r = await run(handMade(), ['ZZ1001', 'ZZ2001', 'ZZ2002']);
    expect(bucketAU(r, 'electives')).toBe(6);
    expect(bucketAU(r, 'free')).toBe(0);
    expect(r.audit.assignment.mpeSlots).toEqual([]);
    expect(r.audit.assignment.modules.filter((m) => m.type === 'MPE').map((m) => [m.how, m.bucketId])).toEqual([['type', 'electives'], ['type', 'electives']]);
    // Core and Free are short, Electives is not; there is no "MPE place" message
    expect(r.audit.unmet.map((u) => u.kind)).toEqual(['bucket', 'bucket']);
    expect(r.audit.unmet.map((u) => u.message.split(':')[0])).toEqual(['Core', 'Free']);
  });

  it('counts more MPEs than needed in the MPE bucket too (a minimum, not a cap)', async () => {
    const r = await run(handMade(), ['ZZ2001', 'ZZ2002', 'ZZ2003']);
    expect(bucketAU(r, 'electives')).toBe(9);
    expect(r.audit.buckets.find((b) => b.id === 'electives')?.shortfall).toBe(0);
  });

  it('checks a count requirement on that bucket like any other requirement', async () => {
    const need2: RequirementInstance = { id: 'elective-count', template: 'slotCount', label: 'Electives', params: { bucket: 'electives', n: 2 } };
    const p = handMade([need2]);
    expect(coveredElsewhere(need2, ruleParams(p, {}))).toBe(false); // no MPE places, so no dedicated rule covers it
    const few = await run(p, ['ZZ2001']);
    const f = few.results.find((x) => x.ruleId === 'requirement-checks' && /Electives/.test(x.message));
    expect(f?.severity).toBe('fail');
    const enough = await run(p, ['ZZ2001', 'ZZ2002']);
    expect(enough.results.find((x) => x.ruleId === 'requirement-checks' && /Electives/.test(x.message))?.severity).toBe('pass');
  });
});

describe('which requirements a dedicated rule covers', () => {
  it('a programme with MPE places keeps its count and level rules in the MPE places rule, nothing twice', () => {
    const rp = ruleParams(syntheticProgramme, {});
    const sr = rp.slotRule!;
    const count = syntheticProgramme.requirements.find((r) => r.id === sr.countInstanceId)!;
    const level = syntheticProgramme.requirements.find((r) => r.id === sr.levels[0]!.instanceId)!;
    expect(coveredElsewhere(count, rp)).toBe(true);
    expect(coveredElsewhere(level, rp)).toBe(true);
    // a count on another bucket is not the MPE rule's
    expect(coveredElsewhere({ id: 'x', template: 'slotCount', params: { bucket: 'core', n: 3 } }, rp)).toBe(false);
    expect(coveredElsewhere({ id: 'y', template: 'alternativePaths', params: {} }, rp)).toBe(false);
    expect(coveredElsewhere({ id: 'z', template: 'minAU', params: { bucket: 'core', n: 3 } }, rp)).toBe(true);
  });
});

describe('choices between ways to meet a requirement', () => {
  const choice: RequirementInstance = {
    id: 'electives-choice',
    template: 'alternativePaths',
    label: 'Electives',
    params: {
      paths: [
        { id: 'two', label: '6 AU of electives', requirements: [{ id: 'two-min', template: 'minAU', params: { bucket: 'electives', n: 6 } }] },
        { id: 'three', label: '9 AU of electives', requirements: [{ id: 'three-min', template: 'minAU', params: { bucket: 'electives', n: 9 } }] },
      ],
    },
  };

  it('lists each way with its progress and marks the closest when none is met', async () => {
    const r = await run(handMade([choice]), ['ZZ2001']);
    expect(r.choices).toHaveLength(1);
    const c = r.choices[0]!;
    expect(c).toMatchObject({ id: 'electives-choice', label: 'Electives', severity: 'fail', chosen: null, closest: 'two' });
    expect(c.paths.map((p) => [p.id, p.met, p.items[0]?.progress])).toEqual([
      ['two', false, { have: 3, need: 6, unit: 'AU' }],
      ['three', false, { have: 3, need: 9, unit: 'AU' }],
    ]);
    expect(c.fixHint).toContain('6 AU of electives or 9 AU of electives');
  });

  it('says which way is met once one is', async () => {
    const r = await run(handMade([choice]), ['ZZ2001', 'ZZ2002']);
    const c = r.choices[0]!;
    expect(c.severity).toBe('pass');
    expect(c.chosen).toBe('two');
    expect(c.paths.map((p) => p.met)).toEqual([true, false]);
    const both = (await run(handMade([choice]), ['ZZ2001', 'ZZ2002', 'ZZ2003'])).choices[0]!;
    expect(both.paths.map((p) => p.met)).toEqual([true, true]);
    expect(both.chosen).toBe('two'); // the first met way is the one reported
  });

  it('has no choices when the programme has none', async () => {
    expect((await run(handMade(), ['ZZ2001'])).choices).toEqual([]);
  });
});

describe('a bucket whose minimum is a choice (every way sets an AU figure)', () => {
  const ways = (id: string, bucket: string, figures: number[]): RequirementInstance => ({
    id,
    template: 'alternativePaths',
    label: id,
    params: { paths: figures.map((n) => ({ id: `${id}-${n}`, label: `${n} AU`, requirements: [{ id: `${id}-${n}-min`, template: 'minAU', params: { bucket, n } }] })) },
  });
  const programme = (): Programme => {
    const p = handMade();
    // total 15 becomes "15 or 16", the Electives minimum 6 becomes "6 or 9"
    return { ...p, requirements: [ways('total', '*', [16, 15]), p.requirements.find((r) => r.id === 'bucket-core')!, ways('electives', 'electives', [9, 6]), p.requirements.find((r) => r.id === 'bucket-free')!] };
  };

  it('reads the lowest figure as the minimum and keeps all of them', () => {
    const rp = ruleParams(programme(), {});
    expect(rp.minimumAU.get('*')).toBe(15);
    expect(rp.minimumAU.get('electives')).toBe(6);
    expect(rp.alternativeAU.get('*')).toEqual([15, 16]);
    expect(rp.alternativeAU.get('electives')).toEqual([6, 9]);
    expect(rp.alternativeAU.has('core')).toBe(false); // a plain minimum is not a choice
  });

  it('an explicit minimum for the same bucket wins over a choice', () => {
    const p = programme();
    const rp = ruleParams({ ...p, requirements: [...p.requirements, { id: 'explicit', template: 'minAU', params: { bucket: 'electives', n: 7 } }] }, {});
    expect(rp.minimumAU.get('electives')).toBe(7);
  });

  it('the audit uses the lowest figure for the total and the bucket, and says there is more than one way', async () => {
    const r = await run(programme(), ['ZZ1001', 'ZZ1002', 'ZZ2001']);
    expect(r.audit.totalRequired).toBe(15);
    const e = r.audit.buckets.find((b) => b.id === 'electives')!;
    expect(e.required).toBe(6);
    expect(e.shortfall).toBe(3);
    const msg = r.audit.unmet.find((u) => u.bucketId === 'electives')!;
    expect(msg.message).toBe('Electives: 3 of 6 AU planned, 3 AU short.');
    expect(msg.hint).toContain('more than one way (6 or 9 AU');
    expect(r.audit.unmet.find((u) => u.bucketId === 'core')?.hint ?? '').not.toContain('more than one way');
  });
});

describe('a final year project that is typed MPE (CSC)', () => {
  const fyp = ruleParams(syntheticProgramme, {}).fyp!;
  const places = syntheticProgramme.slots.filter((s) => s.kind === 'mpe').length;
  const mod = (id: string, code: string, over: Partial<PlanModule> = {}): PlanModule => ({ id, code, title: code, au: 3, type: 'MPE', gradingType: 'letter', status: 'planned', ...over });
  const term = (modules: PlanModule[]): Term => ({ id: 't1', kind: 'regular', slot: 'Y4S1', label: 'Y4S1', mode: 'normal', overloadApproved: false, overloadCap: null, modules });
  const fypDef = def(fyp.code, 'MPE', 'mpe');
  const assign = (modules: PlanModule[]) => assignBuckets({ terms: [term(modules)], catalogue: new Map([[fyp.code, fypDef]]), programme: syntheticProgramme, bucketOverrides: {} });

  it('counts in its own bucket and does not take one of the MPE places', () => {
    const holders = Array.from({ length: places }, (_, i) => mod(`h${i}`, ''));
    const a = assign([mod('f1', fyp.code, { au: 4, part: 1 }), mod('f2', fyp.code, { au: 4, part: 2 }), ...holders]);
    const f = a.modules.filter((m) => m.code === fyp.code);
    expect(f.map((m) => [m.bucketId, m.how, m.mpeSlot])).toEqual([['mpe', 'type', null], ['mpe', 'type', null]]);
    expect(f[0]?.note).toContain('not as one of the MPE courses');
    // every place is still held by an empty placeholder, and none of them spills into BDE
    expect(a.mpeSlots.every((s) => s.occupant?.placeholder === true)).toBe(true);
    expect(a.modules.filter((m) => m.placeholder).every((m) => m.how === 'mpe-slot')).toBe(true);
  });

  it('other MPE-typed modules still take places as before', () => {
    const a = assign([mod('m1', 'QA4100'), mod('m2', 'QA4101')]);
    expect(a.modules.map((m) => [m.how, m.mpeSlot !== null])).toEqual([['mpe-slot', true], ['mpe-slot', true]]);
  });
});
