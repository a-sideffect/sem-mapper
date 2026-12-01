import { suggestModules, type SuggestResult, type Suggestion } from '../../domain/suggest';
import type { Plan, Programme, Settings } from '../../domain/model';
import { addExchangeMapping } from '../../domain/exchange/edit';
import { addModule, updateModule } from '../../domain/plan/planEdit';
import { orderTerms } from '../../domain/plan/termOrder';
import { loadCatalogueForPlan, type CatalogueSource } from '../ports/CatalogueSource';
import type { IdGenerator } from '../ports/IdGenerator';
import type { AuditService } from './AuditService';
import type { LoadedPlan, PlanService } from './PlanService';

export interface SuggestDeps {
  plans: PlanService;
  programme: Programme;
  catalogue: CatalogueSource;
  ids: IdGenerator;
  audit: AuditService;
}

export interface ApplyResult {
  saved: LoadedPlan;
  applied: number;
  /** Suggestions that no longer applied (the module was added meanwhile, or its place changed). */
  skipped: string[];
}

/** Proposes modules for the plan's gaps. Finding suggestions changes nothing; applying is a separate step the student takes. */
export class SuggestService {
  constructor(private readonly deps: SuggestDeps) {}

  /** Works out suggestions for `plan`. Pure with respect to storage: nothing is saved. */
  async find(plan: Plan, settings: Settings): Promise<SuggestResult> {
    const { audit } = await this.deps.audit.audit(plan, settings);
    const catalogue = new Map((await loadCatalogueForPlan(this.deps.catalogue, plan)).map((m) => [m.code.toUpperCase(), m] as const));
    return suggestModules({ plan, terms: orderTerms(plan.terms), catalogue, programme: this.deps.programme, settings, audit });
  }

  /** Adds the chosen suggestions to the plan in one save. Anything that no longer fits is skipped and reported. */
  async apply(current: LoadedPlan, picked: readonly Suggestion[]): Promise<ApplyResult> {
    let plan = current.plan;
    let applied = 0;
    const skipped: string[] = [];
    const next = (p: string) => this.deps.ids.next(p);
    for (const s of picked) {
      const code = s.code.toUpperCase();
      if (plan.terms.some((t) => t.modules.some((m) => m.code.trim().toUpperCase() === code)) || plan.exchangeMappings.some((x) => x.target.kind === 'equivalent' && x.target.code.toUpperCase() === code)) {
        skipped.push(`${s.code}: it is already in your plan.`);
        continue;
      }
      const input = { code: s.code, title: s.title, au: s.au, type: s.type, gradingType: 'letter' as const, status: 'planned' as const };
      try {
        if (s.exchange) {
          plan = addExchangeMapping(plan, { termId: s.termId, hostCode: 'TBD', hostTitle: `Host module equivalent to ${s.code} (to be confirmed)`, hostAU: s.au, target: { kind: 'equivalent', code: s.code }, status: 'pending' }, next);
        } else {
          plan = s.fillsModuleId ? updateModule(plan, s.fillsModuleId, input) : addModule(plan, s.termId, input, next);
        }
        applied++;
      } catch (e) {
        skipped.push(`${s.code}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const saved = applied > 0 ? await this.deps.plans.save(plan, current.revision) : current;
    return { saved, applied, skipped };
  }
}
