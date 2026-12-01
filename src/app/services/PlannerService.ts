import type { Grade, ModuleDef, Plan, Programme, RegularSlot, Settings, TermMode } from '../../domain/model';
import { addExchangeMapping, removeExchangeMapping, setTermMode, updateExchangeMapping, type ExchangeInput } from '../../domain/exchange/edit';
import { multiPartAUMismatches, type PartAUMismatch } from '../../domain/audit';
import { emptyPlan } from '../../domain/plan/edit';
import { termLoad, type TermLoad } from '../../domain/plan/load';
import { inputFromModule, manualDefFrom, type ManualDefInput, type ModuleInput } from '../../domain/plan/moduleInput';
import { orderTerms } from '../../domain/plan/termOrder';
import {
  PlanEditError,
  addModule,
  addRegularTerm,
  addSpecialTerm,
  moveModule,
  removeManualModule,
  removeModule,
  removeTerm,
  renameTerm,
  setExpectedGrade,
  setOverload,
  updateModule,
  upsertManualModule,
} from '../../domain/plan/planEdit';
import { fillFromTemplate, type TemplateFill } from '../../domain/plan/template';
import type { Readiness } from '../../domain/prereq';
import { createRuleContext, type RuleResult } from '../../domain/rules/Rule';
import { prereqReadiness } from '../../domain/rules/prereq-readiness.rule';
import { createDefaultRegistry } from '../../domain/rules/registrations';
import type { RuleRegistry } from '../../domain/rules/RuleRegistry';
import { loadCatalogueForPlan, type CatalogueSource } from '../ports/CatalogueSource';
import type { IdGenerator } from '../ports/IdGenerator';
import type { LoadedPlan, PlanService } from './PlanService';
import type { SettingsService } from './SettingsService';

export interface PlanReport {
  /** Every registered rule's findings, worst first. */
  results: RuleResult[];
  /** AU load per term, by term id. */
  loads: Record<string, TermLoad>;
  /** Prerequisite check of each planned module the catalogue knows, by plan module id. */
  readiness: Record<string, Readiness>;
}

export interface PlannerDeps {
  plans: PlanService;
  settings: SettingsService;
  programme: Programme;
  /** The active programme's own modules, so a module typed in by hand cannot duplicate one of them. */
  programmeModules: CatalogueSource;
  /** Built-in plus the plan's manual entries. */
  catalogue: CatalogueSource;
  ids: IdGenerator;
  registry?: RuleRegistry;
}

/** Normalises text for searching: lower-case, single spaces. */
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Modules whose code or title contains every word of the query, code matches first. Pure. */
export function searchModules(modules: readonly ModuleDef[], query: string, limit = 30): ModuleDef[] {
  const words = norm(query).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const scored: { m: ModuleDef; score: number }[] = [];
  for (const m of modules) {
    const code = m.code.toLowerCase();
    const hay = `${code} ${m.title.toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) continue;
    scored.push({ m, score: words.every((w) => code.startsWith(w)) ? 0 : words.some((w) => code.includes(w)) ? 1 : 2 });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.m.code.localeCompare(b.m.code))
    .slice(0, limit)
    .map((x) => x.m);
}

/**
 * Everything the semester planner does: build the plan, add / edit / move modules and terms, and check the plan against
 * the rules. Each edit loads nothing itself: the caller passes the plan it is looking at and its revision, so a stale tab
 * cannot overwrite newer data (the save fails with a revision conflict instead).
 */
export class PlannerService {
  private readonly registry: RuleRegistry;

  constructor(private readonly deps: PlannerDeps) {
    this.registry = deps.registry ?? createDefaultRegistry();
  }

  // ---- reading --------------------------------------------------------------------------------------------

  /** Runs every registered rule over the plan. Never blocks anything; the results are advice. */
  async report(plan: Plan, settings: Settings): Promise<PlanReport> {
    const catalogue = await loadCatalogueForPlan(this.deps.catalogue, plan);
    const ctx = createRuleContext({ plan, programme: this.deps.programme, settings, catalogue });
    const loads: Record<string, TermLoad> = {};
    for (const t of plan.terms) loads[t.id] = termLoad(t, settings);
    const readiness: Record<string, Readiness> = {};
    for (const [id, r] of ctx.derived(prereqReadiness)) readiness[id] = r.evaluation.status;
    return { results: this.registry.run(ctx, 'planning'), loads, readiness };
  }

  /** Parts of the multi-part module (CSL) in the plan whose AU do not match the programme setting. */
  async multiPartMismatches(plan: Plan, settings: Settings): Promise<PartAUMismatch[]> {
    const catalogue = new Map((await loadCatalogueForPlan(this.deps.catalogue, plan)).map((m) => [m.code.toUpperCase(), m] as const));
    return multiPartAUMismatches({ plan, terms: orderTerms(plan.terms), catalogue, programme: this.deps.programme, settings });
  }

  /** Sets the AU of those parts to what the setting says. Completed parts are never changed. */
  async alignMultiPartAU(current: LoadedPlan): Promise<LoadedPlan> {
    const { effective } = await this.deps.settings.load();
    const wrong = await this.multiPartMismatches(current.plan, effective);
    return this.commit(current, (p) => {
      let plan = p;
      for (const w of wrong) {
        const mod = plan.terms.flatMap((t) => t.modules).find((m) => m.id === w.moduleId);
        if (mod) plan = updateModule(plan, w.moduleId, { ...inputFromModule(mod), au: w.want });
      }
      return plan;
    });
  }

  // ---- saving ---------------------------------------------------------------------------------------------

  private async commit(current: LoadedPlan | null, change: (plan: Plan) => Plan | Promise<Plan>): Promise<LoadedPlan> {
    const base = current?.plan ?? emptyPlan('main', this.deps.programme.id);
    const next = await change(base);
    return this.deps.plans.save(next, current ? current.revision : null);
  }

  private next = (prefix: string) => this.deps.ids.next(prefix);

  // ---- plan and terms -------------------------------------------------------------------------------------

  /** Creates the plan (empty) if there is none yet. */
  startBlank(current: LoadedPlan | null): Promise<LoadedPlan> {
    return this.commit(current, (p) => p);
  }

  /** Adds the recommended schedule as planned modules to empty semesters; see fillFromTemplate. */
  async applyTemplate(current: LoadedPlan | null): Promise<{ saved: LoadedPlan; fill: TemplateFill }> {
    const { effective } = await this.deps.settings.load();
    const catalogue = new Map((await loadCatalogueForPlan(this.deps.catalogue, current?.plan ?? null)).map((m) => [m.code.toUpperCase(), m] as const));
    let fill: TemplateFill | null = null;
    const saved = await this.commit(current, (p) => {
      fill = fillFromTemplate(p, this.deps.programme, catalogue, effective.typeOverrides, this.next, effective);
      return fill.plan;
    });
    return { saved, fill: fill as unknown as TemplateFill };
  }

  addTerm(current: LoadedPlan | null, slot: RegularSlot): Promise<LoadedPlan> {
    return this.commit(current, (p) => addRegularTerm(p, slot, this.next));
  }

  addSpecialTerm(current: LoadedPlan, afterTermId: string, label = ''): Promise<LoadedPlan> {
    return this.commit(current, (p) => addSpecialTerm(p, afterTermId, label, this.next));
  }

  removeTerm(current: LoadedPlan, termId: string): Promise<LoadedPlan> {
    return this.commit(current, (p) => removeTerm(p, termId));
  }

  renameTerm(current: LoadedPlan, termId: string, label: string): Promise<LoadedPlan> {
    return this.commit(current, (p) => renameTerm(p, termId, label));
  }

  setOverload(current: LoadedPlan, termId: string, approved: boolean, cap: number | null): Promise<LoadedPlan> {
    return this.commit(current, (p) => setOverload(p, termId, approved, cap));
  }

  // ---- modules --------------------------------------------------------------------------------------------

  /**
   * Adds a module to a term. With `manual`, it is also saved as a hand-typed catalogue entry (offering and prerequisite
   * text), unless the code already belongs to the built-in catalogue.
   */
  addModule(current: LoadedPlan, termId: string, input: ModuleInput, manual?: ManualDefInput): Promise<LoadedPlan> {
    return this.commit(current, async (p) => {
      let plan = addModule(p, termId, input, this.next);
      if (manual) plan = await this.withManual(plan, input, manual);
      return plan;
    });
  }

  updateModule(current: LoadedPlan, moduleId: string, input: ModuleInput, manual?: ManualDefInput): Promise<LoadedPlan> {
    return this.commit(current, async (p) => {
      let plan = updateModule(p, moduleId, input);
      if (manual) plan = await this.withManual(plan, input, manual);
      return plan;
    });
  }

  removeModule(current: LoadedPlan, moduleId: string): Promise<LoadedPlan> {
    return this.commit(current, (p) => removeModule(p, moduleId));
  }

  moveModule(current: LoadedPlan, moduleId: string, toTermId: string): Promise<LoadedPlan> {
    return this.commit(current, (p) => moveModule(p, moduleId, toTermId));
  }

  setExpectedGrade(current: LoadedPlan, moduleId: string, grade: Grade | ''): Promise<LoadedPlan> {
    return this.commit(current, (p) => setExpectedGrade(p, moduleId, grade));
  }

  /** Marks a semester as normal, internship or exchange. */
  setTermMode(current: LoadedPlan, termId: string, mode: TermMode): Promise<LoadedPlan> {
    return this.commit(current, (p) => setTermMode(p, termId, mode));
  }

  // ---- exchange host modules ------------------------------------------------------------------------------

  addExchange(current: LoadedPlan, input: ExchangeInput): Promise<LoadedPlan> {
    return this.commit(current, (p) => addExchangeMapping(p, input, this.next));
  }

  updateExchange(current: LoadedPlan, id: string, input: ExchangeInput): Promise<LoadedPlan> {
    return this.commit(current, (p) => updateExchangeMapping(p, id, input));
  }

  removeExchange(current: LoadedPlan, id: string): Promise<LoadedPlan> {
    return this.commit(current, (p) => removeExchangeMapping(p, id));
  }

  removeManualModule(current: LoadedPlan, code: string): Promise<LoadedPlan> {
    return this.commit(current, (p) => removeManualModule(p, code));
  }

  private async withManual(plan: Plan, input: ModuleInput, manual: ManualDefInput): Promise<Plan> {
    const code = input.code.trim().toUpperCase();
    const known = (await this.deps.programmeModules.load()).find((m) => m.code.toUpperCase() === code);
    if (known) throw new PlanEditError(`${code} is already in the catalogue (${known.title}). Pick it from the catalogue instead of typing it in.`);
    return upsertManualModule(plan, manualDefFrom(input, manual));
  }
}
