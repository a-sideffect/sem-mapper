import { describe, expect, it } from 'vitest';
import { ALL_GRADES, LETTER_GRADES, SPECIAL_GRADES, isGrade } from '../src/domain/model/grade';
import { isModuleType } from '../src/domain/model/module';

describe('grade vocabulary (identical to gpa mapper)', () => {
  it('has the 11 letter grades and the 7 special grades', () => {
    expect([...LETTER_GRADES]).toEqual(['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D+', 'D', 'F']);
    expect([...SPECIAL_GRADES]).toEqual(['S', 'U', 'Pass', 'Fail', 'LOA', 'MC', 'Exempted']);
    expect(ALL_GRADES).toHaveLength(18);
  });

  it('recognises grades exactly and nothing else', () => {
    for (const g of ALL_GRADES) expect(isGrade(g)).toBe(true);
    for (const bad of ['a', 'A++', '', 'CU', 'EX', null, undefined, 4, {}]) expect(isGrade(bad)).toBe(false);
  });

  it('recognises module types exactly', () => {
    for (const t of ['Core', 'MPE', 'ICC', 'BDE', 'General']) expect(isModuleType(t)).toBe(true);
    for (const bad of ['core', 'Elective', '', null]) expect(isModuleType(bad)).toBe(false);
  });
});
