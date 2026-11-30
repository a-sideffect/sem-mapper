import { GRADE_POINTS } from '../../gpa/grades';
import type { LetterGrade } from '../../model';
import { isNum, isObj, isStr } from '../helpers';
import { outcome, type RequirementTemplate } from '../types';

export interface BandDef {
  label: string;
  /** Inclusive lower bound of CGPA. */
  minCGPA: number;
}

/** honoursBand(bands): the class a CGPA falls in. Bands are listed highest first. Informs; below the lowest band is a warning. */
export interface HonoursBandParams {
  bands: BandDef[];
}

export const honoursBandTemplate: RequirementTemplate<HonoursBandParams> = {
  id: 'honoursBand',
  label: 'Honours classes',
  describe: (p) => p.bands.map((b) => `${b.label} ${b.minCGPA}`).join(', '),
  validate(p) {
    if (!isObj(p) || !Array.isArray(p.bands) || p.bands.length === 0) return ['at least one band is needed'];
    const bands = p.bands as unknown[];
    if (!bands.every((b) => isObj(b) && isStr(b.label) && isNum(b.minCGPA))) return ['every band needs a label and minCGPA'];
    const mins = (bands as BandDef[]).map((b) => b.minCGPA);
    return mins.every((m, i) => i === 0 || (mins[i - 1] as number) > m) ? [] : ['bands must be listed highest first, with different minimums'];
  },
  evaluate(ctx, p, env) {
    const where = env.instance.label ?? 'Honours';
    if (ctx.cgpa === null) return outcome(env, 'pass', `${where}: no graded modules yet, so no class can be shown.`, { detail: { band: null } });
    const band = p.bands.find((b) => ctx.cgpa !== null && ctx.cgpa >= b.minCGPA) ?? null;
    if (band) return outcome(env, 'pass', `${where}: CGPA ${ctx.cgpa.toFixed(2)} is in ${band.label}.`, { detail: { band: band.label } });
    const lowest = p.bands[p.bands.length - 1] as BandDef;
    return outcome(env, 'warn', `${where}: CGPA ${ctx.cgpa.toFixed(2)} is below the lowest class (${lowest.label}, ${lowest.minCGPA}).`, { detail: { band: null }, fixHint: 'Raise the CGPA with the remaining graded modules.' });
  },
};

/**
 * distinction(minCGPA, required module grade): a top class that also needs a grade in one module (CE: CGPA at least 4.5 AND the
 * final year project at least B+). The module's grade is the AU-weighted average grade point of its parts.
 */
export interface DistinctionParams {
  minCGPA: number;
  moduleCode: string;
  minGrade: LetterGrade;
}

export const distinctionTemplate: RequirementTemplate<DistinctionParams> = {
  id: 'distinction',
  label: 'Distinction (CGPA and a module grade)',
  describe: (p) => `CGPA at least ${p.minCGPA} and ${p.moduleCode} at least ${p.minGrade}`,
  validate(p) {
    if (!isObj(p)) return ['parameters are missing'];
    const out: string[] = [];
    if (!isNum(p.minCGPA)) out.push('minCGPA is required');
    if (!isStr(p.moduleCode)) out.push('moduleCode is required');
    if (!isStr(p.minGrade) || !(p.minGrade in GRADE_POINTS)) out.push('minGrade must be a letter grade');
    return out;
  },
  evaluate(ctx, p, env) {
    const where = env.instance.label ?? 'Distinction';
    const need = GRADE_POINTS[p.minGrade];
    const parts = ctx.courses.filter((c) => c.code.trim().toUpperCase() === p.moduleCode.trim().toUpperCase());
    const graded = parts.filter((c) => c.grade !== undefined && c.grade in GRADE_POINTS);
    const au = graded.reduce((a, c) => a + c.au, 0);
    const moduleGP = au > 0 ? graded.reduce((a, c) => a + GRADE_POINTS[c.grade as LetterGrade] * c.au, 0) / au : null;
    const moduleDecided = parts.length > 0 && graded.length === parts.length;
    if (ctx.cgpa === null || !moduleDecided) {
      return outcome(env, 'warn', `${where}: not decided yet (needs CGPA at least ${p.minCGPA} and ${p.moduleCode} at least ${p.minGrade}).`, { detail: { decided: false, met: null } });
    }
    const cgpaOk = ctx.cgpa >= p.minCGPA;
    const moduleOk = (moduleGP as number) >= need;
    if (cgpaOk && moduleOk) return outcome(env, 'pass', `${where}: met (CGPA ${ctx.cgpa.toFixed(2)}, ${p.moduleCode} at least ${p.minGrade}).`, { detail: { decided: true, met: true } });
    const why = [!cgpaOk ? `CGPA ${ctx.cgpa.toFixed(2)} is below ${p.minCGPA}` : '', !moduleOk ? `${p.moduleCode} is below ${p.minGrade}` : ''].filter(Boolean).join(' and ');
    return outcome(env, 'warn', `${where}: not met, ${why}.`, { detail: { decided: true, met: false } });
  },
};
