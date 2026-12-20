import { SETTINGS_SCHEMA_VERSION, type Programme, type Settings, type SettingsOverrides } from '../../domain/model';
import { mergeOverrides, resolveSettings, validateSettingsOverrides } from '../../domain/settings/resolve';
import { RepositoryError, RevisionConflictError, type Repository } from '../ports/Repository';

const KEY = { collection: 'settings', id: 'main' } as const;

export interface LoadedSettings {
  /** Only what the student changed. */
  overrides: SettingsOverrides;
  /** Programme defaults overlaid with the overrides: what the rules and screens actually use. */
  effective: Settings;
  /** null when nothing has been saved yet. */
  revision: number | null;
}

export class SettingsService {
  constructor(
    private readonly repo: Repository,
    private readonly programme: Programme,
  ) {}

  async load(): Promise<LoadedSettings> {
    const env = await this.repo.read<SettingsOverrides>(KEY);
    if (env && env.schemaVersion > SETTINGS_SCHEMA_VERSION) {
      throw new RepositoryError(
        'bad-request',
        `The saved settings use format ${env.schemaVersion}, newer than this app understands (${SETTINGS_SCHEMA_VERSION}).`,
      );
    }
    const overrides = env?.data ?? {};
    if (env) {
      const problems = validateSettingsOverrides(overrides);
      if (problems.length > 0) {
        throw new RepositoryError('corrupt-document', `The saved settings cannot be read: ${problems[0]}`);
      }
    }
    return { overrides, effective: resolveSettings(this.programme.defaults, overrides), revision: env?.revision ?? null };
  }

  /** Lays `patch` over the saved overrides and saves. */
  async update(patch: SettingsOverrides, expectedRevision?: number | null): Promise<LoadedSettings> {
    const current = await this.load();
    if (expectedRevision !== undefined && expectedRevision !== current.revision) {
      throw new RevisionConflictError('Settings were changed elsewhere. Reload and try again.', current.revision);
    }
    const next = mergeOverrides(current.overrides, patch);
    const problems = validateSettingsOverrides(next);
    if (problems.length > 0) throw new RepositoryError('bad-request', `Invalid settings: ${problems[0]}`);
    const env = await this.repo.write(KEY, next, { expectedRevision: current.revision, schemaVersion: SETTINGS_SCHEMA_VERSION });
    return { overrides: env.data, effective: resolveSettings(this.programme.defaults, env.data), revision: env.revision };
  }

  setTheme(theme: 'light' | 'dark' | null, expectedRevision?: number | null): Promise<LoadedSettings> {
    return this.update({ theme }, expectedRevision);
  }

  /** Replaces all saved overrides (used when importing a backup file). */
  async replace(overrides: SettingsOverrides, expectedRevision?: number | null): Promise<LoadedSettings> {
    const problems = validateSettingsOverrides(overrides);
    if (problems.length > 0) throw new RepositoryError('bad-request', `Invalid settings: ${problems[0]}`);
    const current = await this.load();
    if (expectedRevision !== undefined && expectedRevision !== current.revision) {
      throw new RevisionConflictError('Settings were changed elsewhere. Reload and try again.', current.revision);
    }
    const env = await this.repo.write(KEY, overrides, { expectedRevision: current.revision, schemaVersion: SETTINGS_SCHEMA_VERSION });
    return { overrides: env.data, effective: resolveSettings(this.programme.defaults, env.data), revision: env.revision };
  }
}
