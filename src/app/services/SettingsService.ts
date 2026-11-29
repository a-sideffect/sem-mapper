import { SETTINGS_SCHEMA_VERSION, type Programme, type Settings, type SettingsOverrides } from '../../domain/model';
import { mergeOverrides, resolveSettings } from '../../domain/settings/resolve';
import type { Repository } from '../ports/Repository';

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
    const overrides = env?.data ?? {};
    return { overrides, effective: resolveSettings(this.programme.defaults, overrides), revision: env?.revision ?? null };
  }

  /** Lays `patch` over the saved overrides and saves. */
  async update(patch: SettingsOverrides): Promise<LoadedSettings> {
    const current = await this.load();
    const next = mergeOverrides(current.overrides, patch);
    const env = await this.repo.write(KEY, next, { expectedRevision: current.revision, schemaVersion: SETTINGS_SCHEMA_VERSION });
    return { overrides: env.data, effective: resolveSettings(this.programme.defaults, env.data), revision: env.revision };
  }

  setTheme(theme: 'light' | 'dark' | null): Promise<LoadedSettings> {
    return this.update({ theme });
  }

  /** Replaces all saved overrides (used when importing a backup file). */
  async replace(overrides: SettingsOverrides): Promise<LoadedSettings> {
    const current = await this.load();
    const env = await this.repo.write(KEY, overrides, { expectedRevision: current.revision, schemaVersion: SETTINGS_SCHEMA_VERSION });
    return { overrides: env.data, effective: resolveSettings(this.programme.defaults, env.data), revision: env.revision };
  }
}
