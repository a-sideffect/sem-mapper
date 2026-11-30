import type { BucketDef, ModuleDef, ProgrammeRecord, Settings } from '../../domain/model';
import { activeContent, addVersion, manualProblems, manualProgramme, newRecord, type ManualProgrammeInput } from '../../domain/programme';
import { createDefaultTemplateRegistry, type RequirementInstance } from '../../domain/requirements';
import type { Clock } from '../ports/Clock';
import { RepositoryError } from '../ports/Repository';
import type { ProgrammeService } from './ProgrammeService';

export interface ProgrammeEdit {
  /** The whole requirement list as it should now be. */
  requirements?: RequirementInstance[];
  /** The whole module catalogue as it should now be. */
  modules?: ModuleDef[];
}

const flat = (bs: readonly BucketDef[]): BucketDef[] => bs.flatMap((b) => [b, ...flat(b.children ?? [])]);

/**
 * Edits to a programme made by hand (its requirements, its module catalogue) and programmes made by hand. An edit is never made
 * in place: it is saved as a new version, so the earlier one can be restored. Requirements are checked against their templates
 * before anything is saved.
 */
export class ProgrammeEditService {
  constructor(
    private readonly programmes: ProgrammeService,
    private readonly clock: Clock,
  ) {}

  async saveEdit(recordId: string, edit: ProgrammeEdit): Promise<ProgrammeRecord> {
    const loaded = await this.programmes.load(recordId);
    if (!loaded) throw new RepositoryError('not-found', `The programme ${recordId} is not stored.`);
    const base = activeContent(loaded.record);
    if (!base) throw new RepositoryError('bad-request', 'The programme has no version to edit.');
    const programme = JSON.parse(JSON.stringify(base.programme)) as typeof base.programme;

    if (edit.requirements) {
      const reg = createDefaultTemplateRegistry();
      const seen = new Set<string>();
      for (const r of edit.requirements) {
        if (seen.has(r.id)) throw new RepositoryError('bad-request', `Two requirements have the id "${r.id}".`);
        seen.add(r.id);
        const problems = reg.validate(r);
        if (problems.length > 0) throw new RepositoryError('bad-request', `"${r.label ?? r.id}" is not valid: ${problems.join('; ')}.`);
      }
      programme.requirements = edit.requirements;
      // the minimums shown with each bucket and the stated total follow the requirements they come from
      for (const r of edit.requirements) {
        if (r.template !== 'minAU') continue;
        const p = r.params as { bucket: string; n: number };
        if (p.bucket === '*') programme.totalAU = p.n;
        else {
          const b = flat(programme.buckets).find((x) => x.id === p.bucket);
          if (b) b.requiredAU = p.n;
        }
      }
    }
    let modules = base.modules;
    if (edit.modules) {
      const codes = new Set<string>();
      for (const m of edit.modules) {
        const code = m.code.trim().toUpperCase();
        if (code === '') throw new RepositoryError('bad-request', 'A module needs a code.');
        if (codes.has(code)) throw new RepositoryError('bad-request', `The code ${code} is in the catalogue twice.`);
        if (!Number.isFinite(m.au) || m.au < 0) throw new RepositoryError('bad-request', `${code}: the AU must be a number, 0 or more.`);
        codes.add(code);
      }
      modules = edit.modules.map((m) => ({ ...m, code: m.code.trim().toUpperCase() }));
    }
    const prev = loaded.record.versions.find((v) => v.id === loaded.record.activeVersionId)?.source;
    const updated = addVersion(loaded.record, programme, modules, { fileNames: ['(edited in the app)'], importedAt: this.clock.now(), lastUpdated: prev?.lastUpdated ?? null, ...(prev?.restricted ? { restricted: true } : {}) }, this.clock.now());
    await this.programmes.save(updated, loaded.revision);
    return updated;
  }

  /** A programme made by hand. Refused when the name and cohort are already stored. */
  async createManual(input: ManualProgrammeInput, defaults: Settings): Promise<ProgrammeRecord> {
    const problems = manualProblems(input);
    if (problems.length > 0) throw new RepositoryError('bad-request', problems.map((p) => p.message).join(' '));
    const programme = manualProgramme(input, defaults);
    if ((await this.programmes.list()).includes(programme.id)) throw new RepositoryError('bad-request', `${programme.name} ${programme.cohort} is already stored.`);
    const record = newRecord(programme, [], { fileNames: ['(made by hand)'], importedAt: this.clock.now(), lastUpdated: null }, this.clock.now());
    await this.programmes.save(record, null);
    return record;
  }
}
