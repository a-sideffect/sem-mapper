import programmeJson from '../../../programmes/ce-ay2025/programme.json';
import catalogueJson from '../../../programmes/ce-ay2025/catalogue.json';
import type { CatalogueFile, Programme, ProgrammeRecord } from '../../domain/model';
import { programmeFromV1, type ProgrammeV1 } from '../../domain/programme';
import { StaticCatalogueSource } from '../../app/ports/CatalogueSource';

// The JSON files are plain data. Their shape is verified by tests/data-integrity.test.ts, so the cast is safe.
export const builtInCatalogueFile = catalogueJson as unknown as CatalogueFile;

/** CE AY2025 as a v2 programme record. Temporary: replaced by the import pipeline (Phase 5), when programmes/ce-ay2025 leaves the repo. */
export const builtInRecord: ProgrammeRecord = programmeFromV1(programmeJson as unknown as ProgrammeV1, builtInCatalogueFile);
export const builtInProgramme: Programme = (builtInRecord.versions[0] as { programme: Programme }).programme;

/** Built-in module data (CE AY2025). */
export function builtInCatalogueSource(): StaticCatalogueSource {
  return new StaticCatalogueSource('built-in', builtInCatalogueFile.modules);
}
