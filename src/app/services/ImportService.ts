import type { Programme, SettingsOverrides } from '../../domain/model';
import { emptyPlan } from '../../domain/plan/edit';
import { SETTINGS_SCHEMA_VERSION } from '../../domain/model';
import { buildBundle, detectFormat, parseBundle, serializeBundle, type Bundle, type JsonFormat } from '../import/bundle';
import { migrateGpaMapperText, type MigrationResult } from '../import/gpaMapperMigration';
import type { SlotChoice } from '../import/slotSuggestion';
import {
  applyTranscript,
  checkRows,
  defaultTargets,
  type RowCheck,
  type TranscriptApplyResult,
  type TranscriptEntry,
  type TranscriptTarget,
} from '../import/transcriptCommit';
import { parseTranscriptText, type TranscriptGroup } from '../import/transcriptParser';
import { withDefaultTypes } from '../import/rowTypes';
import type { CatalogueSource } from '../ports/CatalogueSource';
import type { Clock } from '../ports/Clock';
import type { IdGenerator } from '../ports/IdGenerator';
import type { PdfTextExtractor } from '../ports/PdfTextExtractor';
import { RepositoryError, type Repository } from '../ports/Repository';
import { PlanService, type LoadedPlan } from './PlanService';
import { SettingsService } from './SettingsService';

export interface GpaMapperImportOptions {
  /** The student's own slot choice per old semester id (overrides suggestions). */
  slotAssignments?: Record<string, SlotChoice>;
}

export interface ImportServiceDeps {
  repo: Repository;
  programme: Programme;
  /** Used to default the type of imported modules. Without it the parser's own rule is used. */
  catalogue?: CatalogueSource;
  clock: Clock;
  ids: IdGenerator;
  /** Absent where PDF reading is not available; transcript text can still be pasted. */
  pdf?: PdfTextExtractor;
}

export class ImportService {
  private readonly plans: PlanService;
  private readonly settings: SettingsService;

  constructor(private readonly deps: ImportServiceDeps) {
    this.plans = new PlanService(deps.repo);
    this.settings = new SettingsService(deps.repo, deps.programme);
  }

  // ---- gpa mapper export file ---------------------------------------------------------------------------

  /** Reads the text of a gpa mapper export and returns what WOULD be saved. Nothing is written. */
  previewGpaMapperImport(text: string, opts: GpaMapperImportOptions = {}): MigrationResult {
    return migrateGpaMapperText(text, {
      planId: 'main',
      programmeId: this.deps.programme.id,
      ...(opts.slotAssignments ? { slotAssignments: opts.slotAssignments } : {}),
    });
  }

  /**
   * Saves a previewed migration as the main plan (replacing any existing one) and merges its settings
   * (currently only the theme) into the saved settings.
   * `expectedPlanRevision` is the revision of the plan being replaced, or null when there is none.
   */
  async commitGpaMapperImport(result: MigrationResult, expectedPlanRevision: number | null, expectedSettingsRevision?: number | null): Promise<LoadedPlan> {
    const saved = await this.plans.save(result.plan, expectedPlanRevision);
    if (Object.keys(result.settingsOverrides).length > 0) {
      try {
        await this.settings.update(result.settingsOverrides, expectedSettingsRevision);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`Your plan was imported, but your settings could not be updated: ${msg}`);
      }
    }
    return saved;
  }

  // ---- transcript (pasted text or PDF) --------------------------------------------------------------------

  get canReadPdf(): boolean {
    return this.deps.pdf !== undefined;
  }

  async extractPdfText(pdf: ArrayBuffer): Promise<string> {
    if (!this.deps.pdf) throw new RepositoryError('bad-request', 'Reading PDFs is not available here. Paste the transcript text instead.');
    return this.deps.pdf.extract(pdf);
  }

  /** Parses transcript text; each row's type comes from the catalogue when it knows the code (else CC/ML/HW = ICC, else Core). */
  async parseTranscript(text: string): Promise<TranscriptGroup[]> {
    const groups = parseTranscriptText(text);
    if (!this.deps.catalogue) return groups;
    const settings = await this.settings.load();
    return withDefaultTypes(groups, await this.deps.catalogue.load(), settings.effective.typeOverrides);
  }

  defaultTranscriptTargets(current: LoadedPlan | null, groups: readonly TranscriptGroup[]): TranscriptTarget[] {
    return defaultTargets(current?.plan ?? null, groups);
  }

  /** For each row of each entry: new, replacing a module already in that semester, or repeated within the upload. Nothing is written. */
  checkTranscript(current: LoadedPlan | null, entries: readonly TranscriptEntry[]): RowCheck[][] {
    return checkRows(current?.plan ?? null, entries);
  }

  /** What would change if these entries were imported. Nothing is written. */
  previewTranscript(current: LoadedPlan | null, entries: readonly TranscriptEntry[]): TranscriptApplyResult {
    const base = current?.plan ?? emptyPlan('main', this.deps.programme.id);
    return applyTranscript(base, entries, this.deps.ids);
  }

  /** Adds the included rows to the plan and saves. Rows that cannot be imported are returned in `skipped`. */
  async commitTranscript(
    current: LoadedPlan | null,
    entries: readonly TranscriptEntry[],
  ): Promise<{ saved: LoadedPlan; result: TranscriptApplyResult }> {
    const result = this.previewTranscript(current, entries);
    const saved = await this.plans.save(result.plan, current ? current.revision : null);
    return { saved, result };
  }

  // ---- JSON export / import of the whole plan ---------------------------------------------------------------

  /** The file the Export button downloads. */
  async buildExport(): Promise<{ filename: string; text: string }> {
    const plan = await this.plans.load();
    if (!plan) throw new RepositoryError('not-found', 'There is no saved plan to export yet.');
    const settings = await this.settings.load();
    const stamp = this.deps.clock.now();
    const text = serializeBundle(buildBundle(plan.plan, settings.overrides, stamp));
    return { filename: `sem-mapper-${stamp.slice(0, 10)}.json`, text };
  }

  detectFormat(text: string): JsonFormat {
    return detectFormat(text);
  }

  parseBundle(text: string): Bundle {
    return parseBundle(text);
  }

  /** Replaces the saved plan and settings with the contents of an export file. */
  async commitBundle(bundle: Bundle, expectedPlanRevision: number | null, expectedSettingsRevision?: number | null): Promise<LoadedPlan> {
    const saved = await this.plans.save(bundle.plan, expectedPlanRevision);
    try {
      await this.settings.replace(bundle.settings satisfies SettingsOverrides, expectedSettingsRevision);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`Your plan was restored, but your settings could not be updated: ${msg}`);
    }
    return saved;
  }
}

export { SETTINGS_SCHEMA_VERSION };
