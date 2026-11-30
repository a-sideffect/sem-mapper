import type { EvaluateEnv, RequirementContext, RequirementInstance, RequirementOutcome, RequirementTemplate } from './types';
import { outcome } from './types';

export class TemplateRegistry {
  private readonly templates = new Map<string, RequirementTemplate>();

  register<P>(template: RequirementTemplate<P>): void {
    if (this.templates.has(template.id)) throw new Error(`Requirement template already registered: ${template.id}`);
    this.templates.set(template.id, template as RequirementTemplate);
  }

  get(id: string): RequirementTemplate | undefined {
    return this.templates.get(id);
  }

  all(): readonly RequirementTemplate[] {
    return [...this.templates.values()];
  }

  /** Problems with one instance (unknown template, bad parameters), empty when it is usable. */
  validate(instance: RequirementInstance): string[] {
    const t = this.templates.get(instance.template);
    if (!t) return [`Unknown requirement template: ${instance.template}`];
    return t.validate(instance.params);
  }

  /**
   * Evaluates the instances in order, so a later one (spill) can read an earlier one's outcome.
   * An instance with an unknown template or bad parameters becomes a warning, never an exception.
   */
  evaluateAll(ctx: RequirementContext, instances: readonly RequirementInstance[]): RequirementOutcome[] {
    const done = new Map<string, RequirementOutcome>();
    const results: RequirementOutcome[] = [];
    for (const instance of instances) {
      const r = this.evaluateOne(ctx, instance, done);
      done.set(instance.id, r);
      results.push(r);
    }
    return results;
  }

  private evaluateOne(ctx: RequirementContext, instance: RequirementInstance, done: ReadonlyMap<string, RequirementOutcome>): RequirementOutcome {
    const env: EvaluateEnv = {
      instance,
      outcomes: done,
      evaluateNested: (nested) => this.evaluateOne(ctx, nested, done),
    };
    const t = this.templates.get(instance.template);
    if (!t) return outcome(env, 'warn', `Requirement "${instance.label ?? instance.id}" uses an unknown template (${instance.template}) and was not checked.`);
    const problems = t.validate(instance.params);
    if (problems.length > 0) return outcome(env, 'warn', `Requirement "${instance.label ?? instance.id}" has invalid settings and was not checked: ${problems.join('; ')}`);
    return t.evaluate(ctx, instance.params, env);
  }
}
