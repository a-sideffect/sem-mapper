import type { LetterGrade } from '../model';

/** NTU letter-grade -> grade point. Only these grades count toward CGPA. (Identical to the gpa mapper app.) */
export const GRADE_POINTS: Readonly<Record<LetterGrade, number>> = {
  'A+': 5.0,
  A: 5.0,
  'A-': 4.5,
  'B+': 4.0,
  B: 3.5,
  'B-': 3.0,
  'C+': 2.5,
  C: 2.0,
  'D+': 1.5,
  D: 1.0,
  F: 0.0,
};

/** True for the 11 letter grades; S/U/Pass/Fail/LOA/MC/Exempted carry no grade points. */
export function isCgpaGrade(grade: unknown): grade is LetterGrade {
  return typeof grade === 'string' && Object.prototype.hasOwnProperty.call(GRADE_POINTS, grade);
}
