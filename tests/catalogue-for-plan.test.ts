import { describe, expect, it } from 'vitest';
import { PlanCatalogue, StaticCatalogueSource } from '../src/app/ports/CatalogueSource';
import { composeServices } from '../src/app/services/compose';
import type { ModuleDef, Plan } from '../src/domain/model';
import { emptyPlan } from '../src/domain/plan/edit';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';

const clock = { now: () => '2026-01-01T00:00:00.000Z' };

const def = (code: string, title: string, bucketId: string, source: ModuleDef['source'] = 'manual'): ModuleDef => ({
  code,
  title,
  au: 3,
  type: bucketId.startsWith('icc') ? 'ICC' : 'Core',
  bucketId,
  sheetType: null,
  level: 2,
  offering: { s1: 'yes', s2: 'yes' },
  prereq: { raw: '' },
  mpeList: false,
  specialisations: [],
  source,
});

describe('PlanCatalogue', () => {
  it('evaluates each scenario with its own manual modules during compare()', async () => {
    const repo = new MemoryRepository(clock);
    const services = composeServices({
      repo,
      catalogue: syntheticCatalogueSource(),
      programme: syntheticProgramme,
      clock,
      ids: new CounterIdGenerator(),
    });

    // Main plan has no manual modules and no modules placed.
    const mainPlan: Plan = emptyPlan('main', syntheticProgramme.id);
    const savedMain = await services.plans.save(mainPlan, null);

    // Scenario has a manual ICC module ZZ9999 whose sub-bucket ('icc.common') comes from its own manualModules.
    const scenarioPlan: Plan = {
      ...emptyPlan('sc-1', syntheticProgramme.id),
      name: 'With Manual ICC',
      terms: [
        {
          id: 't1',
          kind: 'regular',
          slot: 'Y1S1',
          label: 'Year 1 Sem 1',
          mode: 'normal',
          overloadApproved: false,
          overloadCap: null,
          modules: [
            {
              id: 'm1',
              code: 'ZZ9999',
              title: 'Custom ICC Module',
              au: 3,
              type: 'ICC',
              gradingType: 'letter',
              status: 'planned',
            },
          ],
        },
      ],
      manualModules: [def('ZZ9999', 'Custom ICC Module', 'icc.common')],
    };
    await services.scenarios.saveAs('With Manual ICC', scenarioPlan, 'main');

    const [mainCol, scCol] = await services.scenarios.compare(
      [
        { key: 'main', label: 'Working', plan: savedMain.plan },
        { key: 'sc', label: 'With Manual ICC', plan: scenarioPlan },
      ],
      syntheticProgramme.defaults,
    );

    expect(mainCol?.buckets.find((b) => b.id === 'icc.common')?.planned).toBe(0);
    expect(scCol?.buckets.find((b) => b.id === 'icc.common')?.planned).toBe(3);
  });

  it('gives manual entries in forPlan precedence over built-in entries with the same code', async () => {
    const base = new StaticCatalogueSource('built-in', [
      def('QA1003', 'Built-in title', 'core', 'ce-curriculum'),
      def('QA1004', 'Other', 'core', 'ce-curriculum'),
    ]);
    const cat = new PlanCatalogue(base, async () => null);

    const planWithOverride: Plan = {
      ...emptyPlan('p1', syntheticProgramme.id),
      manualModules: [def('QA1003', 'Manual override', 'core')],
    };

    const forOverride = await cat.forPlan(planWithOverride);
    expect(forOverride.find((m) => m.code === 'QA1003')).toMatchObject({ title: 'Manual override', source: 'manual' });
    expect(forOverride.find((m) => m.code === 'QA1004')).toMatchObject({ title: 'Other', source: 'ce-curriculum' });

    const forOther = await cat.forPlan(emptyPlan('p2', syntheticProgramme.id));
    expect(forOther.find((m) => m.code === 'QA1003')).toMatchObject({ title: 'Built-in title', source: 'ce-curriculum' });
  });
});
