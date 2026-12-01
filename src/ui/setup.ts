import { ProgrammeEditService } from '../app/services/ProgrammeEditService';
import { ProgrammeImportService } from '../app/services/ProgrammeImportService';
import { ProgrammeService } from '../app/services/ProgrammeService';
import type { Settings } from '../domain/model';
import { ntuCcdsProfile } from '../infra/builtin/profiles';
import { createExtractService } from '../infra/import';
import { systemClock } from '../infra/system/system';
import { repo } from './bootstrap';

/**
 * The services for setting a programme up. They need no active programme (the first run has none) and read and write only the
 * stored programmes, never the plan. Whatever they save takes effect when the page is loaded again.
 */
export const programmeStore = new ProgrammeService(repo);
export const importer = new ProgrammeImportService({ extract: createExtractService(), profile: ntuCcdsProfile, programmes: programmeStore, clock: systemClock });
export const editor = new ProgrammeEditService(programmeStore, systemClock);
export const newProgrammeDefaults = { ...(ntuCcdsProfile.data.settingsDefaults as object), requirementOverrides: {} } as Settings;

/** What to do after the page reloads with a new programme: fill the recommended schedule, or open the Data tab first. */
export const AFTER_SETUP_KEY = 'sem-mapper-after-setup';
export type AfterSetup = 'fill' | 'data';

export function reloadAfterSetup(next: AfterSetup | null): void {
  try {
    if (next) sessionStorage.setItem(AFTER_SETUP_KEY, next);
  } catch {
    /* the page still reloads; the planner is then simply opened */
  }
  window.location.reload();
}

export function takeAfterSetup(): AfterSetup | null {
  try {
    const v = sessionStorage.getItem(AFTER_SETUP_KEY);
    sessionStorage.removeItem(AFTER_SETUP_KEY);
    return v === 'fill' || v === 'data' ? v : null;
  } catch {
    return null;
  }
}

export const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
