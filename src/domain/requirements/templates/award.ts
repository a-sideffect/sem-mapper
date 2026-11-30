import { planSpecialisations, standingOf, type SpecCourse, type SpecRules } from '../../audit/specialisation';
import { isNum, isObj, isStr } from '../helpers';
import { outcome, type CourseFact, type RequirementTemplate } from '../types';

export interface AwardListDef {
  id: string;
  name: string;
  codes: string[];
}

/**
 * award(list, minCourses, minAU, maxAwards, noDoubleCount, extra limits): a specialisation-style award. A list is awarded when
 * enough of its courses are taken; at most maxAwards lists are awarded, and (with noDoubleCount) a course counts toward one list.
 */
export interface AwardParams {
  lists: AwardListDef[];
  minCourses: number;
  minAU: number;
  maxAwards: number;
  noDoubleCount: boolean;
  /** Limits on exchange-style courses. Omitted = no limit. */
  maxPassFailPerList?: number;
  maxGenericPerList?: number;
  maxGenericTotal?: number;
  /** Buckets whose courses may count (default: every bucket). Placeholders never count. */
  countedBuckets?: string[];
  /** How many awards the student is expected to reach. Below it is a warning; default 0, so the outcome only informs. */
  minAwarded?: number;
}

function toSpecCourse(c: CourseFact, p: AwardParams): SpecCourse {
  const code = c.code.trim().toUpperCase();
  const specs = c.specs ?? p.lists.filter((l) => l.codes.some((x) => x.trim().toUpperCase() === code)).map((l) => l.id);
  return {
    moduleId: c.id,
    code: c.code,
    title: c.title ?? '',
    au: c.au,
    state: c.state,
    specs,
    ...(c.pinned !== undefined ? { pinned: c.pinned } : {}),
    ...(c.passFail ? { passFail: true } : {}),
    ...(c.generic ? { generic: true } : {}),
  };
}

export const awardTemplate: RequirementTemplate<AwardParams> = {
  id: 'award',
  label: 'Award from lists of courses',
  describe: (p) => `Up to ${p.maxAwards} awards, each from ${p.minCourses} courses and ${p.minAU} AU`,
  validate(p) {
    if (!isObj(p)) return ['parameters are missing'];
    const out: string[] = [];
    if (!Array.isArray(p.lists) || p.lists.length === 0) out.push('at least one list is needed');
    else if (!(p.lists as unknown[]).every((l) => isObj(l) && isStr(l.id) && isStr(l.name) && Array.isArray(l.codes))) out.push('every list needs an id, a name and codes');
    if (!isNum(p.minCourses) || p.minCourses < 1) out.push('minCourses must be 1 or more');
    if (!isNum(p.minAU) || p.minAU < 0) out.push('minAU must be 0 or more');
    if (!isNum(p.maxAwards) || p.maxAwards < 1) out.push('maxAwards must be 1 or more');
    if (typeof p.noDoubleCount !== 'boolean') out.push('noDoubleCount must be true or false');
    for (const k of ['maxPassFailPerList', 'maxGenericPerList', 'maxGenericTotal', 'minAwarded'] as const) {
      if (p[k] !== undefined && (!isNum(p[k]) || (p[k] as number) < 0)) out.push(`${k} must be 0 or more`);
    }
    return out;
  },
  evaluate(ctx, p, env) {
    const counted = p.countedBuckets ? new Set(p.countedBuckets.flatMap((b) => ctx.leavesOf(b))) : null;
    const eligible = ctx.courses.filter((c) => (c.code.trim() !== '' || c.generic === true) && (counted === null || (c.bucketId !== null && counted.has(c.bucketId))));
    const courses = eligible.map((c) => toSpecCourse(c, p));
    const ids = p.lists.map((l) => l.id);
    const rules: SpecRules = {
      minCourses: p.minCourses,
      minAU: p.minAU,
      maxAwarded: p.maxAwards,
      ...(p.maxPassFailPerList !== undefined ? { maxPassFailPerSpec: p.maxPassFailPerList } : {}),
      ...(p.maxGenericPerList !== undefined ? { maxGenericPerSpec: p.maxGenericPerList } : {}),
      ...(p.maxGenericTotal !== undefined ? { maxGenericTotal: p.maxGenericTotal } : {}),
    };
    const name = (id: string) => p.lists.find((l) => l.id === id)?.name ?? id;
    const where = env.instance.label ?? 'Awards';
    let awarded: string[];
    let assignment: Record<string, SpecCourse[]>;
    if (p.noDoubleCount) {
      const plan = planSpecialisations(courses, ids, rules);
      awarded = plan.awarded;
      assignment = plan.assignment;
    } else {
      awarded = ids.filter((id) => {
        const s = standingOf(courses, id, rules);
        return s.count >= p.minCourses && s.au >= p.minAU;
      }).slice(0, p.maxAwards);
      assignment = Object.fromEntries(awarded.map((id) => [id, standingOf(courses, id, rules).eligible]));
    }
    const want = p.minAwarded ?? 0;
    const detail = { awarded, assignment: Object.fromEntries(Object.entries(assignment).map(([k, v]) => [k, v.map((c) => c.moduleId)])) };
    const courseIds = Object.values(assignment).flatMap((v) => v.map((c) => c.moduleId));
    const progress = { have: awarded.length, need: want, unit: 'courses' as const };
    const summary = awarded.length === 0 ? 'none can be awarded yet' : awarded.map(name).join(' and ');
    if (awarded.length >= want) return outcome(env, 'pass', `${where}: ${summary}.`, { detail, courseIds, progress });
    return outcome(env, 'warn', `${where}: ${awarded.length} of ${want} awards reachable (${summary}).`, {
      detail,
      courseIds,
      progress,
      fixHint: `Take at least ${p.minCourses} courses and ${p.minAU} AU from one list.`,
    });
  },
};
