import { SETTINGS_SCHEMA_VERSION, type SettingsOverrides } from '../../domain/model';
import { migrateGpaMapperText, type MigrationResult } from '../import/gpaMapperMigration';
import type { SlotChoice } from '../import/slotSuggestion';
import type { Repository } from '../ports/Repository';
import { PlanService, type LoadedPlan } from './PlanService';

const SETTINGS = { collection: 'settings', id: 'main' } as const;

export interface GpaMapperImportOptions {
  programmeId: string;
  /** The student's own slot choice per old semester id (overrides suggestions). */
  slotAssignments?: Record<string, SlotChoice>;
}

export class ImportService {
  private readonly plans: PlanService;

  constructor(private readonly repo: Repository) {
    this.plans = new PlanService(repo);
  }

  /** Reads the text of a gpa mapper export and returns what WOULD be saved. Nothing is written. */
  previewGpaMapperImport(text: string, opts: GpaMapperImportOptions): MigrationResult {
    return migrateGpaMapperText(text, {
      planId: 'main',
      programmeId: opts.programmeId,
      ...(opts.slotAssignments ? { slotAssignments: opts.slotAssignments } : {}),
    });
  }

  /**
   * Saves a previewed migration as the main plan (replacing any existing one) and merges its settings
   * (currently only the theme) into the saved settings.
   * `expectedPlanRevision` is the revision of the plan being replaced, or null when there is none.
   */
  async commitGpaMapperImport(result: MigrationResult, expectedPlanRevision: number | null): Promise<LoadedPlan> {
    const saved = await this.plans.save(result.plan, expectedPlanRevision);
    if (Object.keys(result.settingsOverrides).length > 0) {
      const current = await this.repo.read<SettingsOverrides>(SETTINGS);
      await this.repo.write(
        SETTINGS,
        { ...(current?.data ?? {}), ...result.settingsOverrides },
        { expectedRevision: current?.revision ?? null, schemaVersion: SETTINGS_SCHEMA_VERSION },
      );
    }
    return saved;
  }
}
