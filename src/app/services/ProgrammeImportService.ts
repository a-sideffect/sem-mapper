import { assembleProgramme, importDrafts, type Assembled, type CompiledProfile, type ImportDraft, type ReviewDecisions } from '../../domain/import';
import type { ExtractWarning } from '../../domain/import/grid';
import type { ProgrammeRecord } from '../../domain/model';
import { activeContent, addVersion, applyChanges, buildSetupBundle, diffVersions, newRecord, newerOf, parseSetupBundle, relateToStored, restoreVersion, RESTRICTED_WARNING, type ChangeItem, type CohortRelation, type VersionContent } from '../../domain/programme';
import { createDefaultTemplateRegistry } from '../../domain/requirements';
import type { ExtractService } from '../import/extract/ExtractService';
import type { ExtractInput } from '../import/extract/Extractor';
import type { Clock } from '../ports/Clock';
import { RepositoryError } from '../ports/Repository';
import type { ProgrammeService } from './ProgrammeService';

export interface ExtractedFiles {
  drafts: ImportDraft[];
  warnings: { file: string; warning: ExtractWarning }[];
}

export interface ImportAnalysis {
  assembled: Assembled;
  relation: CohortRelation;
  /** For a same-cohort file: the changes against the stored active version, one item each. Null for a new programme. */
  changes: ChangeItem[] | null;
  /** Which is newer by "Last updated"; "ask" when the file or the stored version has no date. Null for a new programme. */
  newer: 'incoming' | 'stored' | 'ask' | null;
  /** The files' own sources, for the new version. */
  restricted: boolean;
}

export interface AnalyseOptions {
  decisions?: ReviewDecisions;
  accepted?: ReadonlySet<string> | null;
  /** Codes of the modules in the student's plan, for the "affects your plan" mark. */
  planCodes?: ReadonlySet<string>;
}

export interface ImportServiceDeps {
  extract: ExtractService;
  profile: CompiledProfile;
  programmes: ProgrammeService;
  clock: Clock;
}

/** What a set of drafts covers: a schedule, MPE or specialisation lists, or both. */
const scopeOf = (drafts: readonly ImportDraft[]) => ({ schedule: drafts.some((d) => d.semesters.length > 0), lists: drafts.some((d) => d.lists.length > 0) });

const content = (a: Assembled): VersionContent | null => (a.programme ? { programme: a.programme, modules: a.modules } : null);

/**
 * Stage 6 of the import: from files to a saved programme version. Reading a file and analysing it save NOTHING. A new programme
 * or a new version is written only by the explicit calls below, after the student has reviewed the draft; a same-cohort file
 * never overwrites: it becomes a new version containing only the accepted changes.
 */
export class ProgrammeImportService {
  constructor(private readonly deps: ImportServiceDeps) {}

  /** Reads files into drafts (Extract, Classify, Map, Normalise, Validate). Nothing is saved. */
  async read(files: ExtractInput[]): Promise<ExtractedFiles> {
    const drafts: ImportDraft[] = [];
    const warnings: ExtractedFiles['warnings'] = [];
    for (const f of files) {
      const r = await this.deps.extract.extract(f);
      for (const w of r.warnings) warnings.push({ file: f.fileName, warning: w });
      drafts.push(...importDrafts(r, this.deps.profile));
    }
    return { drafts, warnings };
  }

  /** Builds the programme the drafts describe, and says how it relates to what is stored. Nothing is saved. */
  async analyse(drafts: readonly ImportDraft[], opts: AnalyseOptions = {}): Promise<ImportAnalysis> {
    const assembled = assembleProgramme({ drafts, profile: this.deps.profile, ...(opts.decisions ? { decisions: opts.decisions } : {}), ...(opts.accepted !== undefined ? { accepted: opts.accepted } : {}) });
    const restricted = drafts.some((d) => d.meta.restricted);
    if (!assembled.programme) return { assembled, relation: { kind: 'new' }, changes: null, newer: null, restricted };
    const stored = await this.loadAll();
    const relation = relateToStored(assembled.programme, stored);
    if (relation.kind !== 'same-cohort') return { assembled, relation, changes: null, newer: null, restricted };
    const base = activeContent(relation.record);
    const next = content(assembled);
    const baseSource = relation.record.versions.find((v) => v.id === relation.record.activeVersionId)?.source;
    const incomingDate = drafts.find((d) => d.semesters.length > 0)?.meta.lastUpdated ?? null;
    return {
      assembled,
      relation,
      changes: base && next ? diffVersions(base, next, opts.planCodes ?? new Set(), scopeOf(drafts)) : [],
      newer: newerOf(baseSource?.lastUpdated ?? null, incomingDate),
      restricted,
    };
  }

  /** Compares the drafts with a stored programme of another cohort, without saving anything ("compare only"). */
  async compareOnly(record: ProgrammeRecord, drafts: readonly ImportDraft[], opts: AnalyseOptions = {}): Promise<ChangeItem[]> {
    const a = assembleProgramme({ drafts, profile: this.deps.profile, ...(opts.decisions ? { decisions: opts.decisions } : {}) });
    const base = activeContent(record);
    const next = content(a);
    return base && next ? diffVersions(base, next, opts.planCodes ?? new Set(), scopeOf(drafts)) : [];
  }

  /** Saves a new programme. Refused when one with the same code and cohort is already stored (use the changes instead). */
  async createProgramme(analysis: ImportAnalysis, drafts: readonly ImportDraft[]): Promise<ProgrammeRecord> {
    const p = analysis.assembled.programme;
    if (!p) throw new RepositoryError('bad-request', analysis.assembled.problems.join(' ') || 'There is no programme to save.');
    if (analysis.relation.kind === 'same-cohort') throw new RepositoryError('bad-request', `${p.name} ${p.cohort} is already stored. Import it as changes to add a new version; it is never overwritten.`);
    this.checkRequirements(p.requirements);
    const record = newRecord(p, analysis.assembled.modules, this.sourceOf(drafts, p.source.lastUpdated), this.deps.clock.now());
    await this.deps.programmes.save(record, null);
    return record;
  }

  /** Saves a new version of a stored programme holding only the accepted changes. The earlier versions are untouched. */
  async saveChanges(analysis: ImportAnalysis, drafts: readonly ImportDraft[], accepted: ReadonlySet<string>): Promise<ProgrammeRecord> {
    if (analysis.relation.kind !== 'same-cohort' || !analysis.changes || !analysis.assembled.programme) throw new RepositoryError('bad-request', 'This file is not a new version of a stored programme.');
    const record = analysis.relation.record;
    const base = activeContent(record);
    const next = content(analysis.assembled);
    if (!base || !next) throw new RepositoryError('bad-request', 'The stored programme or the new file has no content.');
    const known = new Set(analysis.changes.map((c) => c.id));
    for (const id of accepted) if (!known.has(id)) throw new RepositoryError('bad-request', `"${id}" is not one of the changes.`);
    const merged = applyChanges(base, next, analysis.changes, accepted);
    this.checkRequirements(merged.programme.requirements);
    const loaded = await this.deps.programmes.load(record.id);
    if (!loaded) throw new RepositoryError('not-found', `The programme ${record.id} is no longer stored.`);
    const updated = addVersion(loaded.record, merged.programme, merged.modules, this.sourceOf(drafts, analysis.assembled.programme.source.lastUpdated), this.deps.clock.now());
    await this.deps.programmes.save(updated, loaded.revision);
    return updated;
  }

  /** Makes an earlier version the active one. */
  async restore(recordId: string, versionId: string): Promise<ProgrammeRecord> {
    const loaded = await this.deps.programmes.load(recordId);
    if (!loaded) throw new RepositoryError('not-found', `The programme ${recordId} is not stored.`);
    const updated = restoreVersion(loaded.record, versionId);
    await this.deps.programmes.save(updated, loaded.revision);
    return updated;
  }

  // ---- setup sharing ---------------------------------------------------------------------------------------------------

  /** The setup file text for a programme: modules, slots and confirmed requirements. Never a plan or a grade. */
  async exportSetup(recordId: string): Promise<{ filename: string; text: string; restricted: boolean; warning: string | null }> {
    const loaded = await this.deps.programmes.load(recordId);
    if (!loaded) throw new RepositoryError('not-found', `The programme ${recordId} is not stored.`);
    const bundle = buildSetupBundle(loaded.record, this.deps.clock.now());
    return { filename: `sem-mapper-${recordId}.json`, text: JSON.stringify(bundle, null, 2), restricted: bundle.restricted, warning: bundle.restricted ? RESTRICTED_WARNING : null };
  }

  /** Reads a setup file. Nothing is saved; use `saveImportedSetup` after the student confirms. */
  async readSetup(text: string): Promise<{ ok: true; record: ProgrammeRecord; relation: CohortRelation } | { ok: false; problems: string[] }> {
    const parsed = parseSetupBundle(text);
    if (!parsed.ok) return parsed;
    const reg = createDefaultTemplateRegistry();
    const bad = parsed.bundle.record.versions.flatMap((v) => v.programme.requirements.flatMap((r) => reg.validate(r).map((p) => `${r.id}: ${p}`)));
    if (bad.length > 0) return { ok: false, problems: bad };
    return { ok: true, record: parsed.bundle.record, relation: relateToStored(parsed.bundle.record, await this.loadAll()) };
  }

  /** Saves an imported setup as a new programme. A programme with the same code and cohort is never overwritten. */
  async saveImportedSetup(record: ProgrammeRecord): Promise<ProgrammeRecord> {
    const stored = await this.loadAll();
    if (stored.some((r) => r.id === record.id)) throw new RepositoryError('bad-request', `${record.name} ${record.cohort} is already stored, so the file was not imported.`);
    await this.deps.programmes.save(record, null);
    return record;
  }

  // ---- helpers -----------------------------------------------------------------------------------------------------------

  private async loadAll(): Promise<ProgrammeRecord[]> {
    const ids = await this.deps.programmes.list();
    const out: ProgrammeRecord[] = [];
    for (const id of ids) {
      const l = await this.deps.programmes.load(id);
      if (l) out.push(l.record);
    }
    return out;
  }

  private sourceOf(drafts: readonly ImportDraft[], lastUpdated: string) {
    return { fileNames: [...new Set(drafts.map((d) => d.file))], importedAt: this.deps.clock.now(), lastUpdated: lastUpdated === '' ? null : lastUpdated, restricted: drafts.some((d) => d.meta.restricted) };
  }

  private checkRequirements(reqs: readonly { id: string; template: string; params: unknown }[]): void {
    const reg = createDefaultTemplateRegistry();
    const bad = reqs.flatMap((r) => reg.validate({ id: r.id, template: r.template, params: r.params }).map((p) => `${r.id}: ${p}`));
    if (bad.length > 0) throw new RepositoryError('bad-request', `A requirement is not valid: ${bad.join('; ')}.`);
  }
}
