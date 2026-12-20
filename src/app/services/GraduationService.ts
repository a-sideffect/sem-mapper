import { fypGrade, honoursRules, projectCGPA, whatItTakes, type BandRequirement, type FypGrade, type HonoursRules, type Projection } from '../../domain/honours';
import type { Plan, Programme, Settings } from '../../domain/model';
import { orderTerms } from '../../domain/plan/termOrder';
import { createRuleContext, type RuleResult } from '../../domain/rules/Rule';
import { createDefaultRegistry } from '../../domain/rules/registrations';
import type { RuleRegistry } from '../../domain/rules/RuleRegistry';
import { loadCatalogueForPlan, type CatalogueSource } from '../ports/CatalogueSource';
import type { Clock } from '../ports/Clock';

export interface GraduationGroup {
  group: string;
  results: RuleResult[];
}

export interface HonoursReport {
  projection: Projection;
  /** The FYP grade as it stands now (completed parts only). */
  fypNow: FypGrade;
  /** The FYP grade with expected grades. */
  fypExpected: FypGrade;
  whatItTakes: { remainingAU: number; current: number | null; rows: BandRequirement[] };
  /** The bands and distinction rule the figures were worked out with (the programme's, with the student's edits). */
  rules: HonoursRules;
}

export interface GraduationReport {
  /** When the check was run. */
  ranAt: string;
  /** Every registered rule's findings, by group (groups in the order their rules are registered). */
  groups: GraduationGroup[];
  counts: { fail: number; warn: number; pass: number };
  /** True when nothing fails. Warnings are advice and do not stop graduation. */
  ready: boolean;
  /** How many rules were run. */
  rulesRun: number;
}

export interface GraduationDeps {
  programme: Programme;
  catalogue: CatalogueSource;
  clock: Clock;
  registry?: RuleRegistry;
}

/**
 * The Graduation Check: runs EVERY registered rule (planning and audit) over the plan and lists pass, warn and fail with a reason
 * and a fix hint. Also the honours figures: projected CGPA with best and worst case, and what it takes to reach or keep each class.
 */
export class GraduationService {
  private readonly registry: RuleRegistry;

  constructor(private readonly deps: GraduationDeps) {
    this.registry = deps.registry ?? createDefaultRegistry();
  }

  async run(plan: Plan, settings: Settings): Promise<GraduationReport> {
    const catalogue = await loadCatalogueForPlan(this.deps.catalogue, plan);
    const ctx = createRuleContext({ plan, programme: this.deps.programme, settings, catalogue });
    const results = this.registry.run(ctx); // no scope: every rule
    const groupOf = new Map(this.registry.all().map((r) => [r.id, r.group] as const));
    const order = [...new Set(this.registry.all().map((r) => r.group))];
    const groups: GraduationGroup[] = order
      .map((group) => ({ group, results: results.filter((r) => groupOf.get(r.ruleId) === group) }))
      .filter((g) => g.results.length > 0);
    const count = (s: RuleResult['severity']) => results.filter((r) => r.severity === s).length;
    const counts = { fail: count('fail'), warn: count('warn'), pass: count('pass') };
    return { ranAt: this.deps.clock.now(), groups, counts, ready: counts.fail === 0, rulesRun: this.registry.all().length };
  }

  /** Honours figures for the plan. Pure: nothing is saved. */
  honours(plan: Plan, settings: Settings): HonoursReport {
    const terms = orderTerms(plan.terms);
    const completedOnly = terms.map((t) => ({ ...t, modules: t.modules.filter((m) => m.status === 'completed') }));
    const rules = honoursRules(this.deps.programme, settings);
    return {
      projection: projectCGPA(terms, this.deps.programme, settings),
      fypNow: fypGrade(completedOnly, this.deps.programme, undefined, settings),
      fypExpected: fypGrade(terms, this.deps.programme, undefined, settings),
      whatItTakes: whatItTakes(terms, rules.bands),
      rules,
    };
  }
}
