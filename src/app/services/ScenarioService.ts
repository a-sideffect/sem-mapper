import type { BucketProgress } from '../../domain/audit';
import { lastRegularSlot } from '../../domain/plan/template';
import { graduationTerm, type GraduationTerm } from '../../domain/scenario';
import { validatePlan } from '../../domain/plan/validate';
import { PLAN_SCHEMA_VERSION, type Plan, type Programme, type Settings } from '../../domain/model';
import type { IdGenerator } from '../ports/IdGenerator';
import { RepositoryError, type Repository } from '../ports/Repository';
import type { AuditService } from './AuditService';
import type { GraduationService } from './GraduationService';
import type { LoadedPlan, PlanService } from './PlanService';

/** A saved scenario in the list. A scenario is simply a named copy of a plan. */
export interface ScenarioInfo {
  id: string;
  name: string;
  updatedAt: string;
  revision: number;
  /** The plan it was copied from ('main' for the working plan, or another scenario's id). */
  basedOn?: string;
  terms: number;
  /** Modules placed, in AU. */
  plannedAU: number;
  graduation: GraduationTerm | null;
}

export interface CompareBucket {
  id: string;
  label: string;
  depth: number;
  required: number;
  earned: number;
  planned: number;
  shortfall: number;
}

/** Everything compared side by side for one plan. */
export interface ComparisonColumn {
  key: string;
  label: string;
  graduation: GraduationTerm | null;
  totalRequired: number;
  totalPlanned: number;
  totalEarned: number;
  buckets: CompareBucket[];
  /** Number of hard requirements the plan does not meet. */
  hardShortfalls: number;
  cgpa: { now: number | null; projected: number | null; best: number | null; worst: number | null };
  classes: { now: string | null; projected: string | null; best: string | null; worst: string | null };
  /** Highest Distinction in the projected and best cases: 'yes', 'no' or 'unknown'. */
  highestDistinction: { projected: string; best: string };
  /** Names of the specialisations counted: the student's choice, or the suggestion when none was made. */
  specialisations: { names: string[]; chosen: boolean; awardedNow: string[] };
  check: { ready: boolean; fail: number; warn: number };
}

export interface ScenarioDeps {
  repo: Repository;
  plans: PlanService;
  programme: Programme;
  ids: IdGenerator;
  audit: AuditService;
  graduation: GraduationService;
}

const NAME_MAX = 80;
const AUTO_NAME = /^Plan (\d+)$/;

function cleanName(name: string): string {
  const n = name.replace(/\s+/g, ' ').trim();
  if (!n) throw new RepositoryError('bad-request', 'Give the scenario a name.');
  if (n.length > NAME_MAX) throw new RepositoryError('bad-request', `Keep the name to ${NAME_MAX} characters or fewer.`);
  return n;
}

const flatten = (b: BucketProgress, depth = 0): CompareBucket[] => [
  { id: b.id, label: b.label, depth, required: b.required, earned: b.earned, planned: b.planned, shortfall: b.shortfall },
  ...(b.children ?? []).flatMap((c) => flatten(c, depth + 1)),
];

/**
 * Scenarios: named copies of a plan to explore "what if" alternatives, kept as data/scenarios/<id>.json. Save the working plan as a
 * scenario, duplicate or rename one, delete one, make one the working plan, and compare any of them side by side. A scenario is
 * never edited in place: to change one, make it the working plan.
 */
export class ScenarioService {
  constructor(private readonly deps: ScenarioDeps) {}

  private async readPlan(id: string): Promise<{ plan: Plan; revision: number; updatedAt: string }> {
    const env = await this.deps.repo.read<Plan>({ collection: 'scenarios', id });
    if (!env) throw new RepositoryError('not-found', 'That scenario no longer exists.');
    if (env.schemaVersion > PLAN_SCHEMA_VERSION) {
      throw new RepositoryError(
        'bad-request',
        `That scenario uses format ${env.schemaVersion}, newer than this app understands (${PLAN_SCHEMA_VERSION}).`,
      );
    }
    const problems = validatePlan(env.data);
    if (problems.length > 0) throw new RepositoryError('corrupt-document', `That scenario cannot be read: ${problems[0]}`);
    return { plan: env.data, revision: env.revision, updatedAt: env.updatedAt };
  }

  private info(id: string, plan: Plan, revision: number, updatedAt: string): ScenarioInfo {
    return {
      id,
      name: plan.name,
      updatedAt,
      revision,
      ...(plan.basedOn ? { basedOn: plan.basedOn } : {}),
      terms: plan.terms.length,
      plannedAU: plan.terms.reduce((n, t) => n + t.modules.reduce((a, m) => a + m.au, 0), 0),
      graduation: graduationTerm(plan, lastRegularSlot(this.deps.programme)),
    };
  }

  /** All saved scenarios, newest first. A scenario that cannot be read is left out. */
  async list(): Promise<ScenarioInfo[]> {
    const ids = await this.deps.repo.list('scenarios');
    const out: ScenarioInfo[] = [];
    for (const id of ids) {
      try {
        const { plan, revision, updatedAt } = await this.readPlan(id);
        out.push(this.info(id, plan, revision, updatedAt));
      } catch {
        /* unreadable: not listed */
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
  }

  /** Ids of saved scenario files that could not be read or failed validation. */
  async listUnreadable(): Promise<string[]> {
    const ids = await this.deps.repo.list('scenarios');
    const bad: string[] = [];
    for (const id of ids) {
      try {
        await this.readPlan(id);
      } catch {
        bad.push(id);
      }
    }
    return bad;
  }

  async get(id: string): Promise<Plan> {
    return (await this.readPlan(id)).plan;
  }

  /** The next automatic name: "Plan 1", "Plan 2", ... one more than the highest number in use (so a deleted number is not reused). */
  async nextName(): Promise<string> {
    const taken = (await this.list()).map((s) => AUTO_NAME.exec(s.name)).filter((m): m is RegExpExecArray => m !== null).map((m) => Number(m[1]));
    return `Plan ${Math.max(0, ...taken) + 1}`;
  }

  /** Saves a copy of `source` as a new scenario. With no name it is called "Plan N". */
  async saveAs(name: string | null, source: Plan, basedOn: string): Promise<ScenarioInfo> {
    const id = this.deps.ids.next('sc');
    const plan: Plan = { ...JSON.parse(JSON.stringify(source)), id, name: cleanName(name ?? (await this.nextName())), basedOn };
    const env = await this.deps.repo.write({ collection: 'scenarios', id }, plan, { expectedRevision: null, schemaVersion: PLAN_SCHEMA_VERSION });
    return this.info(id, env.data, env.revision, env.updatedAt);
  }

  async duplicate(id: string, name: string | null = null): Promise<ScenarioInfo> {
    const { plan } = await this.readPlan(id);
    return this.saveAs(name, plan, id);
  }

  async rename(id: string, name: string): Promise<ScenarioInfo> {
    const cur = await this.readPlan(id);
    const plan: Plan = { ...cur.plan, name: cleanName(name) };
    const env = await this.deps.repo.write({ collection: 'scenarios', id }, plan, { expectedRevision: cur.revision, schemaVersion: PLAN_SCHEMA_VERSION });
    return this.info(id, env.data, env.revision, env.updatedAt);
  }

  /** Deletes a scenario (the repository keeps its last version as a backup). */
  async remove(id: string): Promise<void> {
    await this.deps.repo.remove({ collection: 'scenarios', id });
  }

  /**
   * Makes a scenario the working plan. The working plan it replaces is saved as a scenario unless `keepCurrentAs` is null or
   * false: true names the copy "Plan N", a string names it. The old working plan is also kept as a backup version either way.
   */
  async adopt(id: string, current: LoadedPlan | null, keepCurrentAs: string | boolean | null): Promise<LoadedPlan> {
    const { plan } = await this.readPlan(id);
    const backupName =
      current && keepCurrentAs !== null && keepCurrentAs !== false
        ? typeof keepCurrentAs === 'string'
          ? cleanName(keepCurrentAs)
          : null
        : undefined;
    const main: Plan = { ...structuredClone(plan), id: 'main', basedOn: id };
    const saved = await this.deps.plans.save(main, current ? current.revision : null);
    if (current && backupName !== undefined) {
      await this.saveAs(backupName, current.plan, 'main');
    }
    return saved;
  }

  /** Compares plans side by side: graduation term, AU per bucket, projected CGPA, specialisations and the graduation check. */
  async compare(entries: { key: string; label: string; plan: Plan }[], settings: Settings): Promise<ComparisonColumn[]> {
    const columns: ComparisonColumn[] = [];
    for (const { key, label, plan } of entries) {
      const { audit } = await this.deps.audit.audit(plan, settings);
      const honours = this.deps.graduation.honours(plan, settings);
      const check = await this.deps.graduation.run(plan, settings);
      const p = honours.projection;
      const nameOf = (id: string) => audit.specs.find((s) => s.id === id)?.name ?? id;
      columns.push({
        key,
        label,
        graduation: graduationTerm(plan, lastRegularSlot(this.deps.programme)),
        totalRequired: audit.totalRequired,
        totalPlanned: audit.totalPlanned,
        totalEarned: audit.totalEarned,
        buckets: audit.buckets.flatMap((b) => flatten(b)),
        hardShortfalls: audit.unmet.filter((u) => u.hard).length,
        cgpa: { now: p.current.cgpa, projected: p.projected.cgpa, best: p.best.cgpa, worst: p.worst.cgpa },
        classes: {
          now: p.current.classification.band?.label ?? null,
          projected: p.projected.classification.band?.label ?? null,
          best: p.best.classification.band?.label ?? null,
          worst: p.worst.classification.band?.label ?? null,
        },
        highestDistinction: { projected: p.projected.classification.highestDistinction, best: p.best.classification.highestDistinction },
        specialisations: { names: audit.activePlan.awarded.map(nameOf), chosen: audit.chosen.length > 0, awardedNow: audit.nowPlan.awarded.map(nameOf) },
        check: { ready: check.ready, fail: check.counts.fail, warn: check.counts.warn },
      });
    }
    return columns;
  }
}
