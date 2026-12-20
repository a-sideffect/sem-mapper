import { ProgrammeService, type ActiveProgramme, type ActiveProgrammeResult } from '../app/services/ProgrammeService';
import { PlanService } from '../app/services/PlanService';
import type { Repository } from '../app/ports/Repository';
import { HttpRepository } from '../infra/http/HttpRepository';
import { KeyValueRepository } from '../infra/browser/KeyValueRepository';
import { IndexedDbStore, requestPersistentStorage, webLock } from '../infra/browser/IndexedDbStore';
import { RandomIdGenerator, systemClock } from '../infra/system/system';
import { DEMO_DB, isDemoUrl } from './demo/demoMode';
import { chooseStorageMode } from './storageMode';

/** Where this copy of the app keeps its data: the local server's files, or this browser (the hosted app). */
export const storageMode = chooseStorageMode(window.location.hostname, import.meta.env.VITE_STORAGE as string | undefined);

/** The demo (?demo): a made-up plan in its own browser database, never mixed with the student's own data, in either mode. */
export const demoMode = isDemoUrl(window.location.search);
const demoStore = demoMode ? new IndexedDbStore(DEMO_DB) : null;

/** The one storage connection of the browser. */
export const repo: Repository = demoStore
  ? new KeyValueRepository(demoStore, systemClock, webLock(DEMO_DB))
  : storageMode === 'server'
    ? new HttpRepository()
    : new KeyValueRepository(new IndexedDbStore(), systemClock, webLock());

if (storageMode === 'browser' && !demoMode) void requestPersistentStorage();

/** Starts the demo over: its database is emptied and filled again on the next load. */
export async function resetDemo(): Promise<void> {
  await demoStore?.clear();
  window.location.reload();
}

let active: ActiveProgramme | null = null;

/** Finds the programme to plan with, before the app is built. With none stored the setup screen is shown instead. */
export async function bootstrapProgramme(): Promise<ActiveProgrammeResult> {
  if (demoMode) {
    const hasProgramme = (await new ProgrammeService(repo).list()).length > 0;
    const existingPlan = hasProgramme ? await new PlanService(repo).load() : null;
    if (!hasProgramme || !existingPlan) {
      if (hasProgramme && demoStore) await demoStore.clear(); // recover from an interrupted earlier demo seed
      const { seedDemo } = await import('./demo/seedDemo'); // loaded only for the demo
      await seedDemo(repo, systemClock, new RandomIdGenerator());
    }
  }
  const plan = await new PlanService(repo).load();
  const result = await new ProgrammeService(repo).resolveActive(plan?.plan ?? null);
  if (result.ok) active = result.active;
  return result;
}

/** The programme chosen at start-up. Only call after bootstrapProgramme() succeeded (services.ts is imported after that). */
export function activeProgramme(): ActiveProgramme {
  if (!active) throw new Error('No programme is active: bootstrapProgramme() must succeed before the app is loaded.');
  return active;
}
