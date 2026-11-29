import {
  MODULE_TYPES,
  isGrade,
  type Grade,
  type GradingType,
  type ModuleDef,
  type ModuleStatus,
  type ModuleType,
  type Offering,
  type PlanModule,
} from '../model';

/** What the add / edit form collects for a module placed in a term. */
export interface ModuleInput {
  code: string;
  title: string;
  au: number;
  type: ModuleType;
  gradingType: GradingType;
  status: ModuleStatus;
  /** Actual grade, for a completed module. '' = none. */
  grade?: Grade | '';
  /** Hypothetical grade, for a planned module. '' = none. */
  expectedGrade?: Grade | '';
  part?: number;
}

/** Grades a pass/fail module may carry. Letter-graded modules may carry anything except Pass and Fail. */
const NEUTRAL_GRADES: readonly Grade[] = ['LOA', 'MC', 'Exempted'];

export function gradeFitsGradingType(grade: Grade, gradingType: GradingType): boolean {
  if (gradingType === 'pass-fail') return grade === 'Pass' || grade === 'Fail' || NEUTRAL_GRADES.includes(grade);
  return grade !== 'Pass' && grade !== 'Fail';
}

/**
 * Problems with a module form, in words. Empty = fine. Same basic checks as the gpa mapper (a code, AU above 0), plus the
 * planned/completed rules: a completed module needs its grade, and a grade must suit the grading type.
 * `allowBlankCode` is for placeholder slots ("MPE slot") that the student has not filled yet.
 */
export function validateModuleInput(input: ModuleInput, opts: { allowBlankCode?: boolean } = {}): string[] {
  const problems: string[] = [];
  if (!input.code.trim() && !opts.allowBlankCode) problems.push('Enter a module code.');
  const zeroOk = input.part !== undefined && input.part > 1;
  if (!Number.isFinite(input.au) || input.au < 0 || (input.au === 0 && !zeroOk)) problems.push('Enter an AU value above 0.');
  if (!(MODULE_TYPES as readonly string[]).includes(input.type)) problems.push('Choose a category.');
  if (input.part !== undefined && (!Number.isInteger(input.part) || input.part < 1)) problems.push('The part number must be 1 or more.');
  const grade = input.grade ?? '';
  const expected = input.expectedGrade ?? '';
  if (input.status === 'completed') {
    if (grade === '') problems.push('A completed module needs its grade.');
    else if (!isGrade(grade)) problems.push(`"${grade}" is not a recognised grade.`);
    else if (!gradeFitsGradingType(grade, input.gradingType)) {
      problems.push(input.gradingType === 'pass-fail' ? 'A pass/fail module can only be Pass or Fail.' : 'Pass and Fail are for pass/fail modules; pick a letter grade, or change the grading type.');
    }
  } else if (expected !== '') {
    if (!isGrade(expected)) problems.push(`"${expected}" is not a recognised grade.`);
    else if (!gradeFitsGradingType(expected, input.gradingType)) {
      problems.push(input.gradingType === 'pass-fail' ? 'A pass/fail module can only be expected to Pass or Fail.' : 'Pass and Fail are for pass/fail modules; pick a letter grade, or change the grading type.');
    }
  }
  return problems;
}

/** Builds the stored module from a valid form. Codes are stored upper-case and trimmed. */
export function buildModule(id: string, input: ModuleInput, previous?: PlanModule): PlanModule {
  const mod: PlanModule = {
    id,
    code: input.code.trim().toUpperCase(),
    title: input.title.trim(),
    au: input.au,
    type: input.type,
    gradingType: input.gradingType,
    status: input.status,
  };
  if (input.status === 'completed' && input.grade) mod.grade = input.grade;
  if (input.status === 'planned' && input.expectedGrade) mod.expectedGrade = input.expectedGrade;
  if (input.part !== undefined) mod.part = input.part;
  // A type that was only assumed on import stays flagged until the student picks a real one.
  if (previous?.typeAssumed && input.type === 'General') mod.typeAssumed = true;
  return mod;
}

/** The form values for an existing module. */
export function inputFromModule(m: PlanModule): ModuleInput {
  return {
    code: m.code,
    title: m.title,
    au: m.au,
    type: m.type,
    gradingType: m.gradingType,
    status: m.status,
    grade: m.grade ?? '',
    expectedGrade: m.expectedGrade ?? '',
    ...(m.part !== undefined ? { part: m.part } : {}),
  };
}

/** Thousands digit of a code such as SC4015 (4), or null when the code has no such digit. */
export function levelOfCode(code: string): number | null {
  const m = /^[A-Z]{2}(\d)\d{3}$/.exec(code.trim().toUpperCase());
  return m ? Number(m[1]) : null;
}

/** What the manual-entry form adds to the catalogue, beyond the module itself. */
export interface ManualDefInput {
  offering: Offering;
  /** Prerequisite text as written; '' = none. Read by the prerequisite engine in Phase 4. */
  prereq: string;
}

/** A catalogue entry for a module typed in by hand. */
export function manualDefFrom(input: ModuleInput, extra: ManualDefInput): ModuleDef {
  const code = input.code.trim().toUpperCase();
  return {
    code,
    title: input.title.trim(),
    au: input.au,
    type: input.type,
    bucketId: null,
    sheetType: null,
    level: levelOfCode(code),
    offering: { ...extra.offering },
    prereq: { raw: extra.prereq.replace(/\s+/g, ' ').trim() },
    mpeList: false,
    specialisations: [],
    source: 'manual',
  };
}
