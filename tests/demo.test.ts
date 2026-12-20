import { describe, expect, it } from 'vitest';
import { KeyValueRepository, MemoryKeyValueStore } from '../src/infra/browser/KeyValueRepository';
import { PlanService } from '../src/app/services/PlanService';
import { ProgrammeService } from '../src/app/services/ProgrammeService';
import { CounterIdGenerator } from '../src/infra/system/system';
import { seedDemo } from '../src/ui/demo/seedDemo';
import { isDemoUrl } from '../src/ui/demo/demoMode';
import { tourSteps } from '../src/ui/demo/Tour';

const clock = { now: () => '2026-01-01T00:00:00.000Z' };

describe('demo', () => {
  it('fills an empty store with the made-up programme and a part-completed plan', async () => {
    const repo = new KeyValueRepository(new MemoryKeyValueStore(), clock);
    await seedDemo(repo, clock, new CounterIdGenerator());

    const programmes = new ProgrammeService(repo);
    const ids = await programmes.list();
    expect(ids).toHaveLength(1);
    const record = (await programmes.load(ids[0] as string))?.record;
    expect(record?.name).toBe('Demo Engineering');
    expect(record?.versions.every((v) => v.programme.name === 'Demo Engineering')).toBe(true);

    const plan = (await new PlanService(repo).load())?.plan;
    expect(plan).toBeTruthy();
    const modules = plan!.terms.flatMap((t) => t.modules);
    const completed = modules.filter((m) => m.status === 'completed');
    expect(completed.length).toBeGreaterThan(10);
    expect(completed.every((m) => m.grade)).toBe(true);
    expect(modules.some((m) => m.status === 'planned')).toBe(true);
    // The MPE places are filled with catalogue modules, not left empty
    expect(modules.filter((m) => m.type === 'MPE' && m.code === '')).toEqual([]);
    expect((await new ProgrammeService(repo).resolveActive(plan!)).ok).toBe(true);
  });

  it('turns on only with ?demo in the address', () => {
    expect(isDemoUrl('?demo')).toBe(true);
    expect(isDemoUrl('?x=1&demo=1')).toBe(true);
    expect(isDemoUrl('')).toBe(false);
    expect(isDemoUrl('?demonstration=1')).toBe(false);
  });

  it('the guide covers every tab and ends on the demo banner only in the demo', () => {
    const tabs = new Set(tourSteps(false).map((s) => s.tab));
    expect([...tabs].sort()).toEqual(['audit', 'gpa', 'planner', 'scenarios', 'settings']);
    expect(tourSteps(true).at(-1)?.target).toBe('demo-bar');
    expect(tourSteps(false).at(-1)?.target).toBe('guide');
  });
});
