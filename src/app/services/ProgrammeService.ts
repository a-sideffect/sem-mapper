import { PROGRAMME_RECORD_SCHEMA_VERSION, type ModuleDef, type Plan, type Programme, type ProgrammeRecord, type ProgrammeVersion } from '../../domain/model';
import { activeVersion, recordProblems } from '../../domain/programme';
import { StaticCatalogueSource } from '../ports/CatalogueSource';
import { RepositoryError, type Repository } from '../ports/Repository';

/** A programme ready to plan with: the stored record, the version in use, and its definition and modules. */
export interface ActiveProgramme {
  record: ProgrammeRecord;
  version: ProgrammeVersion;
  programme: Programme;
  modules: ModuleDef[];
  /** Revision of the stored document, or null when the programme was not read from storage (built-in data). */
  revision: number | null;
}

/** Why no programme can be used yet. */
export type NoProgramme =
  | { reason: 'none' }
  /** The saved plan belongs to a programme that is not stored (for example it has not been imported yet). */
  | { reason: 'plan-programme-missing'; programmeId: string };

export type ActiveProgrammeResult = { ok: true; active: ActiveProgramme } | ({ ok: false } & NoProgramme);

export class ProgrammeService {
  /**
   * @param fallback Programme data that ships with the app, used only when nothing is stored. It goes away once the import
   *                 pipeline can produce the programme from the user's own files.
   */
  constructor(
    private readonly repo: Repository,
    private readonly fallback: ProgrammeRecord | null = null,
  ) {}

  async list(): Promise<string[]> {
    return this.repo.list('programmes');
  }

  async load(id: string): Promise<{ record: ProgrammeRecord; revision: number } | null> {
    const env = await this.repo.read<ProgrammeRecord>({ collection: 'programmes', id });
    if (!env) return null;
    if (env.schemaVersion > PROGRAMME_RECORD_SCHEMA_VERSION) {
      throw new RepositoryError('bad-request', `Programme "${id}" uses format ${env.schemaVersion}, newer than this app understands (${PROGRAMME_RECORD_SCHEMA_VERSION}).`);
    }
    const problems = recordProblems(env.data);
    if (problems.length > 0) throw new RepositoryError('corrupt-document', `Programme "${id}" cannot be used: ${problems.join('; ')}.`);
    return { record: env.data, revision: env.revision };
  }

  /** Saves a record. `expectedRevision` is null for a new programme. */
  async save(record: ProgrammeRecord, expectedRevision: number | null): Promise<{ record: ProgrammeRecord; revision: number }> {
    const problems = recordProblems(record);
    if (problems.length > 0) throw new RepositoryError('bad-request', `Programme cannot be saved: ${problems.join('; ')}.`);
    const env = await this.repo.write({ collection: 'programmes', id: record.id }, record, { expectedRevision, schemaVersion: PROGRAMME_RECORD_SCHEMA_VERSION });
    return { record: env.data, revision: env.revision };
  }

  /**
   * Which programme to plan with. The saved plan's programme wins; with no plan, the only stored programme (or the first one);
   * with nothing stored, the built-in fallback if there is one. A plan whose programme is not available is reported, never
   * silently switched to another programme.
   */
  async resolveActive(plan: Pick<Plan, 'programmeId'> | null): Promise<ActiveProgrammeResult> {
    const ids = await this.list();
    const want = plan?.programmeId;
    const pick = want !== undefined && ids.includes(want) ? want : want === undefined ? ids[0] : undefined;
    if (pick !== undefined) {
      const loaded = await this.load(pick);
      if (loaded) return this.asResult(loaded.record, loaded.revision);
    }
    const fb = this.fallback;
    if (fb && (want === undefined || want === fb.id)) return this.asResult(fb, null);
    if (want !== undefined) return { ok: false, reason: 'plan-programme-missing', programmeId: want };
    return { ok: false, reason: 'none' };
  }

  private asResult(record: ProgrammeRecord, revision: number | null): ActiveProgrammeResult {
    const version = activeVersion(record);
    if (!version) return { ok: false, reason: 'none' };
    return { ok: true, active: { record, version, programme: version.programme, modules: version.modules, revision } };
  }

  /** The module source for an active programme. */
  catalogueOf(active: ActiveProgramme): StaticCatalogueSource {
    return new StaticCatalogueSource(`programme:${active.record.id}`, active.modules);
  }
}
