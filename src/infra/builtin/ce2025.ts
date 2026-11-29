import programmeJson from '../../../programmes/ce-ay2025/programme.json';
import catalogueJson from '../../../programmes/ce-ay2025/catalogue.json';
import type { CatalogueFile, Programme } from '../../domain/model';
import { StaticCatalogueSource } from '../../app/ports/CatalogueSource';

// The JSON files are plain data. Their shape is verified by tests/data-integrity.test.ts, so the cast is safe.
export const builtInProgramme = programmeJson as unknown as Programme;
export const builtInCatalogueFile = catalogueJson as unknown as CatalogueFile;

/** Built-in module data (CE AY2025). */
export function builtInCatalogueSource(): StaticCatalogueSource {
  return new StaticCatalogueSource('built-in', builtInCatalogueFile.modules);
}
