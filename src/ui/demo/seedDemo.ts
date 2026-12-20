import { StaticCatalogueSource } from '../../app/ports/CatalogueSource';
import type { Repository } from '../../app/ports/Repository';
import type { Clock } from '../../app/ports/Clock';
import type { IdGenerator } from '../../app/ports/IdGenerator';
import { composeServices } from '../../app/services/compose';
import { ProgrammeService } from '../../app/services/ProgrammeService';
import type { CatalogueFile, Grade, Programme, ProgrammeRecord } from '../../domain/model';
import { inputFromModule } from '../../domain/plan/moduleInput';
import { programmeFromV1, type ProgrammeV1 } from '../../domain/programme';
import catalogueJson from './data/catalogue.json';
import programmeJson from './data/programme.json';

/**
 * The demo programme: a made-up degree with the same structure as a real one (buckets, a recommended schedule, MPE places,
 * specialisations, an internship, a final project). Every code, title and number is invented; no real curriculum is shipped.
 */
export function demoRecord(): ProgrammeRecord {
  const record = programmeFromV1(programmeJson as unknown as ProgrammeV1, catalogueJson as unknown as CatalogueFile);
  const name = 'Demo Engineering';
  return { ...record, name, versions: record.versions.map((v) => ({ ...v, programme: { ...v.programme, name } })) };
}

/**
 * Fills an empty repository with the demo: the programme, the recommended schedule, Year 1 and Year 2 Semester 1 completed
 * with grades, and the MPE places filled in, so every tab has something to show.
 */
export async function seedDemo(repo: Repository, clock: Clock, ids: IdGenerator): Promise<void> {
  const record = demoRecord();
  await new ProgrammeService(repo).save(record, null);
  const programme = (record.versions[0] as { programme: Programme }).programme;
  const modules = (catalogueJson as unknown as CatalogueFile).modules;
  const s = composeServices({
    repo,
    catalogue: new StaticCatalogueSource('demo', modules),
    programme,
    clock,
    ids,
  });

  let cur = (await s.planner.applyTemplate(null)).saved;
  const grades: Grade[] = ['A', 'A-', 'B+', 'B', 'A', 'B+', 'A-'];
  for (const slot of ['Y1S1', 'Y1S2', 'Y2S1'] as const) {
    const term = cur.plan.terms.find((t) => t.slot === slot);
    if (!term) continue;
    for (const [i, m] of term.modules.entries()) {
      if (m.code === '') continue;
      cur = await s.planner.updateModule(cur, m.id, { ...inputFromModule(m), status: 'completed', grade: grades[i % grades.length] as Grade, expectedGrade: '' });
    }
  }
  const mpeCodes = ['QA3000', 'QA3010', 'QA4000', 'QA4001', 'QA4002', 'QA4003'];
  const places = cur.plan.terms.flatMap((t) => t.modules.filter((m) => m.code === '' && m.type === 'MPE'));
  for (const [i, m] of places.entries()) {
    const code = mpeCodes[i];
    if (!code) break;
    cur = await s.planner.updateModule(cur, m.id, { ...inputFromModule(m), code, title: modules.find((x) => x.code === code)?.title ?? code });
  }
}
