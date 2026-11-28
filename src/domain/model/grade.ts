// Grade vocabulary, kept identical to the gpa mapper app.
// Grade POINTS and CGPA maths are ported in Phase 2; this file is only the vocabulary.

/** Letter grades that carry grade points and count toward CGPA. */
export const LETTER_GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D+', 'D', 'F'] as const;

/**
 * Grades that never carry grade points.
 *  S, U       FGO result (Satisfactory / Unsatisfactory)
 *  Pass, Fail module that is inherently pass/fail graded (e.g. exchange)
 *  LOA, MC, Exempted  no points and no AU assumed
 */
export const SPECIAL_GRADES = ['S', 'U', 'Pass', 'Fail', 'LOA', 'MC', 'Exempted'] as const;

export const ALL_GRADES = [...LETTER_GRADES, ...SPECIAL_GRADES] as const;

export type LetterGrade = (typeof LETTER_GRADES)[number];
export type SpecialGrade = (typeof SPECIAL_GRADES)[number];
export type Grade = (typeof ALL_GRADES)[number];

export function isGrade(value: unknown): value is Grade {
  return typeof value === 'string' && (ALL_GRADES as readonly string[]).includes(value);
}
