import { honoursRules, projectCGPA, roundCgpa } from '../honours';
import { orderTerms } from '../plan/termOrder';
import { makeResult, type Rule } from './Rule';

const ID = 'honours-standing';

/**
 * Where the CGPA is heading. Honours bands only classify, they do not decide whether the plan can graduate, so this is advice:
 * a warning when no bands are set, or when the projected CGPA is below the lowest class.
 */
export const honoursStandingRule: Rule = {
  id: ID,
  group: 'Honours',
  scope: 'audit',
  description: 'The projected CGPA reaches a classification (bands are set in Settings).',
  evaluate(ctx) {
    const hr = honoursRules(ctx.programme, ctx.settings);
    const bands = hr.bands;
    if (bands.length === 0) {
      return [makeResult(ID, 'warn', 'No honours bands are set, so no classification can be shown.', { fixHint: 'Enter the bands in Settings.' })];
    }
    const proj = projectCGPA(orderTerms(ctx.plan.terms), ctx.programme, ctx.settings);
    const scenario = proj.projected.cgpa !== null ? proj.projected : proj.current;
    if (scenario.cgpa === null) return [makeResult(ID, 'pass', 'No graded modules yet, so there is no CGPA to classify.')];
    const lowest = [...bands].sort((a, b) => a.minCGPA - b.minCGPA)[0]!;
    const cgpa = scenario.cgpa.toFixed(2);
    if (roundCgpa(scenario.cgpa) < lowest.minCGPA) {
      return [makeResult(ID, 'warn', `Projected CGPA ${cgpa} is below the lowest class (${lowest.label}, ${lowest.minCGPA.toFixed(2)}).`, { fixHint: 'See "what it takes" for the average you need on the remaining modules.' })];
    }
    const cls = scenario.classification;
    const hd = cls.highestDistinction === 'unknown' && hr.highestDistinction !== null && scenario.cgpa >= hr.highestDistinction.minCGPA ? ` ${hr.distinctionName} also needs the grade of ${hr.fypCode ?? 'its module'}, which is not decided yet.` : '';
    return [makeResult(ID, 'pass', `Projected CGPA ${cgpa}: ${cls.band?.label ?? 'no class'}.${hd}`)];
  },
};
