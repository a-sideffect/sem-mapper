import { describe, expect, it } from 'vitest';
import { StaticCatalogueSource } from '../src/app/ports/CatalogueSource';
import { composeServices } from '../src/app/services/compose';
import type { ModuleDef, Programme, Settings } from '../src/domain/model';
import { setTermMode } from '../src/domain/exchange/edit';
import { manualProgramme } from '../src/domain/programme';
import { lastRegularSlot } from '../src/domain/plan/template';
import { graduationTerm } from '../src/domain/scenario';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';

const clock = { now: () => '2026-12-01T00:00:00.000Z' };
const defaults = { ...(ntuCcdsProfile.data.settingsDefaults as object), requirementOverrides: {} } as Settings;
const handMade = (): Programme =>
  manualProgramme({ name: 'Made Up', cohort: 'AY2031', buckets: [{ label: 'Core', requiredAU: 9, kind: 'Core' }, { label: 'Electives', requiredAU: 6, kind: 'MPE' }, { label: 'Free', requiredAU: 3, kind: 'BDE' }] }, defaults);
const def = (code: string, type: ModuleDef['type'], bucketId: string): ModuleDef => ({
  code, title: `Module ${code}`, au: 3, type, bucketId, sheetType: null, level: Number(code[2]), offering: { s1: 'yes', s2: 'yes' }, prereq: { raw: '' }, mpeList: false, specialisations: [], source: 'manual',
});
const catalogue = [def('ZZ1001', 'Core', 'core'), def('ZZ1002', 'Core', 'core'), def('ZZ1003', 'Core', 'core'), def('ZZ2001', 'MPE', 'electives'), def('ZZ2002', 'MPE', 'electives'), def('ZZ2003', 'MPE', 'electives')];

describe('suggestions for a programme whose MPE requirement has no places', () => {
  const setup = () => composeServices({ repo: new MemoryRepository(clock), catalogue: new StaticCatalogueSource('x', catalogue), programme: handMade(), clock, ids: new CounterIdGenerator() });

  it('proposes MPE modules for the MPE shortfall, and applying everything clears every shortfall', async () => {
    const s = setup();
    let cur = await s.planner.addTerm(null, 'Y1S1');
    cur = await s.planner.addTerm(cur, 'Y1S2');
    cur = await s.planner.addModule(cur, cur.plan.terms[0]!.id, { code: 'ZZ1001', title: 'Module ZZ1001', au: 3, type: 'Core', gradingType: 'letter', status: 'planned' });
    const settings = (await s.settings.load()).effective;
    const result = await s.suggest.find(cur.plan, settings);
    const by = (type: string) => result.suggestions.filter((x) => x.type === type).map((x) => x.code);
    expect(by('Core')).toEqual(['ZZ1002', 'ZZ1003']);
    expect(by('MPE')).toHaveLength(2); // the 6 AU the Electives minimum still needs
    expect(by('BDE')).toEqual([]); // any module counts as BDE and the catalogue has no BDE list, so the student chooses
    expect(result.suggestions.find((x) => x.type === 'MPE')?.reasons[0]).toContain('Electives is 6 AU short');
    expect(result.unresolved).toEqual(['BDE: 3 AU still short. Any module counts as BDE, so add what you like in the planner.']);
    expect(result.notes).toEqual([]); // there are no specialisations to choose from
    const applied = await s.suggest.apply(cur, result.suggestions);
    const audit = await s.audit.audit(applied.saved.plan, settings);
    expect(audit.audit.unmet.map((u) => u.message)).toEqual(['Free: 0 of 3 AU planned, 3 AU short.']); // only the free bucket, which is the student's to fill
  });

  it('says so when the catalogue has too few modules that count there', async () => {
    const s = composeServices({ repo: new MemoryRepository(clock), catalogue: new StaticCatalogueSource('x', catalogue.filter((m) => m.code !== 'ZZ2002' && m.code !== 'ZZ2003')), programme: handMade(), clock, ids: new CounterIdGenerator() });
    const cur = await s.planner.addTerm(null, 'Y1S1');
    const result = await s.suggest.find(cur.plan, (await s.settings.load()).effective);
    expect(result.unresolved.some((u) => u.startsWith('Electives: 3 AU still short.'))).toBe(true);
  });
});

describe('the semester a plan finishes in follows the programme', () => {
  const threeYears: Programme = { ...syntheticProgramme, template: syntheticProgramme.template.filter((t) => !t.slot.startsWith('Y4')) };

  it('an exchange in the programme\'s last semester delays graduation, wherever that is', async () => {
    const s = composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: threeYears, clock, ids: new CounterIdGenerator() });
    let cur = await s.planner.addTerm(null, 'Y3S2');
    cur = await s.planner.addModule(cur, cur.plan.terms[0]!.id, { code: 'QA4000', title: 'x', au: 3, type: 'MPE', gradingType: 'letter', status: 'planned' });
    const exchange = setTermMode(cur.plan, cur.plan.terms[0]!.id, 'exchange');
    expect(graduationTerm(exchange)?.delayed).toBe(false); // the default is the fixed Year 4 Semester 2
    expect(graduationTerm(exchange, lastRegularSlot(threeYears))).toMatchObject({ slot: 'Y3S2', delayed: true });
    expect(graduationTerm(exchange, lastRegularSlot(syntheticProgramme))?.delayed).toBe(false);
    // the scenario comparison uses the programme's own last semester
    const col = (await s.scenarios.compare([{ key: 'a', label: 'A', plan: exchange }], (await s.settings.load()).effective))[0]!;
    expect(col.graduation).toMatchObject({ slot: 'Y3S2', delayed: true });
  });
});
