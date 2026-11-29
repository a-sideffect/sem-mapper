import type { ModuleDef, Plan, Programme, Settings } from '../model';

export type Severity = 'pass' | 'warn' | 'fail';

export interface RuleResult {
  ruleId: string;
  severity: Severity;
  /** The reason, in words. */
  message: string;
  /** What to change to fix it. */
  fixHint?: string;
  /** PlanModule ids this result is about. */
  moduleIds: string[];
  termIds: string[];
}

/** A shared computation several rules need, memoised per context. */
export interface Analyser<T> {
  readonly key: string;
  compute(ctx: RuleContext): T;
}

/** Everything a rule may read. Rules read nothing else and do no I/O. */
export interface RuleContext {
  plan: Plan;
  programme: Programme;
  /** Resolved catalogue (built-in plus manual entries), by upper-case code. */
  catalogue: ReadonlyMap<string, ModuleDef>;
  /** Programme defaults overlaid with the student's settings. */
  settings: Settings;
  derived<T>(analyser: Analyser<T>): T;
}

/**
 * Where a rule's findings are shown. 'planning' rules (load, offering, prerequisites) speak up while the student edits the plan.
 * 'audit' rules (degree requirements) speak only when the student looks at the audit or runs the graduation check, so a
 * half-built plan is not buried in shortfalls.
 */
export type RuleScope = 'planning' | 'audit';

export interface Rule {
  /** Stable kebab-case id, e.g. 'term-au-load'. */
  readonly id: string;
  readonly description: string;
  /** For grouping on screen: 'AU load', 'Offering', 'MPE', ... */
  readonly group: string;
  /** Defaults to 'planning'. */
  readonly scope?: RuleScope;
  /** Pure: reads the context, returns results. */
  evaluate(ctx: RuleContext): RuleResult[];
}

export interface RuleContextInput {
  plan: Plan;
  programme: Programme;
  settings: Settings;
  catalogue: readonly ModuleDef[];
}

export function createRuleContext(input: RuleContextInput): RuleContext {
  const catalogue = new Map(input.catalogue.map((m) => [m.code.toUpperCase(), m] as const));
  const cache = new Map<string, unknown>();
  const ctx: RuleContext = {
    plan: input.plan,
    programme: input.programme,
    settings: input.settings,
    catalogue,
    derived<T>(analyser: Analyser<T>): T {
      if (!cache.has(analyser.key)) cache.set(analyser.key, analyser.compute(ctx));
      return cache.get(analyser.key) as T;
    },
  };
  return ctx;
}

export function makeResult(
  ruleId: string,
  severity: Severity,
  message: string,
  extra: Partial<Omit<RuleResult, 'ruleId' | 'severity' | 'message'>> = {},
): RuleResult {
  return { ruleId, severity, message, moduleIds: [], termIds: [], ...extra };
}
