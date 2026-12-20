import { describe, expect, it } from 'vitest';
import { migrateGpaMapperExport } from '../src/app/import/gpaMapperMigration';
import { parseBundle } from '../src/app/import/bundle';
import { PlanService } from '../src/app/services/PlanService';
import { PrereqService } from '../src/app/services/PrereqService';
import { ScenarioService } from '../src/app/services/ScenarioService';
import { AuditService } from '../src/app/services/AuditService';
import { GraduationService } from '../src/app/services/GraduationService';
import { PlanCatalogue } from '../src/app/ports/CatalogueSource';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { validatePlan } from '../src/domain/plan/validate';
import { validateSettingsOverrides } from '../src/domain/settings/resolve';
import { emptyPlan } from '../src/domain/plan/edit';
import { manualId } from '../src/domain/programme/manual';
import { recordProblems } from '../src/domain/programme/record';
import { exchangeEligibilityRule } from '../src/domain/rules/special.rules';
import { createRuleContext } from '../src/domain/rules/Rule';
import { resolveSettings } from '../src/domain/settings/resolve';
import { fypGrade } from '../src/domain/honours/honours';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import type { Clock } from '../src/app/ports/Clock';
import type { IdGenerator } from '../src/app/ports/IdGenerator';
import type { Plan } from '../src/domain/model';

let tick = 0;
const clock: Clock = { now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString() };
let idSeq = 0;
const ids: IdGenerator = { next: (prefix) => `${prefix}-${++idSeq}` };

describe('plan, settings, migration and rule validation', () => {
  it('deduplicates module ids across semesters and clamps negative/Infinity AU in gpaMapperMigration', () => {
    const res = migrateGpaMapperExport(
      {
        semesters: [
          {
            id: 's1',
            name: 'Y1S1',
            modules: [{ id: 'dup', code: 'QA1001', title: 'A', au: 3, grade: 'A', type: 'Core' }],
          },
          {
            id: 's2',
            name: 'Y1S2',
            modules: [
              { id: 'dup', code: 'QA1002', title: 'B', au: -5, grade: 'B', type: 'Core' },
              { id: 'inf', code: 'QA1003', title: 'C', au: Infinity, grade: 'B+', type: 'Core' },
            ],
          },
        ],
        targetCGPA: 'Infinity',
        remainingAU: '12',
      },
      { planId: 'main', programmeId: syntheticProgramme.id },
    );
    expect(validatePlan(res.plan)).toEqual([]);
    const allIds = res.plan.terms.flatMap((t) => t.modules.map((m) => m.id));
    expect(new Set(allIds).size).toBe(allIds.length);
    const allAUs = res.plan.terms.flatMap((t) => t.modules.map((m) => m.au));
    expect(allAUs).toEqual([3, 0, 0]);
    expect(res.plan.gpa.targetCGPA).toBeNull();
    expect(res.plan.gpa.remainingAU).toBe(12);
  });

  it('rejects invalid plans in PlanService.save and validates manualModules/exchangeMappings/settings', async () => {
    const repo = new MemoryRepository(clock);
    const plans = new PlanService(repo);
    const bad = { ...emptyPlan('main', syntheticProgramme.id), manualModules: [{ bad: true }] } as unknown as Plan;
    await expect(plans.save(bad, null)).rejects.toMatchObject({ code: 'bad-request' });
    expect(await plans.load()).toBeNull();

    expect(validatePlan({ ...emptyPlan('main', 'p'), exchangeMappings: [{ id: 'e1' }] })).not.toEqual([]);
    expect(validateSettingsOverrides({ fgo: null })).not.toEqual([]);
    expect(() => parseBundle(JSON.stringify({ app: 'sem-mapper', bundleVersion: 0, plan: emptyPlan('main', 'p') }))).toThrow();
    expect(() => parseBundle(JSON.stringify({ app: 'sem-mapper', bundleVersion: 1.5, plan: emptyPlan('main', 'p') }))).toThrow();
  });

  it('PrereqService.explain uses manualModules from the given plan (not only saved main)', async () => {
    const base = emptyPlan('sc1', syntheticProgramme.id);
    const planWithManual: Plan = {
      ...base,
      manualModules: [
        {
          code: 'ZZ9001',
          title: 'Scenario Only Module',
          au: 3,
          type: 'BDE',
          bucketId: null,
          sheetType: null,
          level: 9,
          offering: { s1: 'yes', s2: 'yes' },
          prereq: { raw: '' },
          mpeList: false,
          specialisations: [],
          source: 'manual',
        },
      ],
    };
    const svc = new PrereqService(new PlanCatalogue(syntheticCatalogueSource(), async () => null));
    const exp = await svc.explain(planWithManual, 'ZZ9001');
    expect(exp).not.toBeNull();
    expect(exp?.title).toBe('Scenario Only Module');
  });

  it('ScenarioService.adopt validates keepCurrentAs before overwriting main', async () => {
    const repo = new MemoryRepository(clock);
    const plans = new PlanService(repo);
    const catalogue = syntheticCatalogueSource();
    const audit = new AuditService({ programme: syntheticProgramme, catalogue, plans });
    const graduation = new GraduationService({ programme: syntheticProgramme, catalogue, clock });
    const scenarios = new ScenarioService({ repo, plans, programme: syntheticProgramme, ids, audit, graduation });

    const initial = await plans.save({ ...emptyPlan('main', syntheticProgramme.id), name: 'Original' }, null);
    const sc = await scenarios.saveAs('Alt', { ...emptyPlan('alt', syntheticProgramme.id), name: 'Alt' }, 'main');

    await expect(scenarios.adopt(sc.id, initial, '   ')).rejects.toMatchObject({ code: 'bad-request' });
    const stillMain = await plans.load();
    expect(stillMain?.plan.name).toBe('Original');
    expect(stillMain?.revision).toBe(1);
  });

  it('clamps manualId to <= 64 chars and checks core programme fields in recordProblems', () => {
    const id = manualId({ name: 'Bachelor of Very Long Engineering Programme Title With Honours In Everything', cohort: 'AY2026' });
    expect(id.length).toBeLessThanOrEqual(64);
    expect(id.endsWith('-ay2026')).toBe(true);
    expect(id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);

    const problems = recordProblems({
      id: 'p1',
      cohort: 'AY2026',
      activeVersionId: 'v1',
      versions: [{ id: 'v1', programme: { requirements: [], slots: [] }, modules: [] }],
    });
    expect(problems.length).toBeGreaterThan(0);
  });

  it('exchangeEligibilityRule deduplicates retaken module AU', () => {
    const plan: Plan = {
      ...emptyPlan('main', syntheticProgramme.id),
      terms: [
        {
          id: 't1',
          kind: 'regular',
          slot: 'Y1S1',
          label: 'Y1S1',
          mode: 'normal',
          overloadApproved: false,
          overloadCap: null,
          modules: [{ id: 'm1', code: 'QA1001', title: 'Intro', au: 3, type: 'Core', gradingType: 'letter', status: 'completed', grade: 'F' }],
        },
        {
          id: 't2',
          kind: 'regular',
          slot: 'Y1S2',
          label: 'Y1S2',
          mode: 'normal',
          overloadApproved: false,
          overloadCap: null,
          modules: [{ id: 'm2', code: 'QA1001', title: 'Intro', au: 3, type: 'Core', gradingType: 'letter', status: 'completed', grade: 'B' }],
        },
        {
          id: 't3',
          kind: 'regular',
          slot: 'Y2S1',
          label: 'Y2S1',
          mode: 'exchange',
          overloadApproved: false,
          overloadCap: null,
          modules: [],
        },
      ],
    };
    const settings = resolveSettings(syntheticProgramme.defaults, { exchange: { minAUCompleted: 4 } });
    const ctx = createRuleContext({ plan, programme: syntheticProgramme, settings, catalogue: [] });
    const results = exchangeEligibilityRule.evaluate(ctx);
    expect(results[0]?.severity).toBe('warn');
    expect(results[0]?.message).toContain('3 AU');
  });

  it('fypGrade honours requirementOverrides moduleCode', () => {
    const dist = syntheticProgramme.requirements.find((r) => r.template === 'distinction');
    if (!dist) return;
    const plan: Plan = {
      ...emptyPlan('main', syntheticProgramme.id),
      terms: [
        {
          id: 't1',
          kind: 'regular',
          slot: 'Y4S1',
          label: 'Y4S1',
          mode: 'normal',
          overloadApproved: false,
          overloadCap: null,
          modules: [{ id: 'm1', code: 'ALT999', title: 'Alt FYP', au: 8, type: 'Core', gradingType: 'letter', status: 'completed', grade: 'A' }],
        },
      ],
    };
    const overridden = fypGrade(plan.terms, syntheticProgramme, undefined, {
      requirementOverrides: { [dist.id]: { moduleCode: 'ALT999' } },
    });
    expect(overridden.average).toBe(5);
    expect(overridden.partsGraded).toBe(1);
  });
});
