import type { Rule, RuleContext, RuleResult, RuleScope, Severity } from './Rule';

const ORDER: Record<Severity, number> = { fail: 0, warn: 1, pass: 2 };

/** Holds the rules and runs them all. Adding a rule is a new file plus one line in registrations.ts. */
export class RuleRegistry {
  private readonly rules: Rule[] = [];

  register(rule: Rule): this {
    if (this.rules.some((r) => r.id === rule.id)) throw new Error(`A rule with id "${rule.id}" is already registered.`);
    this.rules.push(rule);
    return this;
  }

  all(): readonly Rule[] {
    return this.rules;
  }

  /** Runs the rules (all of them, or only those in `scope`). Results are ordered fail, warn, pass; within a severity, in registration order. */
  run(ctx: RuleContext, scope?: RuleScope): RuleResult[] {
    const results = this.rules.filter((r) => scope === undefined || (r.scope ?? 'planning') === scope).flatMap((r) => r.evaluate(ctx));
    return results
      .map((r, i) => ({ r, i }))
      .sort((a, b) => ORDER[a.r.severity] - ORDER[b.r.severity] || a.i - b.i)
      .map((x) => x.r);
  }
}
