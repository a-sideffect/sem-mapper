import { selectCountable } from '../audit/courses';
import { GRADE_POINTS, analyseRetakes, attemptsOf, cgpaOf, computeModuleStats, droppedIds, isCgpaGrade, requiredAverage, type ModuleStats } from '../gpa';
import type { Grade, HonoursBand, LetterGrade, Programme, Settings, Term } from '../model';

/** Grades from lowest to highest, to name the grade a required average corresponds to. */
const GRADE_LADDER: readonly LetterGrade[] = ['D', 'D+', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A'];

/** The lowest letter grade whose grade point reaches `average` ("about B+"), or null above 5.00. */
export function gradeFor(average: number): LetterGrade | null {
  return GRADE_LADDER.find((g) => GRADE_POINTS[g] >= average - 1e-9) ?? null;
}

// ---- FYP grade -------------------------------------------------------------------------------------------------

export interface FypGrade {
  /** Parts the programme defines. */
  partsExpected: number;
  /** Parts that have a grade (completed) or an expected grade, counted in the average. */
  partsGraded: number;
  /** AU-weighted average grade point of the graded parts; null when none has a grade. */
  average: number | null;
  /** Every part has a grade. */
  complete: boolean;
  /** Where each grade came from. */
  parts: { part: number; grade: Grade; source: 'completed' | 'expected' | 'assumed'; au: number }[];
}

/**
 * The FYP grade: the AU-weighted average grade point of its parts (the student's choice of rule). A part counts with its actual
 * grade when completed, its expected grade when planned; `assume` fills a planned part that has no expected grade yet (used
 * for best and worst cases). Only letter grades have grade points.
 */
export function fypGrade(terms: readonly Term[], programme: Programme, assume?: LetterGrade): FypGrade {
  const code = programme.special.fyp.code.toUpperCase();
  const partsExpected = programme.special.fyp.parts.length;
  const { counted } = selectCountable(terms);
  const parts: FypGrade['parts'] = [];
  for (const c of counted) {
    if (c.module.code.trim().toUpperCase() !== code) continue;
    const part = c.module.part ?? 1;
    let grade: Grade | undefined;
    let source: 'completed' | 'expected' | 'assumed' = 'completed';
    if (c.state === 'earned') grade = c.module.grade;
    else if (c.module.expectedGrade) {
      grade = c.module.expectedGrade;
      source = 'expected';
    } else if (assume) {
      grade = assume;
      source = 'assumed';
    }
    if (grade && isCgpaGrade(grade)) parts.push({ part, grade, source, au: c.module.au });
  }
  const au = parts.reduce((a, p) => a + p.au, 0);
  const average = au > 0 ? parts.reduce((a, p) => a + GRADE_POINTS[p.grade as LetterGrade] * p.au, 0) / au : null;
  return { partsExpected, partsGraded: parts.length, average, complete: parts.length >= partsExpected, parts };
}

// ---- classification --------------------------------------------------------------------------------------------

export type HighestDistinction = 'yes' | 'no' | 'unknown';

export interface Classification {
  /** The class the CGPA reaches, or null when there are no bands or the CGPA is below the lowest band. */
  band: HonoursBand | null;
  /** Highest Distinction needs the CGPA AND an FYP grade; this says whether the FYP part is met. */
  highestDistinction: HighestDistinction;
}

/**
 * The class for a CGPA: the highest band whose minimum it reaches. The Highest Distinction tier (a band at or above the Highest
 * Distinction CGPA) additionally needs the FYP grade to reach the configured minimum; without it the student falls to the next
 * band. The CGPA is compared exactly as given (not rounded).
 */
export function classify(cgpa: number | null, bands: readonly HonoursBand[], settings: Settings['honours'], fyp: FypGrade | null): Classification {
  const hd = settings.highestDistinction;
  const fypPoints = isCgpaGrade(hd.minFypGrade) ? GRADE_POINTS[hd.minFypGrade] : null;
  let highestDistinction: HighestDistinction = 'unknown';
  if (cgpa !== null && cgpa < hd.minCGPA) highestDistinction = 'no';
  else if (cgpa !== null && fyp && fyp.complete && fyp.average !== null && fypPoints !== null) highestDistinction = fyp.average >= fypPoints - 1e-9 ? 'yes' : 'no';
  if (cgpa === null) return { band: null, highestDistinction: 'unknown' };
  const sorted = [...bands].sort((a, b) => b.minCGPA - a.minCGPA);
  const band = sorted.find((b) => cgpa >= b.minCGPA && (b.minCGPA < hd.minCGPA || highestDistinction === 'yes')) ?? null;
  return { band, highestDistinction };
}

// ---- projection ---------------------------------------------------------------------------------------------------

export interface Scenario {
  label: string;
  cgpa: number | null;
  au: number;
  classification: Classification;
  fypAverage: number | null;
}

export interface Projection {
  /** From completed modules only. */
  current: Scenario;
  /** Completed modules plus planned ones that have an expected grade. */
  projected: Scenario;
  /** Planned modules without an expected grade all get the best grade (A, 5.00). */
  best: Scenario;
  /** Planned modules without an expected grade all get the lowest passing grade (D, 1.00). */
  worst: Scenario;
  /** Planned letter-graded modules (AU) and how many of those have an expected grade. */
  plannedGradedAU: number;
  plannedWithExpectedAU: number;
  plannedWithoutExpectedAU: number;
}

const BEST: LetterGrade = 'A';
const WORST: LetterGrade = 'D';

/** Planned modules that will be letter-graded (so they will count toward CGPA). Each code counts once. */
function plannedLetterGraded(terms: readonly Term[]) {
  return selectCountable(terms).counted.filter((c) => c.state === 'planned' && c.module.gradingType === 'letter' && c.module.au > 0);
}

/** Stats of the completed modules, with the retake rule applied (the same figure the Tracker shows). */
export function currentStats(terms: readonly Term[]): ModuleStats {
  return computeModuleStats(attemptsOf(terms), droppedIds(analyseRetakes(terms)));
}

/**
 * Projected CGPA from expected grades, with best and worst case for the planned modules that have no expected grade yet.
 * Only planned letter-graded modules take part; pass/fail and exchange modules never do. A planned module with an expected grade
 * that carries no grade point (S, U, ...) adds nothing, exactly like a completed one.
 */
export function projectCGPA(terms: readonly Term[], programme: Programme, settings: Settings): Projection {
  const base = currentStats(terms);
  const planned = plannedLetterGraded(terms);
  const bands = settings.honours.bands;

  const build = (label: string, fill: LetterGrade | null): Scenario => {
    let points = base.points;
    let au = base.au;
    for (const c of planned) {
      const grade = c.module.expectedGrade ?? fill ?? undefined;
      if (grade && isCgpaGrade(grade)) {
        points += GRADE_POINTS[grade] * c.module.au;
        au += c.module.au;
      }
    }
    const cgpa = cgpaOf({ points, au, completedAU: 0 });
    const fyp = fypGrade(terms, programme, fill ?? undefined);
    return { label, cgpa, au, classification: classify(cgpa, bands, settings.honours, fyp), fypAverage: fyp.average };
  };

  const buildCurrent = (): Scenario => {
    const cgpa = cgpaOf(base);
    // only completed modules: planned FYP parts (and their expected grades) are left out
    const fyp = fypGrade(terms.map((t) => ({ ...t, modules: t.modules.filter((m) => m.status === 'completed') })), programme);
    return { label: 'Completed modules only', cgpa, au: base.au, classification: classify(cgpa, bands, settings.honours, fyp), fypAverage: fyp.average };
  };

  const withExpected = planned.filter((c) => c.module.expectedGrade !== undefined);
  return {
    current: buildCurrent(),
    projected: build('With your expected grades', null),
    best: build('Best case (A for the rest)', BEST),
    worst: build('Worst case (D for the rest)', WORST),
    plannedGradedAU: planned.reduce((a, c) => a + c.module.au, 0),
    plannedWithExpectedAU: withExpected.reduce((a, c) => a + c.module.au, 0),
    plannedWithoutExpectedAU: planned.filter((c) => c.module.expectedGrade === undefined).reduce((a, c) => a + c.module.au, 0),
  };
}

// ---- what it takes -------------------------------------------------------------------------------------------------

export type RequirementOutcome =
  | 'secured' // the CGPA is already safe: any passing average keeps it
  | 'needed' // an average of `required` is needed on the remaining graded AU
  | 'impossible'; // would need above 5.00

export interface BandRequirement {
  band: HonoursBand;
  /** reach: the CGPA is below the band now; keep: it is at or above it now. */
  mode: 'reach' | 'keep';
  outcome: RequirementOutcome;
  /** Average grade point needed on the remaining graded AU; null when there are none left. */
  required: number | null;
  /** The grade that average is about ("B+"), when it is reachable. */
  grade: LetterGrade | null;
}

/**
 * For each band, the average grade point needed on the remaining (planned, letter-graded) AU to reach it or keep it. The same
 * formula as the target-CGPA estimator: required = (target x (done + remaining) - points) / remaining.
 */
export function whatItTakes(terms: readonly Term[], settings: Settings): { remainingAU: number; current: number | null; rows: BandRequirement[] } {
  const base = currentStats(terms);
  const remainingAU = plannedLetterGraded(terms).reduce((a, c) => a + c.module.au, 0);
  const current = cgpaOf(base);
  const rows = [...settings.honours.bands]
    .sort((a, b) => b.minCGPA - a.minCGPA)
    .map((band): BandRequirement => {
      const mode = current !== null && current >= band.minCGPA ? 'keep' : 'reach';
      const required = requiredAverage(base, band.minCGPA, remainingAU);
      if (required === null) {
        // nothing left to grade: the CGPA is what it is
        return { band, mode, outcome: current !== null && current >= band.minCGPA ? 'secured' : 'impossible', required: null, grade: null };
      }
      if (required > 5 + 1e-9) return { band, mode, outcome: 'impossible', required, grade: null };
      if (required <= 0) return { band, mode, outcome: 'secured', required, grade: null };
      return { band, mode, outcome: 'needed', required, grade: gradeFor(required) };
    });
  return { remainingAU, current, rows };
}
