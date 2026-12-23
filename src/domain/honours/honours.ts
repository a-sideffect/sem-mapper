import { selectCountable } from '../audit/courses';
import { GRADE_POINTS, analyseRetakes, attemptsOf, cgpaOf, computeModuleStats, droppedIds, fgoFreeAU, fgoTotal, fgoUsage, isCgpaGrade, requiredAverage, type ModuleStats } from '../gpa';
import type { Grade, HonoursBand, LetterGrade, Programme, Settings, Term } from '../model';
import { fgoExcludedCodes, ruleParams } from '../requirements/resolve';

/** Grades from lowest to highest, to name the grade a required average corresponds to. */
const GRADE_LADDER: readonly LetterGrade[] = ['D', 'D+', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A'];

/** The lowest letter grade whose grade point reaches `average` ("about B+"), or null above 5.00. */
export function gradeFor(average: number): LetterGrade | null {
  return GRADE_LADDER.find((g) => GRADE_POINTS[g] >= average - 1e-9) ?? null;
}

// ---- the programme's honours requirements -----------------------------------------------------------------------

export interface HighestDistinctionRule {
  minCGPA: number;
  /** Letter grade the distinction module (the final year project) must reach. */
  minFypGrade: string;
}

/** What the honours maths needs from the programme: bands, the distinction rule and the module it is about. */
export interface HonoursRules {
  /** Classes, highest first. */
  bands: HonoursBand[];
  highestDistinction: HighestDistinctionRule | null;
  /** Code of the module whose grade the distinction needs, or null when there is none. */
  fypCode: string | null;
  /** Parts that module has. */
  fypParts: number;
  /** What the programme calls its distinction ("Highest Distinction"). */
  distinctionName: string;
}

/** Read from the programme's requirement instances with the student's edits laid over them. */
export function honoursRules(programme: Programme, settings: { requirementOverrides?: Settings['requirementOverrides'] }): HonoursRules {
  const rp = ruleParams(programme, settings);
  const d = rp.honours.distinction;
  return {
    bands: rp.honours.bands,
    highestDistinction: d ? { minCGPA: d.minCGPA, minFypGrade: d.minGrade } : null,
    fypCode: d?.moduleCode ?? rp.fyp?.code ?? null,
    fypParts: rp.fyp?.parts.length ?? 1,
    distinctionName: rp.honours.distinctionLabel ?? 'Highest distinction',
  };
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
export function fypGrade(
  terms: readonly Term[],
  programme: Programme,
  assume?: LetterGrade,
  settings: { requirementOverrides?: Settings['requirementOverrides'] } = {},
): FypGrade {
  const hr = honoursRules(programme, settings);
  const code = (hr.fypCode ?? '').toUpperCase();
  const partsExpected = hr.fypParts;
  const { counted } = selectCountable(terms);
  if (code === '') return { partsExpected, partsGraded: 0, average: null, complete: false, parts: [] };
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

/** A CGPA as shown on a transcript: 2 decimals. */
export const roundCgpa = (cgpa: number): number => Number(cgpa.toFixed(2));

// ---- classification --------------------------------------------------------------------------------------------

export type HighestDistinction = 'yes' | 'no' | 'unknown';

export interface Classification {
  /** The class the CGPA reaches, or null when there are no bands or the CGPA is below the lowest band. */
  band: HonoursBand | null;
  /** The distinction needs the CGPA AND the grade of its module (the final year project); this says whether that part is met. */
  highestDistinction: HighestDistinction;
}

/**
 * The class for a CGPA: the highest band whose minimum it reaches. The Highest Distinction tier (a band at or above the Highest
 * Distinction CGPA) additionally needs the FYP grade to reach the configured minimum; without it the student falls to the next
 * band. The CGPA is first rounded to 2 decimals, as an official transcript shows it (so 4.496 counts as 4.50).
 */
export function classify(rawCgpa: number | null, bands: readonly HonoursBand[], hd: HighestDistinctionRule | null, fyp: FypGrade | null): Classification {
  const cgpa = rawCgpa === null ? null : roundCgpa(rawCgpa);
  if (cgpa === null) return { band: null, highestDistinction: 'unknown' };
  const sorted = [...bands].sort((a, b) => b.minCGPA - a.minCGPA);
  // A programme with no distinction rule has no extra condition on its top class.
  if (hd === null) return { band: sorted.find((b) => cgpa >= b.minCGPA) ?? null, highestDistinction: 'unknown' };
  const fypPoints = isCgpaGrade(hd.minFypGrade) ? GRADE_POINTS[hd.minFypGrade] : null;
  let highestDistinction: HighestDistinction = 'unknown';
  if (cgpa < hd.minCGPA) highestDistinction = 'no';
  else if (fyp && fyp.complete && fyp.average !== null && fypPoints !== null) highestDistinction = fyp.average >= fypPoints - 1e-9 ? 'yes' : 'no';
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
  /** Worst case only: AU of failed planned modules that the remaining FGO allowance takes over (they then count nowhere). */
  fgoAbsorbedAU?: number;
}

export interface Projection {
  /** From completed modules only. */
  current: Scenario;
  /** Completed modules plus planned ones that have an expected grade. */
  projected: Scenario;
  /** Planned modules without an expected grade all get the best grade (A, 5.00). */
  best: Scenario;
  /**
   * Planned modules without an expected grade all fail (F). The FGO allowance that is still free is used up first: it takes over as
   * many of those failed modules as fit (an F then counts nowhere), and whatever it cannot take stays as an F.
   */
  worst: Scenario;
  /** Planned letter-graded modules (AU) and how many of those have an expected grade. */
  plannedGradedAU: number;
  plannedWithExpectedAU: number;
  plannedWithoutExpectedAU: number;
}

const BEST: LetterGrade = 'A';
const WORST: LetterGrade = 'F';

/** Planned modules that will be letter-graded (so they will count toward CGPA). Each code counts once. */
function plannedLetterGraded(terms: readonly Term[]) {
  return selectCountable(terms).counted.filter((c) => c.state === 'planned' && c.module.gradingType === 'letter' && c.module.au > 0);
}

/** Every total (in half-AU steps) the items can make within `capacity` AU, and which items make it up. */
function reachable(items: { id: string; au: number }[], capacity: number): Map<number, string[]> {
  const cap = Math.max(0, Math.floor(capacity * 2 + 1e-9));
  const size = (au: number) => Math.round(au * 2);
  // reach[w] = the item list that makes exactly w half-AU, built one item at a time
  let reach = new Map<number, string[]>([[0, []]]);
  for (const it of items) {
    const next = new Map(reach);
    for (const [w, ids] of reach) {
      const nw = w + size(it.au);
      if (nw <= cap && !next.has(nw)) next.set(nw, [...ids, it.id]);
    }
    reach = next;
  }
  return reach;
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
  const hr = honoursRules(programme, settings);
  const bands = hr.bands;

  // Worst case: the free FGO allowance takes over as many failed planned modules as fit. FGO cannot be used on the
  // final year project or the internship. Each allowance and the total are kept to.
  const excluded = new Set(fgoExcludedCodes(programme, settings).map((c) => c.trim().toUpperCase()));
  const absorbed = new Set<string>();
  const usage = fgoUsage(terms, settings.fgo.allowances);
  const failing = planned.filter((c) => c.module.expectedGrade === undefined && !excluded.has(c.module.code.trim().toUpperCase()));
  const total = fgoTotal(usage, settings.fgo.totalCapAU);
  const totalUnits = total ? Math.max(0, Math.floor((total.capAU - total.usedAU) * 2 + 1e-9)) : Infinity;
  let combined = new Map<number, string[]>([[0, []]]);
  for (const u of usage) {
    const mine = failing
      .filter((c) => (u.allowance.types as readonly string[]).includes(c.module.type))
      .map((c) => ({ id: c.module.id, au: c.module.au }));
    const next = new Map<number, string[]>();
    for (const [w, ids] of combined) {
      for (const [w2, ids2] of reachable(mine, fgoFreeAU(u, total))) {
        if (w + w2 <= totalUnits && !next.has(w + w2)) next.set(w + w2, [...ids, ...ids2]);
      }
    }
    combined = next;
  }
  for (const id of combined.get(Math.max(...combined.keys())) ?? []) absorbed.add(id);
  const absorbedAU = planned.filter((c) => absorbed.has(c.module.id)).reduce((a, c) => a + c.module.au, 0);

  const build = (label: string, fill: LetterGrade | null): Scenario => {
    let points = base.points;
    let au = base.au;
    for (const c of planned) {
      if (fill === WORST && absorbed.has(c.module.id)) continue; // taken over by FGO: counts nowhere
      const grade = c.module.expectedGrade ?? fill ?? undefined;
      if (grade && isCgpaGrade(grade)) {
        points += GRADE_POINTS[grade] * c.module.au;
        au += c.module.au;
      }
    }
    const cgpa = cgpaOf({ points, au, completedAU: 0 });
    const fyp = fypGrade(terms, programme, fill ?? undefined, settings);
    return { label, cgpa, au, classification: classify(cgpa, bands, hr.highestDistinction, fyp), fypAverage: fyp.average, ...(fill === WORST ? { fgoAbsorbedAU: absorbedAU } : {}) };
  };

  const buildCurrent = (): Scenario => {
    const cgpa = cgpaOf(base);
    // only completed modules: planned FYP parts (and their expected grades) are left out
    const fyp = fypGrade(terms.map((t) => ({ ...t, modules: t.modules.filter((m) => m.status === 'completed') })), programme, undefined, settings);
    return { label: 'Completed modules only', cgpa, au: base.au, classification: classify(cgpa, bands, hr.highestDistinction, fyp), fypAverage: fyp.average };
  };

  const withExpected = planned.filter((c) => c.module.expectedGrade !== undefined);
  return {
    current: buildCurrent(),
    projected: build('With your expected grades', null),
    best: build('Best case (A for the rest)', BEST),
    worst: build('Worst case (F for the rest, FGO takes what it can)', WORST),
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
 * formula as the target-CGPA estimator: required = (target x (done + remaining) - points) / remaining, where the target is the
 * lowest CGPA that still rounds to the class minimum at 2 decimals (minimum - 0.005), because classes use the rounded CGPA.
 */
export function whatItTakes(terms: readonly Term[], bands: readonly HonoursBand[]): { remainingAU: number; current: number | null; rows: BandRequirement[] } {
  const base = currentStats(terms);
  const remainingAU = plannedLetterGraded(terms).reduce((a, c) => a + c.module.au, 0);
  const current = cgpaOf(base);
  const rows = [...bands]
    .sort((a, b) => b.minCGPA - a.minCGPA)
    .map((band): BandRequirement => {
      const now = current === null ? null : roundCgpa(current);
      const mode = now !== null && now >= band.minCGPA ? 'keep' : 'reach';
      const required = requiredAverage(base, band.minCGPA - 0.005, remainingAU);
      if (required === null) {
        // nothing left to grade: the CGPA is what it is
        return { band, mode, outcome: now !== null && now >= band.minCGPA ? 'secured' : 'impossible', required: null, grade: null };
      }
      if (required > 5 + 1e-9) return { band, mode, outcome: 'impossible', required, grade: null };
      if (required <= 0) return { band, mode, outcome: 'secured', required, grade: null };
      return { band, mode, outcome: 'needed', required, grade: gradeFor(required) };
    });
  return { remainingAU, current, rows };
}
