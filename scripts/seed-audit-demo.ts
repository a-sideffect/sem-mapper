/**
 * Developer helper: writes a realistic mid-degree demo plan into a data directory, for checking the Audit page by eye.
 * It stores the SYNTHETIC programme the tests use (made-up modules) and a plan on it, so it can be opened in the app.
 * Usage: npx tsx scripts/seed-audit-demo.ts <data-dir>
 * Never run it against the real data/ folder (it overwrites plan.json).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeServices } from '../src/app/services/compose';
import { JsonFileRepository } from '../src/infra/json-file/JsonFileRepository';
import { ProgrammeService } from '../src/app/services/ProgrammeService';
import { syntheticCatalogueSource, syntheticProgramme, syntheticRecord } from '../tests/helpers/syntheticProgramme';
import { CounterIdGenerator, systemClock } from '../src/infra/system/system';
import { inputFromModule } from '../src/domain/plan/moduleInput';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.argv[2];
if (!dir) throw new Error('Give a data directory.');
if (path.resolve(dir) === path.resolve(root, 'data') && !process.argv.includes('--force')) {
  throw new Error('Refusing to overwrite the real data/ folder. Pass a separate folder (or --force if you really mean it).');
}

const repo = new JsonFileRepository(dir, { clock: systemClock, keepBackups: 10 });
const s = composeServices({ repo, catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock: systemClock, ids: new CounterIdGenerator() });

async function main() {
  await new ProgrammeService(repo).save(syntheticRecord, null);
  let cur = (await s.planner.applyTemplate(null)).saved;
  // Year 1 and Year 2 Sem 1 done with grades.
  const grades = ['A', 'A-', 'B+', 'B', 'A', 'B+', 'A-'];
  for (const slot of ['Y1S1', 'Y1S2', 'Y2S1'] as const) {
    const t = cur.plan.terms.find((x) => x.slot === slot)!;
    for (const [i, m] of t.modules.entries()) {
      if (m.code === '') continue;
      cur = await s.planner.updateModule(cur, m.id, { ...inputFromModule(m), status: 'completed', grade: grades[i % grades.length] as 'A', expectedGrade: '' });
    }
  }
  // Fill the six MPE placeholders: two level 3 and four level 4, a mix of AI and others.
  const codes = ['QA3000', 'QA3010', 'QA4000', 'QA4001', 'QA4002', 'QA4003'];
  const placeholders = cur.plan.terms.flatMap((t) => t.modules.filter((m) => m.code === '' && m.type === 'MPE'));
  for (const [i, m] of placeholders.entries()) {
    cur = await s.planner.updateModule(cur, m.id, { ...inputFromModule(m), code: codes[i] as string, title: codes[i] as string });
  }
  // A 7th level 4 MPE (spills to BDE) and two extra BDE courses (surplus).
  const last = cur.plan.terms.find((t) => t.slot === 'Y4S2')!;
  const base = { title: 'x', au: 3, gradingType: 'letter' as const, status: 'planned' as const };
  cur = await s.planner.addModule(cur, last.id, { ...base, code: 'QA4061', type: 'MPE' });
  cur = await s.planner.addModule(cur, last.id, { ...base, code: 'ZZ2001', type: 'BDE' });
  await s.planner.addModule(cur, last.id, { ...base, code: 'ZZ2002', type: 'BDE' });
}
main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
