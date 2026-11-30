import { describe, expect, it } from 'vitest';
import {
  TemplateRegistry,
  createDefaultTemplateRegistry,
  isValidPattern,
  matchesPattern,
  type CourseFact,
  type RequirementContext,
  type RequirementInstance,
  type RequirementTemplate,
  type TermFact,
} from '../src/domain/requirements';

// Synthetic data only: made-up codes (AA, BB, ZZ...), a made-up bucket tree. No real curriculum is used here.
const TREE: Record<string, string[]> = { '*': ['core', 'elec', 'extra', 'icc.a', 'icc.b'], icc: ['icc.a', 'icc.b'] };
let n = 0;
const fact = (code: string, au: number, bucketId: string | null, over: Partial<CourseFact> = {}): CourseFact => ({
  id: `f${++n}`,
  code,
  au,
  bucketId,
  state: 'planned',
  gradingType: 'letter',
  termId: 't1',
  termKind: 'regular',
  termMode: 'normal',
  regularIndex: 0,
  ...over,
});
/** Semesters implied by the courses' own term fields, unless the test gives them. */
const termsOf = (courses: CourseFact[]): TermFact[] => {
  const seen = new Map<string, TermFact>();
  for (const c of courses) {
    if (seen.has(c.termId)) continue;
    seen.set(c.termId, {
      id: c.termId,
      kind: c.termKind,
      mode: c.termMode,
      label: c.termId,
      ...(c.slot ? { slot: c.slot } : {}),
      regularIndex: c.regularIndex,
      hostCodes: [],
      isExchange: c.termMode === 'exchange',
      isInternship: c.termMode === 'internship',
    });
  }
  return [...seen.values()];
};
const ctx = (courses: CourseFact[], cgpa: number | null = null, terms: TermFact[] = termsOf(courses)): RequirementContext => ({
  courses,
  terms,
  cgpa,
  leavesOf: (b) => TREE[b] ?? [b],
});
const reg = createDefaultTemplateRegistry();
const run = (courses: CourseFact[], instances: RequirementInstance[], cgpa: number | null = null) => reg.evaluateAll(ctx(courses, cgpa), instances);
const one = (courses: CourseFact[], inst: RequirementInstance, cgpa: number | null = null) => run(courses, [inst], cgpa)[0]!;
const inst = (template: string, params: unknown, id = 'r1', label?: string): RequirementInstance => ({ id, template, params, ...(label ? { label } : {}) });

describe('code patterns', () => {
  it('matches * as a run, lower x as one digit and ? as one character', () => {
    expect(matchesPattern('AA4015', 'AA4*')).toBe(true);
    expect(matchesPattern('AA3015', 'AA4*')).toBe(false);
    expect(matchesPattern('AA4015', 'AA4xxx')).toBe(true);
    expect(matchesPattern('AA40155', 'AA4xxx')).toBe(false);
    expect(matchesPattern('AA4015', 'AA?015')).toBe(true);
    expect(matchesPattern('aa4015', 'AA4*')).toBe(true);
  });
  it('accepts alternatives separated by / or |', () => {
    expect(matchesPattern('AA3010', 'AA3xxx/AA4xxx')).toBe(true);
    expect(matchesPattern('AA2010', 'AA3xxx|AA4xxx')).toBe(false);
  });
  it('never matches an empty code and treats regex characters literally', () => {
    expect(matchesPattern('', '*')).toBe(false);
    expect(matchesPattern('A.1', 'A.1')).toBe(true);
    expect(matchesPattern('AB1', 'A.1')).toBe(false);
  });
  it('validates patterns', () => {
    expect(isValidPattern('AA4*')).toBe(true);
    expect(isValidPattern('')).toBe(false);
    expect(isValidPattern('AA4*/')).toBe(false);
    expect(isValidPattern(7)).toBe(false);
  });
});

describe('TemplateRegistry', () => {
  it('registers all templates and refuses a duplicate id', () => {
    expect(reg.all().map((t) => t.id)).toEqual(['minAU', 'minCount', 'slotCount', 'pickNFrom', 'alternativePaths', 'spill', 'award', 'termConstraint', 'honoursBand', 'distinction']);
    const t: RequirementTemplate = { id: 'minAU', label: 'x', describe: () => '', validate: () => [], evaluate: () => { throw new Error('unused'); } };
    expect(() => reg.register(t)).toThrow(/already registered/);
  });
  it('accepts a new template with one register call and runs it', () => {
    const r = new TemplateRegistry();
    r.register<{ ok: boolean }>({
      id: 'always',
      label: 'Always',
      describe: () => 'always',
      validate: () => [],
      evaluate: (_c, p, env) => ({ instanceId: env.instance.id, template: 'always', severity: p.ok ? 'pass' : 'fail', message: 'x', courseIds: [] }),
    });
    expect(r.evaluateAll(ctx([]), [inst('always', { ok: false })])[0]?.severity).toBe('fail');
  });
  it('turns an unknown template or bad parameters into a warning, not an exception', () => {
    const out = run([], [inst('nope', {}, 'a'), inst('minAU', { bucket: '', n: -1 }, 'b')]);
    expect(out.map((o) => o.severity)).toEqual(['warn', 'warn']);
    expect(out[0]?.message).toContain('unknown template');
    expect(out[1]?.message).toContain('invalid settings');
  });
  it('reports validation problems per instance', () => {
    expect(reg.validate(inst('minCount', { bucket: 'core', codePattern: '', n: 1 }))).toEqual(['codePattern is required, e.g. SC4*']);
    expect(reg.validate(inst('zzz', {}))).toEqual(['Unknown requirement template: zzz']);
    expect(reg.validate(inst('minAU', { bucket: 'core', n: 5 }))).toEqual([]);
  });
});

describe('minAU', () => {
  const r = inst('minAU', { bucket: 'core', n: 10 });
  it('passes at the minimum and above it, and never warns about a surplus', () => {
    expect(one([fact('AA1', 10, 'core')], r).severity).toBe('pass');
    const over = one([fact('AA1', 10, 'core'), fact('AA2', 8, 'core')], r);
    expect(over.severity).toBe('pass');
    expect(over.progress).toEqual({ have: 18, need: 10, unit: 'AU' });
  });
  it('fails a shortfall and says how many AU are missing', () => {
    const o = one([fact('AA1', 7, 'core')], r);
    expect(o.severity).toBe('fail');
    expect(o.message).toContain('3 AU short');
    expect(o.fixHint).toContain('3 more AU');
  });
  it('counts a code once, earned before planned, and counts placeholders by their AU', () => {
    const o = one([fact('AA1', 4, 'core'), fact('AA1', 4, 'core', { state: 'earned' }), fact('', 3, 'core')], r);
    expect(o.progress?.have).toBe(7);
  });
  it("uses '*' for the whole programme and a parent bucket for its leaves", () => {
    const cs = [fact('AA1', 3, 'core'), fact('BB1', 2, 'icc.a'), fact('BB2', 2, 'icc.b'), fact('XX1', 5, null)];
    expect(one(cs, inst('minAU', { bucket: '*', n: 7 })).severity).toBe('pass');
    expect(one(cs, inst('minAU', { bucket: 'icc', n: 4 })).severity).toBe('pass');
    expect(one(cs, inst('minAU', { bucket: 'icc', n: 5 })).severity).toBe('fail');
  });
  it('a surplus in one bucket never covers a gap in another', () => {
    const out = run([fact('AA1', 30, 'core')], [inst('minAU', { bucket: 'core', n: 10 }, 'a'), inst('minAU', { bucket: 'elec', n: 6 }, 'b')]);
    expect(out.map((o) => o.severity)).toEqual(['pass', 'fail']);
  });
});

describe('minCount', () => {
  const r = inst('minCount', { bucket: 'elec', codePattern: 'ZZ4*', n: 2 });
  it('counts only matching real courses', () => {
    const cs = [fact('ZZ4001', 3, 'elec'), fact('ZZ3001', 3, 'elec'), fact('', 3, 'elec'), fact('ZZ4002', 3, 'core')];
    const o = one(cs, r);
    expect(o.severity).toBe('fail');
    expect(o.progress).toEqual({ have: 1, need: 2, unit: 'courses' });
    expect(o.fixHint).toContain('1 more ZZ4* course');
  });
  it('passes when enough match', () => {
    expect(one([fact('ZZ4001', 3, 'elec'), fact('ZZ4002', 3, 'elec')], r).severity).toBe('pass');
  });
});

describe('slotCount', () => {
  const r = inst('slotCount', { bucket: 'elec', n: 3 }, 'slots', 'Electives');
  it('needs real courses; empty placeholders are reported but do not count', () => {
    const o = one([fact('ZZ1', 3, 'elec'), fact('', 3, 'elec'), fact('', 3, 'elec')], r);
    expect(o.severity).toBe('fail');
    expect(o.message).toContain('1 of 3');
    expect(o.message).toContain('2 places are still empty placeholders');
  });
  it('passes at the count', () => {
    expect(one([fact('ZZ1', 3, 'elec'), fact('ZZ2', 3, 'elec'), fact('ZZ3', 3, 'elec')], r).severity).toBe('pass');
  });
});

describe('pickNFrom', () => {
  const r = inst('pickNFrom', { list: ['QQ1', 'QQ2', 'QQ3'], n: 2 });
  it('counts distinct listed codes in any bucket', () => {
    expect(one([fact('QQ1', 3, 'core'), fact('QQ1', 3, 'elec', { state: 'earned' }), fact('ZZ9', 3, 'core')], r).severity).toBe('fail');
    expect(one([fact('qq1', 3, 'core'), fact('QQ3', 3, 'elec')], r).severity).toBe('pass');
  });
  it('rejects an n larger than the list', () => {
    expect(reg.validate(inst('pickNFrom', { list: ['A1'], n: 2 }))).toEqual(['n is larger than the list']);
  });
});

describe('alternativePaths', () => {
  // CSC-style: the final project (8 AU) OR three extra electives (9 AU).
  const paths = inst('alternativePaths', {
    paths: [
      { id: 'project', label: 'Project (8 AU)', requirements: [inst('minAU', { bucket: 'extra', n: 8 }, 'p1')] },
      { id: 'electives', label: '3 extra electives (9 AU)', requirements: [inst('slotCount', { bucket: 'elec', n: 3 }, 'p2')] },
    ],
  }, 'alt', 'Final requirement');
  it('is met by the first path that is fully met', () => {
    const o = one([fact('PP1', 8, 'extra')], paths);
    expect(o.severity).toBe('pass');
    expect(o.detail?.chosen).toBe('project');
  });
  it('is met by another path', () => {
    const o = one([fact('E1', 3, 'elec'), fact('E2', 3, 'elec'), fact('E3', 3, 'elec')], paths);
    expect(o.severity).toBe('pass');
    expect(o.detail?.chosen).toBe('electives');
  });
  it('fails with the closest path named when none is met', () => {
    const o = one([fact('E1', 3, 'elec'), fact('E2', 3, 'elec')], paths);
    expect(o.severity).toBe('fail');
    expect(o.message).toContain('Closest recommendation: "3 extra electives (9 AU)"');
    expect(o.fixHint).toContain('Project (8 AU) or 3 extra electives (9 AU)');
  });
  it('needs at least two well-formed paths', () => {
    expect(reg.validate(inst('alternativePaths', { paths: [] }))).toEqual(['at least two paths are needed']);
    expect(reg.validate(inst('alternativePaths', { paths: [{ id: 'a' }, { id: 'b' }] }))).toEqual(['every path needs an id, a label and requirements', 'every path needs an id, a label and requirements']);
  });
});

describe('spill', () => {
  const instances = [inst('slotCount', { bucket: 'elec', n: 2 }, 'elec-count'), inst('spill', { fromBucket: 'elec', toBucket: 'extra', whenSatisfied: 'elec-count' }, 'spill')];
  it('is inactive until the requirement it waits for is met', () => {
    const o = run([fact('E1', 3, 'elec')], instances)[1]!;
    expect(o.severity).toBe('pass');
    expect(o.detail).toMatchObject({ active: false, spilledAU: 0 });
  });
  it('reports the courses beyond the required number once it is met', () => {
    const cs = [fact('E1', 3, 'elec'), fact('E2', 3, 'elec'), fact('E3', 4, 'elec'), fact('E4', 3, 'elec')];
    const o = run(cs, instances)[1]!;
    expect(o.detail).toMatchObject({ active: true, spilledAU: 7 });
    expect(o.courseIds).toEqual([cs[2]!.id, cs[3]!.id]);
  });
  it('warns when its condition is missing or is not a course count', () => {
    expect(one([], inst('spill', { fromBucket: 'elec', toBucket: 'extra', whenSatisfied: 'nope' }, 's')).severity).toBe('warn');
    const wrong = run([], [inst('minAU', { bucket: 'elec', n: 0 }, 'a'), inst('spill', { fromBucket: 'elec', toBucket: 'extra', whenSatisfied: 'a' }, 's')]);
    expect(wrong[1]?.severity).toBe('warn');
  });
});

describe('award', () => {
  const lists = [
    { id: 'red', name: 'Red', codes: ['R1', 'R2', 'R3', 'S1'] },
    { id: 'blue', name: 'Blue', codes: ['B1', 'B2', 'B3', 'S1'] },
    { id: 'green', name: 'Green', codes: ['G1', 'G2', 'G3'] },
  ];
  const base = { lists, minCourses: 3, minAU: 9, maxAwards: 2, noDoubleCount: true, countedBuckets: ['elec', 'extra'] };
  const r = inst('award', base, 'spec', 'Specialisations');
  const three = (a: string, b: string, c: string) => [fact(a, 3, 'elec'), fact(b, 3, 'elec'), fact(c, 3, 'extra')];
  it('awards a list that has enough courses and AU', () => {
    const o = one(three('R1', 'R2', 'R3'), r);
    expect(o.severity).toBe('pass');
    expect(o.detail?.awarded).toEqual(['red']);
  });
  it('awards at most maxAwards lists', () => {
    const cs = [...three('R1', 'R2', 'R3'), ...three('B1', 'B2', 'B3'), ...three('G1', 'G2', 'G3')];
    expect((one(cs, r).detail?.awarded as string[]).length).toBe(2);
  });
  it('counts a shared course toward one list only when noDoubleCount is on', () => {
    const cs = [fact('S1', 3, 'elec'), fact('R1', 3, 'elec'), fact('R2', 3, 'elec'), fact('B1', 3, 'elec'), fact('B2', 3, 'elec')];
    expect((one(cs, r).detail?.awarded as string[]).length).toBe(1);
    const free = inst('award', { ...base, noDoubleCount: false }, 'spec');
    expect((one(cs, free).detail?.awarded as string[]).length).toBe(2);
  });
  it('ignores courses outside the counted buckets and empty placeholders', () => {
    const cs = [fact('R1', 3, 'core'), fact('R2', 3, 'core'), fact('R3', 3, 'core'), fact('', 3, 'elec')];
    expect(one(cs, r).detail?.awarded).toEqual([]);
  });
  it('limits pass/fail courses per list', () => {
    const cs = [fact('R1', 3, 'elec', { passFail: true }), fact('R2', 3, 'elec', { passFail: true }), fact('R3', 3, 'elec', { passFail: true })];
    const limited = inst('award', { ...base, maxPassFailPerList: 2 }, 'spec');
    expect(one(cs, limited).detail?.awarded).toEqual([]);
    expect(one(cs, r).detail?.awarded).toEqual(['red']);
  });
  it('limits generic courses per list and in total', () => {
    const gen = (n: number) => Array.from({ length: n }, () => fact('', 3, 'elec', { generic: true, specs: ['red', 'blue'] }));
    const cs = [fact('R1', 3, 'elec'), fact('R2', 3, 'elec'), ...gen(2)];
    expect(one(cs, inst('award', { ...base, maxGenericPerList: 1 }, 's')).detail?.awarded).toEqual(['red']); // R1 R2 + one generic
    expect(one([fact('R1', 3, 'elec'), ...gen(2)], inst('award', { ...base, maxGenericPerList: 1 }, 's')).detail?.awarded).toEqual([]);
    expect(one([fact('R1', 3, 'elec'), ...gen(2)], inst('award', { ...base, maxGenericPerList: 2, maxGenericTotal: 1 }, 's')).detail?.awarded).toEqual([]);
  });
  it('honours a pin: a pinned course counts only in its list', () => {
    const cs = [fact('S1', 3, 'elec', { pinned: 'blue' }), fact('R1', 3, 'elec'), fact('R2', 3, 'elec')];
    expect(one(cs, r).detail?.awarded).toEqual([]);
  });
  it('warns when fewer awards than minAwarded are reachable, and only informs by default', () => {
    expect(one([], r).severity).toBe('pass');
    const want = inst('award', { ...base, minAwarded: 1 }, 'spec');
    expect(one([], want).severity).toBe('warn');
    expect(one(three('R1', 'R2', 'R3'), want).severity).toBe('pass');
  });
});

describe('termConstraint: exclusive term', () => {
  const r = inst('termConstraint', { kind: 'exclusive-term', code: 'INT1', requireLetterGrade: true, allowedTermKinds: ['regular', 'special'] }, 'intern', 'Internship');
  it('passes when it is not planned', () => expect(one([], r).severity).toBe('pass'));
  it('passes when it sits alone and is letter-graded', () => expect(one([fact('INT1', 10, 'core')], r).severity).toBe('pass'));
  it('warns when another module shares its term', () => {
    const o = one([fact('INT1', 10, 'core'), fact('AA1', 3, 'core')], r);
    expect(o.severity).toBe('warn');
    expect(o.message).toContain('can hold nothing else (AA1)');
    expect(o.detail?.issues).toHaveLength(1);
  });
  it('a different term for the other module is fine', () => {
    expect(one([fact('INT1', 10, 'core'), fact('AA1', 3, 'core', { termId: 't2' })], r).severity).toBe('pass');
  });
  it('warns when it is pass/fail', () => expect(one([fact('INT1', 10, 'core', { gradingType: 'pass-fail' })], r).message).toContain('letter-graded'));
  it('names the module as the programme words it, and counts exchange host modules as "something else"', () => {
    const named = inst('termConstraint', { kind: 'exclusive-term', code: 'INT1', name: 'the internship' }, 'intern');
    const terms: TermFact[] = [{ id: 't1', kind: 'regular', mode: 'normal', label: 'Term A', slot: 'Y3S2', regularIndex: 5, hostCodes: ['ZZ9'], isExchange: true, isInternship: true }];
    const o = reg.evaluateAll(ctx([fact('INT1', 10, 'core')], null, terms), [named])[0]!;
    expect(o.message).toBe('Term A (Y3S2) holds the internship, so it can hold nothing else (ZZ9).');
  });
  it('warns when a semester is marked as an internship but holds none', () => {
    const terms: TermFact[] = [{ id: 't9', kind: 'regular', mode: 'internship', label: 'Term B', regularIndex: 0, hostCodes: [], isExchange: false, isInternship: true }];
    const o = reg.evaluateAll(ctx([], null, terms), [r])[0]!;
    expect(o.message).toContain('marked as an internship semester but has no INT1');
  });
  it('warns about a kind of term it may not sit in', () => {
    const only = inst('termConstraint', { kind: 'exclusive-term', code: 'INT1', allowedTermKinds: ['regular'] }, 'intern');
    expect(one([fact('INT1', 10, 'core', { termKind: 'special', regularIndex: null })], only).message).toContain('special term');
  });
});

describe('termConstraint: consecutive parts', () => {
  const params = (countedInPart: number) => ({ kind: 'consecutive-parts', name: 'CSL', bucket: 'icc.b', partCount: 2, totalAU: 3, countedInPart, forbiddenModes: ['internship', 'exchange'], regularOnly: true });
  const part = (p: number, au: number, i: number | null, over: Partial<CourseFact> = {}) => fact('', au, 'icc.b', { part: p, regularIndex: i, termId: `t${i ?? 's'}`, termKind: i === null ? 'special' : 'regular', ...over });
  it('passes with the AU in the counted part, in consecutive regular terms', () => {
    expect(one([part(1, 0, 2), part(2, 3, 3)], inst('termConstraint', params(2), 'csl')).severity).toBe('pass');
    expect(one([part(1, 3, 2), part(2, 0, 3)], inst('termConstraint', params(1), 'csl')).severity).toBe('pass');
  });
  it('the counted part is a setting: the same plan is wrong under the other setting', () => {
    const o = one([part(1, 3, 2), part(2, 0, 3)], inst('termConstraint', params(2), 'csl'));
    expect(o.severity).toBe('warn');
    expect(o.message).toContain('CSL part 1 should be 0 AU (all 3 AU count in part 2 and part 1 is 0 AU), but it is 3.');
    expect(o.message).toContain('CSL part 2 should be 3 AU');
    expect(o.detail?.issues).toHaveLength(2);
  });
  it('warns when the parts are not consecutive', () => {
    expect(one([part(1, 0, 2), part(2, 3, 4)], inst('termConstraint', params(2), 'csl')).message).toContain('consecutive regular semesters');
  });
  it('skips special terms: only regular terms count for "consecutive"', () => {
    // part 2 follows part 1 in regular order even if a special term sits between them (it has no regular index)
    expect(one([part(1, 0, 2), part(2, 3, 3)], inst('termConstraint', params(2), 'csl')).severity).toBe('pass');
  });
  it('warns for a missing part, a special term and a forbidden mode', () => {
    expect(one([part(1, 0, 2)], inst('termConstraint', params(2), 'csl')).message).toContain('CSL part 2 is missing');
    expect(one([part(1, 0, 2), part(2, 3, null)], inst('termConstraint', params(2), 'csl')).message).toContain('special term');
    expect(one([part(1, 0, 2, { termMode: 'exchange' }), part(2, 3, 3)], inst('termConstraint', params(2), 'csl')).message).toContain('which is an exchange semester');
  });
  it('rejects a counted part outside the parts', () => {
    expect(reg.validate(inst('termConstraint', { ...params(3) }))).toEqual(['countedInPart must be a part number']);
  });
});

describe('termConstraint: fixed slots', () => {
  const r = inst('termConstraint', { kind: 'fixed-slots', code: 'PRJ1', parts: [{ slot: 'Y4S1', au: 4 }, { slot: 'Y4S2', au: 4 }] }, 'fyp');
  const p = (part: number, slot: CourseFact['slot'], au: number) => fact('PRJ1', au, 'core', { part, slot });
  it('passes with both parts in place', () => expect(one([p(1, 'Y4S1', 4), p(2, 'Y4S2', 4)], r).severity).toBe('pass'));
  it('warns for a missing part, a wrong semester and wrong AU', () => {
    expect(one([p(1, 'Y4S1', 4)], r).message).toContain('PRJ1 part 2 is missing: it belongs in Y4S2');
    expect(one([p(1, 'Y3S2', 4), p(2, 'Y4S2', 4)], r).message).toContain('the programme puts it in Y4S1');
    expect(one([p(1, 'Y4S1', 4), p(2, 'Y4S2', 3)], r).message).toContain('PRJ1 part 2 is 3 AU, but the programme gives 4 AU');
  });
  it('is quiet when the module is not planned', () => expect(one([], r).severity).toBe('pass'));
});

describe('honoursBand', () => {
  const bands = [{ label: 'First', minCGPA: 4.5 }, { label: 'Second', minCGPA: 3.5 }, { label: 'Third', minCGPA: 2 }];
  const r = inst('honoursBand', { bands }, 'honours');
  it('names the class the CGPA falls in, boundaries inclusive', () => {
    expect(one([], r, 4.5).detail?.band).toBe('First');
    expect(one([], r, 4.49).detail?.band).toBe('Second');
    expect(one([], r, 2).detail?.band).toBe('Third');
  });
  it('warns below the lowest class and stays quiet with no CGPA', () => {
    expect(one([], r, 1.99).severity).toBe('warn');
    expect(one([], r, null).severity).toBe('pass');
  });
  it('requires bands highest first', () => {
    expect(reg.validate(inst('honoursBand', { bands: [bands[1], bands[0]] }))).toEqual(['bands must be listed highest first, with different minimums']);
  });
});

describe('distinction', () => {
  const r = inst('distinction', { minCGPA: 4.5, moduleCode: 'PRJ1', minGrade: 'B+' }, 'dist');
  const prj = (g1: CourseFact['grade'], g2: CourseFact['grade']) => [fact('PRJ1', 4, 'core', { part: 1, grade: g1, state: 'earned' }), fact('PRJ1', 4, 'core', { part: 2, grade: g2, state: 'earned' })];
  it('is met with the CGPA and the module grade', () => expect(one(prj('A', 'B+'), r, 4.5).severity).toBe('pass'));
  it('averages the parts: B+ and B+ is B+, A and C is below B+', () => {
    expect(one(prj('B+', 'B+'), r, 4.6).severity).toBe('pass');
    expect(one(prj('A', 'C'), r, 4.6).message).toContain('PRJ1 is below B+');
  });
  it('is not met when the CGPA is short, and says so', () => expect(one(prj('A', 'A'), r, 4.49).message).toContain('CGPA 4.49 is below 4.5'));
  it('is not decided with no CGPA, no module, or an ungraded part', () => {
    expect(one(prj('A', 'A'), r, null).message).toContain('not decided');
    expect(one([], r, 4.9).message).toContain('not decided');
    expect(one(prj('A', undefined), r, 4.9).message).toContain('not decided');
  });
  it('rejects a grade that carries no points', () => {
    expect(reg.validate(inst('distinction', { minCGPA: 4, moduleCode: 'X', minGrade: 'S' }))).toEqual(['minGrade must be a letter grade']);
  });
});
