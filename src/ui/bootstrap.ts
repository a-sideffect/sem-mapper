import { ProgrammeService, type ActiveProgramme, type ActiveProgrammeResult } from '../app/services/ProgrammeService';
import { PlanService } from '../app/services/PlanService';
import { HttpRepository } from '../infra/http/HttpRepository';

/** The one storage connection of the browser: the local server over HTTP. */
export const repo = new HttpRepository();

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
