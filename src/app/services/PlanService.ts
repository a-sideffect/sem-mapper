import { PLAN_SCHEMA_VERSION, type Plan } from '../../domain/model';
import { validatePlan } from '../../domain/plan/validate';
import { RepositoryError, type Repository } from '../ports/Repository';

const MAIN = { collection: 'plan', id: 'main' } as const;

export interface LoadedPlan {
  plan: Plan;
  /** Pass this back to save() so a stale tab can't overwrite newer data. */
  revision: number;
  updatedAt: string;
}

export class PlanService {
  constructor(private readonly repo: Repository) {}

  /** The saved main plan, or null when none has been saved yet. */
  async load(): Promise<LoadedPlan | null> {
    const env = await this.repo.read<Plan>(MAIN);
    if (!env) return null;
    if (env.schemaVersion > PLAN_SCHEMA_VERSION) {
      throw new RepositoryError(
        'bad-request',
        `The saved plan uses format ${env.schemaVersion}, newer than this app understands (${PLAN_SCHEMA_VERSION}).`,
      );
    }
    const problems = validatePlan(env.data);
    if (problems.length > 0) {
      throw new RepositoryError(
        'corrupt-document',
        `The saved plan cannot be read: ${problems[0]} Restore it from data/backups/plan/main.`,
      );
    }
    return { plan: env.data, revision: env.revision, updatedAt: env.updatedAt };
  }

  /** Saves the main plan. `expectedRevision` is the revision last loaded, or null when nothing was saved yet. */
  async save(plan: Plan, expectedRevision: number | null): Promise<LoadedPlan> {
    const problems = validatePlan(plan);
    if (problems.length > 0) {
      throw new RepositoryError('bad-request', `Cannot save invalid plan: ${problems[0]}`);
    }
    const env = await this.repo.write(MAIN, plan, { expectedRevision, schemaVersion: PLAN_SCHEMA_VERSION });
    return { plan: env.data, revision: env.revision, updatedAt: env.updatedAt };
  }
}
