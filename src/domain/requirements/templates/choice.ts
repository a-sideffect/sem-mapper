import { inBucket, isNum, isObj, isStr } from '../helpers';
import { outcome, type RequirementInstance, type RequirementProgress, type RequirementTemplate } from '../types';

/** pickNFrom(list, n): at least n different courses from a fixed list of codes. */
export interface PickNFromParams {
  list: string[];
  n: number;
}

export const pickNFromTemplate: RequirementTemplate<PickNFromParams> = {
  id: 'pickNFrom',
  label: 'Pick N courses from a list',
  describe: (p) => `At least ${p.n} of ${p.list.length} listed courses`,
  validate(p) {
    const out: string[] = [];
    if (!isObj(p)) return ['parameters are missing'];
    if (!Array.isArray(p.list) || p.list.length === 0 || !p.list.every(isStr)) out.push('list must hold course codes');
    if (!isNum(p.n) || p.n < 1 || !Number.isInteger(p.n)) out.push('n must be a whole number, 1 or more');
    else if (Array.isArray(p.list) && p.n > p.list.length) out.push('n is larger than the list');
    return out;
  },
  evaluate(ctx, p, env) {
    const codes = new Set(p.list.map((c) => c.trim().toUpperCase()));
    const seen = new Set<string>();
    const hits = ctx.courses.filter((c) => {
      const code = c.code.trim().toUpperCase();
      if (!codes.has(code) || seen.has(code)) return false;
      seen.add(code);
      return true;
    });
    const have = hits.length;
    const where = env.instance.label ?? 'Pick from list';
    const progress = { have, need: p.n, unit: 'courses' as const };
    const courseIds = hits.map((c) => c.id);
    if (have >= p.n) return outcome(env, 'pass', `${where}: ${have} listed courses, ${p.n} needed.`, { progress, courseIds });
    return outcome(env, 'fail', `${where}: ${have} of ${p.n} listed courses, ${p.n - have} more needed.`, { progress, courseIds, fixHint: `Take ${p.n - have} more course${p.n - have === 1 ? '' : 's'} from the list.` });
  },
};

/** One way to meet an alternativePaths requirement, e.g. "FYP (8 AU)" or "3 extra MPEs (9 AU)". */
export interface PathDef {
  id: string;
  label: string;
  requirements: RequirementInstance[];
}

/** How one path stands, for showing the student (the outcome's `detail` of an alternativePaths requirement). */
export interface ChoicePathStatus {
  id: string;
  label: string;
  met: boolean;
  /** How many of the path's requirements are still open. */
  open: number;
  items: { message: string; met: boolean; progress?: RequirementProgress }[];
}

export interface ChoiceDetail extends Record<string, unknown> {
  paths: ChoicePathStatus[];
  /** The path that is met (the first one when several are), or null. */
  chosen: string | null;
  /** The met path, else the one nearest to being met. */
  closest: string;
}

/** alternativePaths: met when every requirement of at least one path is met (CSC: FYP, or 3 extra MPEs). */
export interface AlternativePathsParams {
  paths: PathDef[];
}

export const alternativePathsTemplate: RequirementTemplate<AlternativePathsParams> = {
  id: 'alternativePaths',
  label: 'One of several paths',
  describe: (p) => p.paths.map((x) => x.label).join(' OR '),
  validate(p) {
    if (!isObj(p) || !Array.isArray(p.paths) || p.paths.length < 2) return ['at least two paths are needed'];
    const out: string[] = [];
    for (const path of p.paths as unknown[]) {
      if (!isObj(path) || !isStr(path.id) || !isStr(path.label) || !Array.isArray(path.requirements) || path.requirements.length === 0) {
        out.push('every path needs an id, a label and requirements');
      }
    }
    return out;
  },
  evaluate(_ctx, p, env) {
    const evaluated = p.paths.map((path) => {
      const results = path.requirements.map((r) => env.evaluateNested(r));
      const open = results.filter((r) => r.severity !== 'pass');
      // How far from met: the number of open requirements first, then how much of each is still missing.
      const missing = open.reduce((a, r) => a + (r.progress && r.progress.need > 0 ? 1 - Math.min(1, r.progress.have / r.progress.need) : 1), 0);
      return { path, results, open: open.length, missing };
    });
    const where = env.instance.label ?? 'Alternative paths';
    const met = evaluated.find((e) => e.open === 0);
    const best = evaluated.reduce((a, b) => (b.open < a.open || (b.open === a.open && b.missing < a.missing) ? b : a));
    const detail: ChoiceDetail = {
      paths: evaluated.map((e) => ({
        id: e.path.id,
        label: e.path.label,
        met: e.open === 0,
        open: e.open,
        items: e.results.map((r) => ({ message: r.message, met: r.severity === 'pass', ...(r.progress ? { progress: r.progress } : {}) })),
      })),
      chosen: met?.path.id ?? null,
      closest: (met ?? best).path.id,
    };
    if (met) return outcome(env, 'pass', `${where}: met by "${met.path.label}".`, { detail, courseIds: met.results.flatMap((r) => r.courseIds) });
    const gaps = best.results.filter((r) => r.severity !== 'pass').map((r) => r.message).join(' ');
    return outcome(env, 'fail', `${where}: no path is met. Closest recommendation: "${best.path.label}". ${gaps}`, {
      detail,
      courseIds: best.results.flatMap((r) => r.courseIds),
      fixHint: `Complete one path: ${p.paths.map((x) => x.label).join(' or ')}.`,
    });
  },
};

/**
 * spill(fromBucket, toBucket, whenSatisfied): once the requirement `whenSatisfied` (a slotCount instance) is met, courses in
 * fromBucket beyond the number it needs count in toBucket instead (extra MPEs count as BDE). This template reports what spills;
 * the audit layer moves the courses.
 */
export interface SpillParams {
  fromBucket: string;
  toBucket: string;
  /** Instance id of the requirement that must be met first. It must be listed BEFORE this instance. */
  whenSatisfied: string;
}

export const spillTemplate: RequirementTemplate<SpillParams> = {
  id: 'spill',
  label: 'Extra courses count in another bucket',
  describe: (p) => `Extra ${p.fromBucket} courses count as ${p.toBucket} once ${p.whenSatisfied} is met`,
  validate(p) {
    if (!isObj(p)) return ['parameters are missing'];
    const out: string[] = [];
    if (!isStr(p.fromBucket)) out.push('fromBucket is required');
    if (!isStr(p.toBucket)) out.push('toBucket is required');
    if (!isStr(p.whenSatisfied)) out.push('whenSatisfied (an instance id) is required');
    return out;
  },
  evaluate(ctx, p, env) {
    const cond = env.outcomes.get(p.whenSatisfied);
    const where = env.instance.label ?? `${p.fromBucket} to ${p.toBucket}`;
    if (!cond || cond.progress?.unit !== 'courses') {
      return outcome(env, 'warn', `${where}: the condition "${p.whenSatisfied}" is not a course-count requirement listed before this one, so nothing spills.`, { detail: { active: false, spilledCourseIds: [], spilledAU: 0 } });
    }
    const real = inBucket(ctx, p.fromBucket, { real: true });
    // Courses the audit has already moved (facts built after the spill) plus any extras still sitting in the source bucket.
    const moved = ctx.courses.filter((c) => c.spilledFrom !== undefined && ctx.leavesOf(p.fromBucket).includes(c.spilledFrom) && c.bucketId !== null && ctx.leavesOf(p.toBucket).includes(c.bucketId));
    if (cond.severity !== 'pass' && moved.length === 0) {
      return outcome(env, 'pass', `${where}: not active yet, ${p.whenSatisfied} is not met.`, { detail: { active: false, spilledCourseIds: [], spilledAU: 0 } });
    }
    const extra = [...moved, ...(cond.severity === 'pass' ? real.slice(cond.progress.need) : [])];
    const spilledAU = extra.reduce((a, c) => a + c.au, 0);
    return outcome(env, 'pass', extra.length === 0 ? `${where}: nothing extra to count in ${p.toBucket}.` : `${where}: ${extra.length} extra course${extra.length === 1 ? '' : 's'} (${spilledAU} AU) count in ${p.toBucket}.`, {
      courseIds: extra.map((c) => c.id),
      detail: { active: true, spilledCourseIds: extra.map((c) => c.id), spilledAU, toBucket: p.toBucket },
    });
  },
};
