import { StaticCatalogueSource } from '../../src/app/ports/CatalogueSource';
import type { CatalogueFile, Programme, ProgrammeRecord } from '../../src/domain/model';
import { programmeFromV1, type ProgrammeV1 } from '../../src/domain/programme';
import catalogueJson from '../../src/ui/demo/data/catalogue.json';
import programmeJson from '../../src/ui/demo/data/programme.json';

/**
 * A SYNTHETIC programme for the tests: the same structure a real programme has (buckets with minimums, a recommended
 * schedule, MPE places, five specialisation lists, an internship, a multi-part final project and CSL) with invented module
 * codes (prefixes QA to QF), titles and notes. No real curriculum content lives in the repository; the real programme is
 * imported from the student's own files and its checks live in the git-ignored tests-local/.
 */
export const syntheticV1: ProgrammeV1 = programmeJson as unknown as ProgrammeV1;
export const syntheticCatalogueFile: CatalogueFile = catalogueJson as unknown as CatalogueFile;

export const syntheticRecord: ProgrammeRecord = programmeFromV1(syntheticV1, syntheticCatalogueFile);
export const syntheticProgramme: Programme = (syntheticRecord.versions[0] as { programme: Programme }).programme;

export function syntheticCatalogueSource(): StaticCatalogueSource {
  return new StaticCatalogueSource('synthetic', syntheticCatalogueFile.modules);
}
