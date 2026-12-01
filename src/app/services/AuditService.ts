import { buildDegreeAudit, leafBucketIds, type DegreeAudit } from '../../domain/audit';
import type { Plan, Programme, Settings } from '../../domain/model';
import { setBucketOverride, setSpecialisationOverride, setTargetSpecialisations } from '../../domain/plan/planEdit';
import { orderTerms } from '../../domain/plan/termOrder';
import type { ChoiceDetail } from '../../domain/requirements/templates/choice';
import { ruleParams } from '../../domain/requirements/resolve';
import type { OutcomeSeverity } from '../../domain/requirements/types';
import { createRuleContext, type RuleResult } from '../../domain/rules/Rule';
import { requirementOutcomes } from '../../domain/rules/requirement-checks.rule';
import { createDefaultRegistry } from '../../domain/rules/registrations';
import type { RuleRegistry } from '../../domain/rules/RuleRegistry';
import { loadCatalogueForPlan, type CatalogueSource } from '../ports/CatalogueSource';
import type { LoadedPlan, PlanService } from './PlanService';

/** A requirement that can be met in more than one way (CSC: 135 AU or 136 AU), with how each way stands. */
export interface ChoiceStatus extends ChoiceDetail {
  id: string;
  label: string;
  severity: OutcomeSeverity;
  message: string;
  fixHint?: string;
}

export interface AuditReport {
  audit: DegreeAudit;
  /** The programme's choices between paths, in the order the programme lists them. */
  choices: ChoiceStatus[];
  /** Findings of the degree-requirement rules (scope 'audit'), worst first. */
  results: RuleResult[];
}

export interface AuditDeps {
  plans: PlanService;
  programme: Programme;
  catalogue: CatalogueSource;
  registry?: RuleRegistry;
}

/** The degree audit: bucket progress, the MPE rule, specialisations. Overrides are saved on the plan like any other edit. */
export class AuditService {
  private readonly registry: RuleRegistry;

  constructor(private readonly deps: AuditDeps) {
    this.registry = deps.registry ?? createDefaultRegistry();
  }

  async audit(plan: Plan, settings: Settings): Promise<AuditReport> {
    const catalogueList = await loadCatalogueForPlan(this.deps.catalogue, plan);
    const catalogue = new Map(catalogueList.map((m) => [m.code.toUpperCase(), m] as const));
    const audit = buildDegreeAudit({ plan, terms: orderTerms(plan.terms), catalogue, programme: this.deps.programme, settings });
    const ctx = createRuleContext({ plan, programme: this.deps.programme, settings, catalogue: catalogueList });
    const labels = new Map(ruleParams(this.deps.programme, settings).requirements.map((r) => [r.id, r.label ?? r.id] as const));
    const choices = ctx
      .derived(requirementOutcomes)
      .filter((o) => o.template === 'alternativePaths' && o.detail !== undefined)
      .map((o): ChoiceStatus => ({ ...(o.detail as ChoiceDetail), id: o.instanceId, label: labels.get(o.instanceId) ?? o.instanceId, severity: o.severity, message: o.message, ...(o.fixHint ? { fixHint: o.fixHint } : {}) }));
    return { audit, choices, results: this.registry.run(ctx, 'audit') };
  }

  /** The buckets a module can be moved to (the programme's leaf buckets), with labels. */
  bucketChoices(): { id: string; label: string }[] {
    const out: { id: string; label: string }[] = [];
    const walk = (bs: Programme['buckets'], prefix: string) => {
      for (const b of bs) {
        if (b.children && b.children.length > 0) walk(b.children, `${b.label}: `);
        else out.push({ id: b.id, label: `${prefix}${b.label}` });
      }
    };
    walk(this.deps.programme.buckets, '');
    return out;
  }

  /** Counts a module in the chosen bucket instead of the automatic one; null clears the choice. */
  setBucket(current: LoadedPlan, moduleId: string, bucketId: string | null): Promise<LoadedPlan> {
    const next = setBucketOverride(current.plan, moduleId, bucketId, leafBucketIds(this.deps.programme.buckets));
    return this.deps.plans.save(next, current.revision);
  }

  /** Pins a module to one specialisation; null clears the pin. */
  setSpecialisation(current: LoadedPlan, moduleId: string, specId: string | null): Promise<LoadedPlan> {
    const next = setSpecialisationOverride(current.plan, moduleId, specId, this.deps.programme.specialisations.map((s) => s.id));
    return this.deps.plans.save(next, current.revision);
  }

  /** The specialisations the student aims for. The audit only suggests; this is the student's final call. An empty list clears it. */
  setTargetSpecialisations(current: LoadedPlan, ids: readonly string[]): Promise<LoadedPlan> {
    const next = setTargetSpecialisations(current.plan, ids, this.deps.programme.specialisations.map((s) => s.id));
    return this.deps.plans.save(next, current.revision);
  }
}
