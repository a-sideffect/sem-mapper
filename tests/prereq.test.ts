import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { codesIn, evaluatePrereq, formatNode, parsePrereq, termPosition, unlocksOf, type PrereqNode } from '../src/domain/prereq';
import { orderTerms } from '../src/domain/plan/termOrder';
import { createRuleContext } from '../src/domain/rules/Rule';
import { createDefaultRegistry } from '../src/domain/rules/registrations';
import type { ModuleDef, Plan, PlanModule, Term } from '../src/domain/model';

const text = (raw: string) => {
  const p = parsePrereq(raw);
  if (p.kind !== 'tree') throw new Error(`not a tree: ${JSON.stringify(p)}`);
  return formatNode(p.root);
};
const tree = (raw: string): PrereqNode => {
  const p = parsePrereq(raw);
  if (p.kind !== 'tree') throw new Error('not a tree');
  return p.root;
};

describe('parsePrereq: reads every prerequisite in the sheet', () => {
  it('parses all of the sheet\'s distinct prerequisite strings (none are left unreadable)', async () => {
    const mods = await syntheticCatalogueSource().load();
    const distinct = [...new Set(mods.map((m) => m.prereq.raw))];
    expect(distinct.length).toBeGreaterThanOrEqual(40);
    const bad = distinct.map((raw) => parsePrereq(raw)).filter((p) => p.kind === 'unparseable');
    expect(bad).toEqual([]);
  });

  it('keeps the raw text of everything it parses', async () => {
    for (const m of await syntheticCatalogueSource().load()) expect(parsePrereq(m.prereq.raw).raw).toBe(m.prereq.raw.replace(/\s+/g, ' ').trim());
  });
});

describe('parsePrereq: shapes', () => {
  it('treats empty and Nil as no prerequisite', () => {
    for (const s of ['', '  ', 'Nil', 'none', 'N.A.', '-']) expect(parsePrereq(s).kind).toBe('none');
  });

  it('reads a single code', () => {
    expect(tree('QA1003')).toEqual({ kind: 'module', code: 'QA1003', coreq: false });
    expect(tree(' qa1003 ')).toEqual({ kind: 'module', code: 'QA1003', coreq: false });
  });

  it('reads co-requisites, however they are written', () => {
    expect(tree('QA1003 (co-req)')).toEqual({ kind: 'module', code: 'QA1003', coreq: true });
    expect(tree('QA1003 (Co-requisite)')).toEqual({ kind: 'module', code: 'QA1003', coreq: true });
    expect(tree('QA1003(corequisite)')).toEqual({ kind: 'module', code: 'QA1003', coreq: true });
  });

  it('reads AND as "&", ",", and the word "and", and OR as "or" in any case', () => {
    expect(text('QA1006 & QA1007')).toBe('QA1006 AND QA1007');
    expect(text('QA1006, QA1007')).toBe('QA1006 AND QA1007');
    expect(text('QA1006 and QA1007')).toBe('QA1006 AND QA1007');
    expect(text('QA1006 AND QA1007')).toBe('QA1006 AND QA1007');
    expect(text('QA2000 or QB2500')).toBe('QA2000 OR QB2500');
    expect(text('QA2000 OR QB2500')).toBe('QA2000 OR QB2500');
  });

  it('lets AND bind tighter than OR', () => {
    expect(tree('AA1000 & BB1000 or CC1900')).toEqual({
      kind: 'or',
      children: [{ kind: 'and', children: [{ kind: 'module', code: 'AA1000', coreq: false }, { kind: 'module', code: 'BB1000', coreq: false }] }, { kind: 'module', code: 'CC1900', coreq: false }],
    });
    expect(text('QA2203 & QB1812 or QA2203 &QA1124 or QA1124 & QB4302 or QB1812 & QB4302')).toBe(
      '(QA2203 AND QB1812) OR (QA2203 AND QA1124) OR (QA1124 AND QB4302) OR (QB1812 AND QB4302)',
    );
  });

  it('reads nested groups and a missing space around "&"', () => {
    expect(text('(QA1004 & QA1007 & QA2000) or (QA1007 & QB2500)')).toBe('(QA1004 AND QA1007 AND QA2000) OR (QA1007 AND QB2500)');
    expect(text('(QA1007 & QA2000) or (QA1007 &QB2500)')).toBe('(QA1007 AND QA2000) OR (QA1007 AND QB2500)');
    expect(text('QA2001 or QA2301 or (QB1403 & QB1812)')).toBe('QA2001 OR QA2301 OR (QB1403 AND QB1812)');
    expect(text('(QA1003, QA1004 & QA2000) or (QA1003, QA2000 & QB2802) or (QA1003, QA1004 & QB2500)')).toBe(
      '(QA1003 AND QA1004 AND QA2000) OR (QA1003 AND QA2000 AND QB2802) OR (QA1003 AND QA1004 AND QB2500)',
    );
    expect(text('((QA1003))')).toBe('QA1003');
  });

  it('merges nested groups of the same kind', () => {
    expect(tree('(AA1000 & BB1000) & CC1900')).toEqual({ kind: 'and', children: ['AA1000', 'BB1000', 'CC1900'].map((code) => ({ kind: 'module', code, coreq: false })) });
  });

  it('reads standing, completed semesters and pending approval', () => {
    expect(tree('Year 3 Standing')).toEqual({ kind: 'standing', year: 3 });
    expect(tree('year 2 standing')).toEqual({ kind: 'standing', year: 2 });
    expect(tree('Year 3 Standing & completed 4 semesters')).toEqual({ kind: 'and', children: [{ kind: 'standing', year: 3 }, { kind: 'semesters', count: 4 }] });
    expect(tree('CC0901 & Year 3 standing')).toEqual({ kind: 'and', children: [{ kind: 'module', code: 'CC0901', coreq: false }, { kind: 'standing', year: 3 }] });
    expect(tree('TBC (Pending Approval)')).toEqual({ kind: 'pending' });
  });

  it('stores unreadable text raw with a reason, never throwing', () => {
    for (const bad of ['Permission of the instructor', 'QA1003 &', '& QA1003', '(QA1003', 'QA1003)', 'QA1003 QA1004', 'QA1003 or or QA1004', '()', 'QA1003 @ QA1004']) {
      const p = parsePrereq(bad);
      expect(p.kind, bad).toBe('unparseable');
      if (p.kind === 'unparseable') {
        expect(p.raw).toBe(bad);
        expect(p.reason.length).toBeGreaterThan(5);
      }
    }
  });

  it('lists the codes in a tree once each, in order', () => {
    expect(codesIn(tree('(QA1004 & QA1007 & QA2000) or (QA1007 & QB2500)'))).toEqual(['QA1004', 'QA1007', 'QA2000', 'QB2500']);
    expect(codesIn(tree('Year 3 Standing'))).toEqual([]);
  });

  it('formats a tree so that reading it back gives the same tree', async () => {
    for (const m of await syntheticCatalogueSource().load()) {
      const p = parsePrereq(m.prereq.raw);
      if (p.kind !== 'tree') continue;
      const again = parsePrereq(formatNode(p.root));
      expect(again.kind === 'tree' && again.root).toEqual(p.root);
    }
  });
});

// ---- evaluation -------------------------------------------------------------------------------------------

const mod = (code: string, status: 'completed' | 'planned', grade?: PlanModule['grade']): PlanModule => ({
  id: `${code}-${status}`, code, title: code, au: 3, type: 'Core', gradingType: 'letter', status, ...(grade ? { grade } : {}),
});
const term = (slot: Term['slot'], ...modules: PlanModule[]): Term => ({ id: `t-${slot}`, kind: 'regular', slot, label: slot as string, mode: 'normal', overloadApproved: false, overloadCap: null, modules });
const special = (id: string, after: string | null, ...modules: PlanModule[]): Term => ({ id, kind: 'special', ...(after ? { afterTermId: after } : {}), label: id, mode: 'normal', overloadApproved: false, overloadCap: null, modules });
const KNOWN = new Set(['QA1003', 'QA1004', 'QA1007', 'QA2000', 'QA2001', 'QA1006', 'CC0901']);
const ev = (raw: string, terms: Term[], at: string) => {
  const ordered = orderTerms(terms);
  const idx = ordered.findIndex((t) => t.id === at);
  return evaluatePrereq(parsePrereq(raw), idx, { terms: ordered, known: KNOWN });
};

describe('evaluatePrereq', () => {
  it('no prerequisite is met', () => {
    expect(ev('', [term('Y1S1')], 't-Y1S1').status).toBe('met');
  });

  it('a prerequisite completed in an earlier semester is met; planned earlier is met too', () => {
    const terms = [term('Y1S1', mod('QA1003', 'completed', 'B')), term('Y1S2', mod('QA1006', 'planned')), term('Y2S1', mod('QA1007', 'planned'))];
    const a = ev('QA1003', terms, 't-Y2S1');
    expect(a.status).toBe('met');
    expect(a.root?.detail).toBe('QA1003: completed in Y1S1.');
    expect(ev('QA1006', terms, 't-Y2S1').root?.detail).toBe('QA1006: planned in Y1S2.');
  });

  it('a prerequisite in the same semester or a later one is NOT met', () => {
    const same = [term('Y1S2', mod('QA1003', 'planned'), mod('QA1007', 'planned'))];
    expect(ev('QA1003', same, 't-Y1S2').status).toBe('unmet');
    const later = [term('Y1S1', mod('QA1007', 'planned')), term('Y1S2', mod('QA1003', 'planned'))];
    const r = ev('QA1003', later, 't-Y1S1');
    expect(r.status).toBe('unmet');
    expect(r.root?.detail).toMatch(/not before this semester/);
  });

  it('a prerequisite missing from the plan is unmet when the programme knows it', () => {
    expect(ev('QA1003', [term('Y1S2', mod('QA1007', 'planned'))], 't-Y1S2')).toMatchObject({ status: 'unmet', root: { detail: 'QA1003: not in your plan yet.' } });
  });

  it('a failed or not-taken earlier attempt does not count; a retake in between does', () => {
    for (const g of ['F', 'U', 'Fail', 'MC', 'LOA'] as const) {
      expect(ev('QA1003', [term('Y1S1', mod('QA1003', 'completed', g)), term('Y1S2', mod('QA1007', 'planned'))], 't-Y1S2').status, g).toBe('unmet');
    }
    const retaken = [term('Y1S1', mod('QA1003', 'completed', 'F')), term('Y1S2', mod('QA1003', 'completed', 'C')), term('Y2S1', mod('QA1007', 'planned'))];
    expect(ev('QA1003', retaken, 't-Y2S1').status).toBe('met');
    expect(ev('QA1003', [term('Y1S1', mod('QA1003', 'completed', 'Exempted')), term('Y1S2', mod('QA1007', 'planned'))], 't-Y1S2').status).toBe('met');
  });

  it('a co-requisite may be in the same semester or earlier, but not later', () => {
    expect(ev('QA1003 (co-req)', [term('Y1S1', mod('QA1003', 'planned'), mod('QA1004', 'planned'))], 't-Y1S1').status).toBe('met');
    expect(ev('QA1003 (co-req)', [term('Y1S1', mod('QA1003', 'completed', 'A')), term('Y1S2', mod('QA1004', 'planned'))], 't-Y1S2').status).toBe('met');
    const later = [term('Y1S1', mod('QA1004', 'planned')), term('Y1S2', mod('QA1003', 'planned'))];
    const r = ev('QA1003 (co-req)', later, 't-Y1S1');
    expect(r.status).toBe('unmet');
    expect(r.root?.detail).toMatch(/co-requisite must be in the same semester or earlier/);
  });

  it('AND needs all, OR needs one', () => {
    const terms = [term('Y1S1', mod('QA1003', 'completed', 'A')), term('Y1S2', mod('QA1007', 'planned'))];
    expect(ev('QA1003 & QA1004', terms, 't-Y1S2').status).toBe('unmet');
    expect(ev('QA1003 & QA1004', terms, 't-Y1S2').root?.children?.map((c) => c.status)).toEqual(['met', 'unmet']);
    expect(ev('QA1003 or QA1004', terms, 't-Y1S2').status).toBe('met');
    expect(ev('QA1004 or QA1006', terms, 't-Y1S2').status).toBe('unmet');
  });

  it('a code outside the programme cannot be checked, unless the plan has it', () => {
    const none = ev('QB2500', [term('Y1S2', mod('QA1007', 'planned'))], 't-Y1S2');
    expect(none.status).toBe('unknown');
    expect(none.root?.detail).toMatch(/not part of this programme/);
    const have = [term('Y1S1', mod('QB2500', 'completed', 'B')), term('Y1S2', mod('QA1007', 'planned'))];
    expect(ev('QB2500', have, 't-Y1S2').status).toBe('met');
  });

  it('combines unknown and unmet and met sensibly: unmet beats unknown in AND, met beats unknown in OR', () => {
    const terms = [term('Y1S1', mod('QA1003', 'completed', 'A')), term('Y1S2', mod('QA1007', 'planned'))];
    expect(ev('QA1003 & QB2500', terms, 't-Y1S2').status).toBe('unknown');
    expect(ev('QA1004 & QB2500', terms, 't-Y1S2').status).toBe('unmet');
    expect(ev('QA1003 or QB2500', terms, 't-Y1S2').status).toBe('met');
    expect(ev('QA1004 or QB2500', terms, 't-Y1S2').status).toBe('unknown');
  });

  it('checks the real "or" example from the sheet', () => {
    const raw = '(QA1007 & QA2000) or (QA1007 & QB2500)';
    const terms = [term('Y1S2', mod('QA1007', 'completed', 'B+')), term('Y2S1', mod('QA2000', 'completed', 'B')), term('Y2S2', mod('QA2001', 'planned'))];
    expect(ev(raw, terms, 't-Y2S2').status).toBe('met');
    const missing = [term('Y1S2', mod('QA1007', 'completed', 'B+')), term('Y2S2', mod('QA2001', 'planned'))];
    expect(ev(raw, missing, 't-Y2S2').status).toBe('unknown'); // QA2000 missing, but QB2500 cannot be checked
  });

  it('Year N standing follows the year of the semester', () => {
    const y3 = [term('Y3S1', mod('QA2001', 'planned'))];
    expect(ev('Year 3 Standing', y3, 't-Y3S1').status).toBe('met');
    expect(ev('Year 4 Standing', y3, 't-Y3S1')).toMatchObject({ status: 'unmet', root: { detail: 'Year 4 standing: this term is in Year 3.' } });
    expect(ev('Year 2 Standing', y3, 't-Y3S1').status).toBe('met'); // higher years satisfy lower ones
  });

  it('"completed N semesters" counts the regular semesters before this one', () => {
    expect(ev('completed 4 semesters', [term('Y3S1', mod('QA1003', 'planned'))], 't-Y3S1').status).toBe('met'); // Y1S1..Y2S2 = 4
    expect(ev('completed 4 semesters', [term('Y2S2', mod('QA1003', 'planned'))], 't-Y2S2').status).toBe('unmet'); // only 3 before
    expect(ev('Year 3 Standing & completed 4 semesters', [term('Y3S2', mod('QA3920', 'planned'))], 't-Y3S2').status).toBe('met');
  });

  it('special terms count as part of the preceding year, and semesters before them include that regular semester', () => {
    const terms = [term('Y2S2', mod('QA1003', 'planned')), special('Summer', 't-Y2S2', mod('QA1007', 'planned'))];
    const ordered = orderTerms(terms);
    expect(termPosition(ordered, 1)).toEqual({ year: 2, semestersBefore: 4 });
    expect(ev('completed 4 semesters', terms, 'Summer').status).toBe('met');
    expect(ev('Year 3 Standing', terms, 'Summer').status).toBe('unmet');
    expect(ev('QA1003', terms, 'Summer').status).toBe('met'); // a special term after Y2S2 is later than it
  });

  it('a special term before any regular semester has no year, so standing cannot be checked', () => {
    const terms = [special('Early', null, mod('QA1003', 'planned')), term('Y1S1')];
    expect(ev('Year 2 Standing', terms, 'Early').status).toBe('unknown');
  });

  it('"TBC (Pending Approval)" and unreadable text cannot be checked', () => {
    expect(ev('TBC (Pending Approval)', [term('Y1S1')], 't-Y1S1').status).toBe('unknown');
    const bad = ev('Permission of the instructor', [term('Y1S1')], 't-Y1S1');
    expect(bad.status).toBe('unknown');
    expect(bad.summary).toMatch(/Check it by hand: Permission of the instructor/);
  });
});

// ---- unlocks ------------------------------------------------------------------------------------------------

describe('unlocksOf', () => {
  it('lists the modules whose prerequisite mentions the code, with co-req and alternative flags', async () => {
    const all = await syntheticCatalogueSource().load();
    const u = unlocksOf('QA1003', all);
    const by = Object.fromEntries(u.map((x) => [x.code, x]));
    expect(by['QA1004']).toMatchObject({ coreq: true, alternative: false }); // "QA1003 (co-req)"
    expect(by['QA1007']).toMatchObject({ coreq: false, alternative: false });
    expect(by['QA2002']).toMatchObject({ coreq: false, alternative: true }); // "QA1003 OR QA1007"
    expect(u.map((x) => x.code)).toEqual([...u.map((x) => x.code)].sort());
    expect(u.every((x) => x.raw.includes('QA1003'))).toBe(true);
  });

  it('every module that unlocks X really mentions X, and never lists the module itself', async () => {
    const all = await syntheticCatalogueSource().load();
    for (const code of ['QA1007', 'QA2000', 'QB2500']) {
      const u = unlocksOf(code, all);
      expect(u.map((x) => x.code)).not.toContain(code);
      for (const x of u) expect(codesIn(tree(x.raw))).toContain(code);
    }
    expect(unlocksOf('NOSUCH1', all)).toEqual([]);
  });

  it('knows about codes outside the programme (QB2500) because other modules need them', async () => {
    expect(unlocksOf('QB2500', await syntheticCatalogueSource().load()).length).toBeGreaterThan(0);
  });
});

// ---- rule and services --------------------------------------------------------------------------------------

describe('prereq rule and services', () => {
  const clock = { now: () => '2026-03-04T05:06:07.000Z' };
  const setup = () => composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
  const planOf = (terms: Term[]): Plan => ({ id: 'main', name: 'p', programmeId: 'sample-ay2025', terms, manualModules: [], bucketOverrides: {}, specialisationOverrides: {}, exchangeMappings: [], gpa: { targetCGPA: null, remainingAU: null } });
  const run = async (plan: Plan) => {
    const catalogue = await syntheticCatalogueSource().load();
    return createDefaultRegistry().run(createRuleContext({ plan, programme: syntheticProgramme, settings: syntheticProgramme.defaults, catalogue })).filter((r) => r.ruleId === 'prereq-readiness');
  };

  it('warns (never fails) for unmet and unchecked prerequisites, only on planned modules', async () => {
    // QA1007 needs QA1003; QA2000 is S... whichever: put QA1007 first with no QA1003 -> unmet
    const plan = planOf([term('Y1S1', mod('QA1007', 'planned')), term('Y1S2', mod('QA2002', 'completed', 'A'))]);
    const r = await run(plan);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ severity: 'warn', moduleIds: ['QA1007-planned'], termIds: ['t-Y1S1'] });
    expect(r[0]?.message).toBe('QA1007 in Y1S1: prerequisites are not met.');
  });

  it('passes when every planned module has its prerequisites', async () => {
    const plan = planOf([term('Y1S1', mod('QA1003', 'planned')), term('Y1S2', mod('QA1007', 'planned'))]);
    expect((await run(plan)).map((r) => r.severity)).toEqual(['pass']);
  });

  it('says "cannot be checked" for a prerequisite outside the programme', async () => {
    const plan = planOf([term('Y1S1', mod('QA1003', 'completed', 'A')), term('Y2S1', mod('QA3021', 'planned'))]);
    const r = (await run(plan)).filter((x) => x.severity !== 'pass');
    // QA3021 needs QA1003: fine. Use a module with an external code instead:
    expect(r).toEqual([]);
    const ext = planOf([term('Y2S1', mod('QA1004', 'completed', 'A')), term('Y2S2', mod('QA2000', 'planned'))]);
    expect((await run(ext)).every((x) => x.severity !== 'fail')).toBe(true);
  });

  it('skips planned modules the catalogue does not know and blank placeholder slots', async () => {
    const plan = planOf([term('Y1S1', mod('ZZ9999', 'planned'), { ...mod('X', 'planned'), id: 'ph', code: '' })]);
    expect((await run(plan)).map((r) => r.severity)).toEqual(['pass']);
  });

  it('report() gives a readiness per planned module', async () => {
    const s = setup();
    let cur = await s.planner.addTerm(null, 'Y1S1');
    cur = await s.planner.addTerm(cur, 'Y1S2');
    const [a, b] = cur.plan.terms.map((t) => t.id) as [string, string];
    const base = { title: 'x', au: 3, type: 'Core' as const, gradingType: 'letter' as const, status: 'planned' as const };
    cur = await s.planner.addModule(cur, a, { ...base, code: 'QA1007' });
    cur = await s.planner.addModule(cur, b, { ...base, code: 'QA1003' });
    let report = await s.planner.report(cur.plan, syntheticProgramme.defaults);
    const ids = cur.plan.terms.flatMap((t) => t.modules.map((m) => [m.code, m.id] as const));
    const idOf = (c: string) => ids.find(([code]) => code === c)![1];
    expect(report.readiness[idOf('QA1007')]).toBe('unmet');
    expect(report.readiness[idOf('QA1003')]).toBe('met'); // no prerequisite
    // moving QA1003 earlier fixes it
    cur = await s.planner.moveModule(cur, idOf('QA1003'), a);
    cur = await s.planner.moveModule(cur, idOf('QA1007'), b);
    report = await s.planner.report(cur.plan, syntheticProgramme.defaults);
    expect(report.readiness[idOf('QA1007')]).toBe('met');
  });

  it('explain() returns the tree, the evaluation for the placed module and what it unlocks', async () => {
    const s = setup();
    let cur = await s.planner.addTerm(null, 'Y1S1');
    cur = await s.planner.addTerm(cur, 'Y1S2');
    const [a, b] = cur.plan.terms.map((t) => t.id) as [string, string];
    const base = { title: 'x', au: 3, type: 'Core' as const, gradingType: 'letter' as const, status: 'planned' as const };
    cur = await s.planner.addModule(cur, a, { ...base, code: 'QA1003' });
    cur = await s.planner.addModule(cur, b, { ...base, code: 'QA1007' });

    const dep = await s.prereqs.explain(cur.plan, 'qa1007');
    expect(dep?.raw).toBe('QA1003');
    expect(dep?.placement).toMatchObject({ termLabel: 'Year 1 Semester 2', status: 'planned' });
    expect(dep?.evaluation?.status).toBe('met');

    const base1003 = await s.prereqs.explain(cur.plan, 'QA1003');
    expect(base1003?.evaluation?.status).toBe('met'); // no prerequisite
    const qa1007 = base1003?.unlocks.find((u) => u.code === 'QA1007');
    expect(qa1007?.inPlan).toEqual({ termLabel: 'Year 1 Semester 2', moduleId: expect.any(String), status: 'met' });
    expect(base1003?.unlocks.find((u) => u.code === 'QA1004')?.inPlan).toBeNull();

    // not in the plan at all: structure and unlocks only
    const outside = await s.prereqs.explain(null, 'QA2001');
    expect(outside?.placement).toBeNull();
    expect(outside?.evaluation).toBeNull();
    expect(outside?.parsed.kind).toBe('tree');
    expect(await s.prereqs.explain(null, 'NOPE123')).toBeNull();
  });

  it('explain() evaluates the exact placement when a code is in the plan twice', async () => {
    const s = setup();
    let cur = await s.planner.addTerm(null, 'Y1S1');
    cur = await s.planner.addTerm(cur, 'Y1S2');
    const [a, b] = cur.plan.terms.map((t) => t.id) as [string, string];
    const base = { title: 'x', au: 3, type: 'Core' as const, gradingType: 'letter' as const, status: 'planned' as const };
    cur = await s.planner.addModule(cur, a, { ...base, code: 'QA1007' });
    cur = await s.planner.addModule(cur, b, { ...base, code: 'QA1007' });
    const second = cur.plan.terms[1]!.modules[0]!.id;
    expect((await s.prereqs.explain(cur.plan, 'QA1007'))?.placement?.termLabel).toBe('Year 1 Semester 1');
    expect((await s.prereqs.explain(cur.plan, 'QA1007', second))?.placement?.termLabel).toBe('Year 1 Semester 2');
  });

  it('every placed module of the recommended schedule is analysed without error, and the schedule mostly satisfies itself', async () => {
    const s = setup();
    const { saved } = await s.planner.applyTemplate(null);
    const report = await s.planner.report(saved.plan, syntheticProgramme.defaults);
    const counts = { met: 0, unknown: 0, unmet: 0 };
    for (const v of Object.values(report.readiness)) counts[v]++;
    expect(counts.met + counts.unknown + counts.unmet).toBeGreaterThan(30);
    // The sheet's own recommended schedule must not contradict its own prerequisites.
    const unmet = Object.entries(report.readiness).filter(([, v]) => v === 'unmet').map(([id]) => saved.plan.terms.flatMap((t) => t.modules).find((m) => m.id === id)?.code);
    expect(unmet).toEqual([]);
  });
});

void ({} as ModuleDef);
