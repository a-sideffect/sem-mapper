import { ProgrammeService, type ActiveProgramme, type ActiveProgrammeResult } from '../app/services/ProgrammeService';
import { PlanService } from '../app/services/PlanService';
import type { Repository } from '../app/ports/Repository';
import { HttpRepository } from '../infra/http/HttpRepository';
import { KeyValueRepository } from '../infra/browser/KeyValueRepository';
import { IndexedDbStore, requestPersistentStorage, webLock } from '../infra/browser/IndexedDbStore';
import { systemClock } from '../infra/system/system';
import { chooseStorageMode } from './storageMode';

/** Where this copy of the app keeps its data: the local server's files, or this browser (the hosted app). */
export const storageMode = chooseStorageMode(window.location.hostname, import.meta.env.VITE_STORAGE as string | undefined);

/** The one storage connection of the browser. */
export const repo: Repository =
  storageMode === 'server' ? new HttpRepository() : new KeyValueRepository(new IndexedDbStore(), systemClock, webLock());

if (storageMode === 'browser') void requestPersistentStorage();

let active: ActiveProgramme | null = null;

/** Finds the programme to plan with, before the app is built. With none stored the setup screen is shown instead. */
export async function bootstrapProgramme(): Promise<ActiveProgrammeResult> {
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
