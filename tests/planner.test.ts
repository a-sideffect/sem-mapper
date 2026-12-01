import { describe, expect, it } from 'vitest';
import { syntheticCatalogueSource, syntheticProgramme } from './helpers/syntheticProgramme';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { composeServices } from '../src/app/services/compose';
import { searchModules } from '../src/app/services/PlannerService';
import { RevisionConflictError } from '../src/app/ports/Repository';
import { compareToPace, plannedGpa } from '../src/domain/gpa';
import { emptyPlan } from '../src/domain/plan/edit';
import { termAU, termLoad } from '../src/domain/plan/load';
import { buildModule, gradeFitsGradingType, inputFromModule, levelOfCode, validateModuleInput, type ModuleInput } from '../src/domain/plan/moduleInput';
import { OFFERING_CHOICES, choiceOfOffering, describeOffering, offeredIn, offeringFromChoice, semesterOfSlot } from '../src/domain/plan/offering';
import {
  PlanEditError,
  addModule,
  addRegularTerm,
  addSpecialTerm,
  moveModule,
  removeModule,
  removeTerm,
  renameTerm,
  setExpectedGrade,
  setOverload,
  slotLabel,
  updateModule,
  upsertManualModule,
} from '../src/domain/plan/planEdit';
import { fillFromTemplate } from '../src/domain/plan/template';
import { ruleParams } from '../src/domain/requirements';
import { orderTerms } from '../src/domain/plan/termOrder';
import { validatePlan } from '../src/domain/plan/validate';
import { createRuleContext, makeResult, type Rule } from '../src/domain/rules/Rule';
import { RuleRegistry } from '../src/domain/rules/RuleRegistry';
import { createDefaultRegistry } from '../src/domain/rules/registrations';
import type { ModuleDef, Plan, PlanModule, Settings } from '../src/domain/model';

const settings: Settings = syntheticProgramme.defaults;
const ids = () => {
  const g = new CounterIdGenerator();
  return (p: string) => g.next(p);
};
const input = (over: Partial<ModuleInput> = {}): ModuleInput => ({
  code: 'QA1007',
  title: 'Data Structures',
  au: 3,
  type: 'Core',
  gradingType: 'letter',
  status: 'planned',
  ...over,
});

/** A plan with Y1S1 and Y1S2 and a few modules, ids predictable. */
function sample(): { plan: Plan; next: (p: string) => string } {
  const next = ids();
  let plan = emptyPlan('main', syntheticProgramme.id);
  plan = addRegularTerm(plan, 'Y1S1', next); // term-1
  plan = addRegularTerm(plan, 'Y1S2', next); // term-2
  plan = addModule(plan, 'term-1', input({ code: 'qa1003', au: 3, status: 'completed', grade: 'A' }), next); // m-3
  plan = addModule(plan, 'term-1', input({ code: 'QA1004', au: 4 }), next); // m-4
  plan = addModule(plan, 'term-2', input({ code: 'QA1007', au: 3, expectedGrade: 'B+' }), next); // m-5
  return { plan, next };
}

describe('offering helpers', () => {
  it('round-trips every choice through the flags', () => {
    for (const c of OFFERING_CHOICES) expect(choiceOfOffering(offeringFromChoice(c))).toBe(c);
  });

  it('maps choices to the sheet flags', () => {
    expect(offeringFromChoice('s1')).toEqual({ s1: 'yes', s2: 'no' });
    expect(offeringFromChoice('s2')).toEqual({ s1: 'no', s2: 'yes' });
    expect(offeringFromChoice('both')).toEqual({ s1: 'yes', s2: 'yes' });
    expect(offeringFromChoice('none')).toEqual({ s1: 'no', s2: 'no' });
    expect(offeringFromChoice('tbc')).toEqual({ s1: 'tbc', s2: 'tbc' });
    expect(offeringFromChoice('unknown')).toEqual({ s1: 'unknown', s2: 'unknown' });
  });

  it('describes offerings, including mixed flags the form cannot make', () => {
    expect(describeOffering({ s1: 'yes', s2: 'yes' })).toBe('S1 + S2');
    expect(describeOffering({ s1: 'no', s2: 'yes' })).toBe('S2 only');
    expect(describeOffering({ s1: 'no', s2: 'no' })).toBe('Not offered');
    expect(describeOffering({ s1: 'yes', s2: 'tbc' })).toBe('S1 + S2?');
    expect(choiceOfOffering({ s1: 'yes', s2: 'tbc' })).toBeNull();
  });

  it('reads the semester of a slot and the flag for it', () => {
    expect(semesterOfSlot('Y3S1')).toBe(1);
    expect(semesterOfSlot('Y4S2')).toBe(2);
    expect(offeredIn({ s1: 'yes', s2: 'tbc' }, 2)).toBe('tbc');
  });
});

describe('AU load', () => {
  const term = (aus: [number, 'completed' | 'planned'][], over: Partial<ReturnType<typeof baseTerm>> = {}) => ({
    ...baseTerm(),
    ...over,
    modules: aus.map(([au, status], i): PlanModule => ({ id: `m${i}`, code: `X${i}`, title: '', au, type: 'Core', gradingType: 'letter', status })),
  });
  function baseTerm() {
    return { id: 't', kind: 'regular' as const, slot: 'Y1S1' as const, label: 'T', mode: 'normal' as const, overloadApproved: false, overloadCap: null as number | null };
  }

  it('adds completed and planned AU, whatever the grade', () => {
    expect(termAU(term([[3, 'completed'], [4, 'planned'], [2, 'planned']]))).toEqual({ total: 9, completed: 3, planned: 6 });
  });

  it('is ok up to and including the cap, and warns above it', () => {
    expect(termLoad(term([[24, 'planned']]), settings).status).toBe('ok');
    const over = termLoad(term([[24, 'planned'], [1, 'planned']]), settings);
    expect(over.status).toBe('over');
    expect(over.warn).toBe(true);
    expect(over.baseCap).toBe(24);
  });

  it('uses the approved cap when overload is approved', () => {
    const t = (cap: number | null, total: number) => term([[total, 'planned']], { overloadApproved: true, overloadCap: cap });
    expect(termLoad(t(27, 26), settings)).toMatchObject({ status: 'within-approved', warn: false, effectiveCap: 27 });
    expect(termLoad(t(27, 27), settings).status).toBe('within-approved');
    expect(termLoad(t(27, 28), settings)).toMatchObject({ status: 'over-approved', warn: true });
    expect(termLoad(t(27, 20), settings).status).toBe('ok');
  });

  it('warns when overload is approved without a cap and the load is above the normal cap', () => {
    const t = (total: number) => term([[total, 'planned']], { overloadApproved: true, overloadCap: null });
    expect(termLoad(t(26), settings)).toMatchObject({ status: 'approved-no-cap', warn: true });
    expect(termLoad(t(20), settings).status).toBe('ok');
  });

  it('reads the caps from settings (a different cap changes the answer)', () => {
    expect(termLoad(term([[22, 'planned']]), { ...settings, auCapPerTerm: 20 }).status).toBe('over');
  });

  it('has no cap for special terms until the student sets one', () => {
    const sp = term([[40, 'planned']], { kind: 'special' as never, slot: undefined as never });
    expect(termLoad(sp, settings).status).toBe('no-cap');
    expect(termLoad(sp, { ...settings, auCapPerSpecialTerm: 10 }).status).toBe('over');
    expect(termLoad(sp, { ...settings, auCapPerSpecialTerm: 10 }).baseCap).toBe(10);
  });
});

describe('module input', () => {
  it('requires a code and AU above 0, like the gpa mapper', () => {
    expect(validateModuleInput(input({ code: '  ' }))).toEqual(['Enter a module code.']);
    expect(validateModuleInput(input({ au: 0 }))).toEqual(['Enter an AU value above 0.']);
    expect(validateModuleInput(input({ au: Number.NaN }))).toEqual(['Enter an AU value above 0.']);
    expect(validateModuleInput(input())).toEqual([]);
  });

  it('allows 0 AU only for a later part of a multi-part module (CSL part 2)', () => {
    expect(validateModuleInput(input({ au: 0, part: 2 }))).toEqual([]);
    expect(validateModuleInput(input({ au: 0, part: 1 }))).toEqual(['Enter an AU value above 0.']);
  });

  it('needs a grade for a completed module and checks it fits the grading type', () => {
    expect(validateModuleInput(input({ status: 'completed' }))).toEqual(['A completed module needs its grade.']);
    expect(validateModuleInput(input({ status: 'completed', grade: 'A' }))).toEqual([]);
    expect(validateModuleInput(input({ status: 'completed', grade: 'Pass' }))[0]).toMatch(/pass\/fail modules/);
    expect(validateModuleInput(input({ status: 'completed', gradingType: 'pass-fail', grade: 'A' }))[0]).toMatch(/only be Pass or Fail/);
    expect(validateModuleInput(input({ status: 'completed', gradingType: 'pass-fail', grade: 'Pass' }))).toEqual([]);
  });

  it('lets an expected grade be left empty, and checks it when given', () => {
    expect(validateModuleInput(input({ expectedGrade: '' }))).toEqual([]);
    expect(validateModuleInput(input({ expectedGrade: 'B+' }))).toEqual([]);
    expect(validateModuleInput(input({ expectedGrade: 'Fail' }))[0]).toMatch(/pass\/fail/);
  });

  it('allows a blank code only when asked (an unfilled placeholder slot)', () => {
    expect(validateModuleInput(input({ code: '' }), { allowBlankCode: true })).toEqual([]);
  });

  it('knows which grades suit which grading type', () => {
    expect(gradeFitsGradingType('S', 'letter')).toBe(true);
    expect(gradeFitsGradingType('Exempted', 'pass-fail')).toBe(true);
    expect(gradeFitsGradingType('B', 'pass-fail')).toBe(false);
  });

  it('builds a stored module: upper-case trimmed code, grade only for the matching status', () => {
    const done = buildModule('m1', input({ code: ' qa1007 ', title: ' DSA ', status: 'completed', grade: 'B', expectedGrade: 'A' }));
    expect(done).toEqual({ id: 'm1', code: 'QA1007', title: 'DSA', au: 3, type: 'Core', gradingType: 'letter', status: 'completed', grade: 'B' });
    const plan = buildModule('m2', input({ status: 'planned', grade: 'B', expectedGrade: 'A' }));
    expect(plan.grade).toBeUndefined();
    expect(plan.expectedGrade).toBe('A');
  });

  it('round-trips through the form', () => {
    const m = buildModule('m1', input({ status: 'completed', grade: 'A-', part: 2, au: 0 }));
    expect(buildModule('m1', inputFromModule(m))).toEqual(m);
  });

  it('reads the level from a code', () => {
    expect(levelOfCode('qa4015')).toBe(4);
    expect(levelOfCode('QB1812')).toBe(1);
    expect(levelOfCode('CSL')).toBeNull();
  });
});

describe('editing terms', () => {
  it('adds regular terms in slot order and refuses a duplicate slot', () => {
    const next = ids();
    let p = emptyPlan('main', 'p');
    p = addRegularTerm(p, 'Y2S1', next);
    p = addRegularTerm(p, 'Y1S2', next);
    expect(p.terms.map((t) => t.slot)).toEqual(['Y1S2', 'Y2S1']);
    expect(p.terms[0]?.label).toBe('Year 1 Semester 2');
    expect(() => addRegularTerm(p, 'Y1S2', next)).toThrow(PlanEditError);
    expect(slotLabel('Y4S1')).toBe('Year 4 Semester 1');
  });

  it('inserts a special term directly after the chosen term, between any two semesters', () => {
    const { plan, next } = sample();
    const p = addSpecialTerm(plan, 'term-1', 'Summer', next);
    expect(p.terms.map((t) => t.label)).toEqual(['Year 1 Semester 1', 'Summer', 'Year 1 Semester 2']);
    const sp = p.terms[1];
    expect(sp).toMatchObject({ kind: 'special', afterTermId: 'term-1', mode: 'normal', overloadApproved: false });
    expect(sp?.slot).toBeUndefined();
    expect(addSpecialTerm(plan, 'term-1', '  ', next).terms[1]?.label).toBe('Special Term 1');
    expect(() => addSpecialTerm(plan, 'nope', 'x', next)).toThrow(/no longer exists/);
  });

  it('removes a term, re-anchoring special terms that hung off it and cleaning overrides', () => {
    const { plan, next } = sample();
    let p = addSpecialTerm(plan, 'term-2', 'Summer', next); // after Y1S2
    p = { ...p, bucketOverrides: { 'm-5': 'mpe', 'm-3': 'core' }, specialisationOverrides: { 'm-5': 'ai' } };
    const q = removeTerm(p, 'term-2');
    expect(q.terms.map((t) => t.label)).toEqual(['Year 1 Semester 1', 'Summer']);
    expect(q.terms[1]?.afterTermId).toBe('term-1');
    expect(q.bucketOverrides).toEqual({ 'm-3': 'core' });
    expect(q.specialisationOverrides).toEqual({});
    expect(validatePlan(q)).toEqual([]);
  });

  it('keeps a special term when the first term is removed', () => {
    const { plan, next } = sample();
    const p = removeTerm(addSpecialTerm(plan, 'term-1', 'Summer', next), 'term-1');
    expect(p.terms.map((t) => t.label)).toEqual(['Summer', 'Year 1 Semester 2']);
    expect(p.terms[0]?.afterTermId).toBeUndefined();
  });

  it('renames a term but not to nothing', () => {
    const { plan } = sample();
    expect(renameTerm(plan, 'term-1', ' First ').terms[0]?.label).toBe('First');
    expect(() => renameTerm(plan, 'term-1', '  ')).toThrow(/needs a name/);
  });

  it('sets the overload toggle and its cap, and rejects a nonsense cap', () => {
    const { plan } = sample();
    const p = setOverload(plan, 'term-1', true, 27);
    expect(p.terms[0]).toMatchObject({ overloadApproved: true, overloadCap: 27 });
    expect(setOverload(p, 'term-1', false, 27).terms[0]).toMatchObject({ overloadApproved: false, overloadCap: 27 });
    expect(() => setOverload(plan, 'term-1', true, 0)).toThrow(/above 0/);
    expect(() => setOverload(plan, 'term-1', true, Number.NaN)).toThrow(PlanEditError);
    expect(setOverload(plan, 'term-1', true, null).terms[0]?.overloadCap).toBeNull();
  });

  it('never mutates its input', () => {
    const { plan, next } = sample();
    const frozen = JSON.stringify(plan);
    addSpecialTerm(plan, 'term-1', 'x', next);
    removeTerm(plan, 'term-1');
    setOverload(plan, 'term-1', true, 30);
    moveModule(plan, 'm-3', 'term-2');
    expect(JSON.stringify(plan)).toBe(frozen);
  });
});

describe('editing modules', () => {
  it('adds a module with a normalised code and a new id', () => {
    const { plan } = sample();
    const m = plan.terms[0]?.modules[0];
    expect(m).toMatchObject({ id: 'm-3', code: 'QA1003', status: 'completed', grade: 'A' });
  });

  it('rejects an invalid module with the reasons', () => {
    const { plan, next } = sample();
    expect(() => addModule(plan, 'term-1', input({ code: '', au: 0 }), next)).toThrow('Enter a module code. Enter an AU value above 0.');
    expect(() => addModule(plan, 'nope', input(), next)).toThrow(/term no longer exists/);
  });

  it('edits a module in place: planned to completed, with its grade', () => {
    const { plan } = sample();
    const p = updateModule(plan, 'm-5', input({ code: 'QA1007', status: 'completed', grade: 'A-' }));
    const m = p.terms[1]?.modules[0];
    expect(m).toMatchObject({ id: 'm-5', status: 'completed', grade: 'A-' });
    expect(m?.expectedGrade).toBeUndefined();
    expect(() => updateModule(plan, 'm-5', input({ status: 'completed' }))).toThrow(/needs its grade/);
    expect(() => updateModule(plan, 'zzz', input())).toThrow(/module no longer exists/);
  });

  it('edits a completed module back to planned and drops its grade', () => {
    const { plan } = sample();
    const p = updateModule(plan, 'm-3', input({ code: 'QA1003', status: 'planned' }));
    expect(p.terms[0]?.modules[0]?.grade).toBeUndefined();
  });

  it('lets a placeholder slot be filled in, and keeps a blank code editable', () => {
    const next = ids();
    let p = addRegularTerm(emptyPlan('main', 'p'), 'Y3S1', next);
    p = { ...p, terms: p.terms.map((t) => ({ ...t, modules: [{ id: 'ph', code: '', title: 'MPE slot', au: 3, type: 'MPE' as const, gradingType: 'letter' as const, status: 'planned' as const }] })) };
    expect(updateModule(p, 'ph', input({ code: '', title: 'MPE slot', type: 'MPE' })).terms[0]?.modules[0]?.code).toBe('');
    expect(updateModule(p, 'ph', input({ code: 'QA4000', title: 'X', type: 'MPE' })).terms[0]?.modules[0]?.code).toBe('QA4000');
  });

  it('clears the assumed-type flag once a real type is chosen', () => {
    const { plan } = sample();
    const flagged: Plan = { ...plan, terms: plan.terms.map((t) => ({ ...t, modules: t.modules.map((m) => (m.id === 'm-4' ? { ...m, type: 'General' as const, typeAssumed: true } : m)) })) };
    const still = updateModule(flagged, 'm-4', input({ code: 'QA1004', type: 'General' }));
    expect(still.terms[0]?.modules[1]?.typeAssumed).toBe(true);
    const fixed = updateModule(flagged, 'm-4', input({ code: 'QA1004', type: 'Core' }));
    expect(fixed.terms[0]?.modules[1]?.typeAssumed).toBeUndefined();
  });

  it('removes a module and its overrides', () => {
    const { plan } = sample();
    const p = removeModule({ ...plan, bucketOverrides: { 'm-4': 'mpe', 'm-3': 'core' } }, 'm-4');
    expect(p.terms[0]?.modules.map((m) => m.id)).toEqual(['m-3']);
    expect(p.bucketOverrides).toEqual({ 'm-3': 'core' });
    expect(() => removeModule(plan, 'zzz')).toThrow(PlanEditError);
  });

  it('moves a module to the end of another term, keeping everything about it', () => {
    const { plan } = sample();
    const before = plan.terms[0]?.modules[1] as PlanModule;
    const p = moveModule(plan, 'm-4', 'term-2');
    expect(p.terms[0]?.modules.map((m) => m.id)).toEqual(['m-3']);
    expect(p.terms[1]?.modules.map((m) => m.id)).toEqual(['m-5', 'm-4']);
    expect(p.terms[1]?.modules[1]).toEqual(before);
    expect(validatePlan(p)).toEqual([]);
  });

  it('moving to the same term, or a completed module anywhere, is allowed and nothing is refused on academic grounds', () => {
    const { plan } = sample();
    expect(moveModule(plan, 'm-4', 'term-1')).toBe(plan);
    expect(moveModule(plan, 'm-3', 'term-2').terms[1]?.modules.map((m) => m.id)).toContain('m-3');
    expect(() => moveModule(plan, 'm-4', 'gone')).toThrow(/term no longer exists/);
    expect(() => moveModule(plan, 'gone', 'term-2')).toThrow(/module no longer exists/);
  });

  it('sets and clears the expected grade of a planned module only', () => {
    const { plan } = sample();
    expect(setExpectedGrade(plan, 'm-4', 'A').terms[0]?.modules[1]?.expectedGrade).toBe('A');
    expect(setExpectedGrade(plan, 'm-5', '').terms[1]?.modules[0]?.expectedGrade).toBeUndefined();
    expect(() => setExpectedGrade(plan, 'm-3', 'A')).toThrow(/Only planned/);
  });

  it('adds or replaces a manual catalogue entry by code', () => {
    const { plan } = sample();
    const def = (title: string): ModuleDef => ({
      code: 'ZZ9999', title, au: 3, type: 'BDE', bucketId: null, sheetType: null, level: 9, offering: { s1: 'yes', s2: 'no' }, prereq: { raw: '' }, mpeList: false, specialisations: [], source: 'manual',
    });
    const p = upsertManualModule(upsertManualModule(plan, def('One')), def('Two'));
    expect(p.manualModules.map((m) => m.title)).toEqual(['Two']);
  });
});

describe('recommended schedule', () => {
  const catalogue = new Map<string, ModuleDef>();

  it('adds the whole schedule to an empty plan as planned modules, in 8 terms', async () => {
    const all = await syntheticCatalogueSource().load();
    all.forEach((m) => catalogue.set(m.code.toUpperCase(), m));
    const fill = fillFromTemplate(emptyPlan('main', syntheticProgramme.id), syntheticProgramme, catalogue, settings.typeOverrides, ids());
    expect(fill.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2', 'Y2S1', 'Y2S2', 'Y3S1', 'Y3S2', 'Y4S1', 'Y4S2']);
    expect(fill.plan.terms.every((t) => t.modules.every((m) => m.status === 'planned'))).toBe(true);
    expect(fill.skippedSlots).toEqual([]);
    expect(validatePlan(fill.plan)).toEqual([]);
  });

  it('makes the CSL placeholders pass/fail and the elective placeholders letter graded', () => {
    const fill = fillFromTemplate(emptyPlan('main', syntheticProgramme.id), syntheticProgramme, catalogue, settings.typeOverrides, ids());
    const slots = fill.plan.terms.flatMap((t) => t.modules.filter((m) => m.code === ''));
    const csl = slots.filter((m) => m.title.startsWith('Care, Serve, Learn'));
    // v2: all 3 CSL AU count in part 2 by default (a programme setting), where v1 counted them in part 1.
    expect(csl.map((m) => [m.part, m.au, m.gradingType])).toEqual([[1, 0, 'pass-fail'], [2, 3, 'pass-fail']]);
    expect(slots.filter((m) => m.type === 'MPE' || m.type === 'BDE').every((m) => m.gradingType === 'letter')).toBe(true);
  });

  it('adds up to the programme total and to the sheet per-semester figures', () => {
    const fill = fillFromTemplate(emptyPlan('main', syntheticProgramme.id), syntheticProgramme, catalogue, settings.typeOverrides, ids());
    const perTerm = fill.plan.terms.map((t) => termAU(t).total);
    expect(perTerm.reduce((a, b) => a + b, 0)).toBe(syntheticProgramme.totalAU);
    expect(perTerm[0]).toBe(18); // Y1S1 is 18 AU on the sheet
  });

  it('makes empty placeholder slots for electives and CSL, and splits the FYP into two parts', () => {
    const fill = fillFromTemplate(emptyPlan('main', syntheticProgramme.id), syntheticProgramme, catalogue, settings.typeOverrides, ids());
    const y3s1 = fill.plan.terms.find((t) => t.slot === 'Y3S1')?.modules ?? [];
    expect(y3s1.filter((m) => m.code === '').map((m) => [m.type, m.au, m.part ?? null])).toEqual([['MPE', 3, null], ['MPE', 3, null], ['BDE', 3, null], ['BDE', 3, null], ['ICC', 3, 2]]);
    const fyp = fill.plan.terms.flatMap((t) => t.modules.filter((m) => m.code === 'QA4079').map((m) => [t.slot, m.part, m.au]));
    expect(fyp).toEqual([['Y4S1', 1, 4], ['Y4S2', 2, 4]]);
  });

  it("follows the catalogue (QA1003 is ICC) unless the student's own type table says otherwise", () => {
    const plain = fillFromTemplate(emptyPlan('main', syntheticProgramme.id), syntheticProgramme, catalogue, settings.typeOverrides, ids());
    expect(plain.plan.terms[0]?.modules.find((m) => m.code === 'QA1003')?.type).toBe('ICC');
    const fill = fillFromTemplate(emptyPlan('main', syntheticProgramme.id), syntheticProgramme, catalogue, { QA1003: 'Core' }, ids());
    expect(fill.plan.terms[0]?.modules.find((m) => m.code === 'QA1003')?.type).toBe('Core');
    expect(fill.plan.terms[0]?.modules.find((m) => m.code === 'CC0903')?.type).toBe('ICC');
  });

  it('leaves a semester that already has modules alone, and never duplicates a module the plan already has', () => {
    const next = ids();
    let p = addRegularTerm(emptyPlan('main', syntheticProgramme.id), 'Y1S1', next);
    p = addModule(p, p.terms[0]!.id, input({ code: 'QA1003', status: 'completed', grade: 'A' }), next);
    p = addRegularTerm(p, 'Y1S2', next);
    p = addModule(p, p.terms[1]!.id, input({ code: 'QA1007', status: 'completed', grade: 'B' }), next);
    const fill = fillFromTemplate(p, syntheticProgramme, catalogue, settings.typeOverrides, next);
    expect(fill.skippedSlots).toEqual(['Y1S1', 'Y1S2']);
    expect(fill.plan.terms.find((t) => t.slot === 'Y1S1')?.modules.map((m) => m.code)).toEqual(['QA1003']);
    // Y2S1 onward is filled, and QA1003 / QA1007 are not added again anywhere.
    const codes = fill.plan.terms.flatMap((t) => t.modules.map((m) => m.code));
    expect(codes.filter((c) => c === 'QA1003')).toHaveLength(1);
    expect(codes.filter((c) => c === 'QA1007')).toHaveLength(1);
  });

  it('does not add a template module the plan already has in a different semester', () => {
    const next = ids();
    let p = addRegularTerm(emptyPlan('main', syntheticProgramme.id), 'Y2S1', next);
    p = addModule(p, p.terms[0]!.id, input({ code: 'QA1007', status: 'completed', grade: 'B' }), next); // taken a year late
    const fill = fillFromTemplate(p, syntheticProgramme, catalogue, settings.typeOverrides, next);
    expect(fill.alreadyPresent).toContain('QA1007');
    expect(fill.plan.terms.find((t) => t.slot === 'Y1S2')?.modules.some((m) => m.code === 'QA1007')).toBe(false);
  });
});

describe('what-if: planned GPA against the required pace', () => {
  const planned = (au: number, expectedGrade?: PlanModule['expectedGrade']): PlanModule => ({
    id: `p${au}${expectedGrade ?? ''}`, code: 'X', title: '', au, type: 'Core', gradingType: 'letter', status: 'planned', ...(expectedGrade ? { expectedGrade } : {}),
  });

  it('is the AU-weighted grade point of the planned modules that have an expected grade', () => {
    // A (5.0) x 3 + B (3.5) x 4 = 29 over 7 AU
    const r = plannedGpa({ modules: [planned(3, 'A'), planned(4, 'B'), planned(3)] });
    expect(r).toMatchObject({ count: 3, withExpectedGrade: 2, gradedAU: 7 });
    expect(r.gpa).toBe(29 / 7);
  });

  it('ignores S/U, pass/fail and completed modules, like the gpa mapper', () => {
    const done: PlanModule = { ...planned(3, 'A'), status: 'completed', grade: 'F' };
    const r = plannedGpa({ modules: [planned(3, 'S'), planned(2, 'Pass'), done] });
    expect(r.gpa).toBeNull();
    expect(r.count).toBe(2);
  });

  it('compares with the pace: on track when planned >= required, behind otherwise', () => {
    const p = plannedGpa({ modules: [planned(3, 'A'), planned(4, 'B')] }); // 4.142...
    expect(compareToPace(p, 3.5)).toMatchObject({ kind: 'on-track' });
    const on = compareToPace(p, p.gpa as number);
    expect(on.kind).toBe('on-track');
    const behind = compareToPace(p, 4.5);
    expect(behind.kind).toBe('behind');
    if (behind.kind === 'behind') expect(behind.margin).toBeCloseTo(4.5 - 29 / 7, 10);
  });

  it('explains why there is no comparison', () => {
    expect(compareToPace(plannedGpa({ modules: [planned(3, 'A')] }), null).kind).toBe('no-target');
    expect(compareToPace(plannedGpa({ modules: [] }), 4).kind).toBe('no-planned');
    expect(compareToPace(plannedGpa({ modules: [planned(3)] }), 4).kind).toBe('no-grades');
    expect(compareToPace(plannedGpa({ modules: [planned(3, 'S')] }), 4).kind).toBe('no-points');
  });
});

describe('rules', () => {
  const catalogue: ModuleDef[] = [
    def('AA1000', { s1: 'yes', s2: 'no' }),
    def('AA2000', { s1: 'no', s2: 'yes' }),
    def('AA3000', { s1: 'tbc', s2: 'tbc' }),
    def('AA4000', { s1: 'unknown', s2: 'unknown' }),
    def('AA5000', { s1: 'no', s2: 'no' }),
  ];
  function def(code: string, offering: ModuleDef['offering']): ModuleDef {
    return { code, title: code, au: 3, type: 'MPE', bucketId: null, sheetType: null, level: 1, offering, prereq: { raw: '' }, mpeList: true, specialisations: [], source: 'manual' };
  }
  const ctxFor = (plan: Plan, s: Settings = settings) => createRuleContext({ plan, programme: syntheticProgramme, settings: s, catalogue });

  function planWith(slot: 'Y1S1' | 'Y1S2', codes: string[], status: 'planned' | 'completed' = 'planned'): Plan {
    const next = ids();
    let p = addRegularTerm(emptyPlan('main', 'p'), slot, next);
    for (const c of codes) p = addModule(p, 'term-1', input({ code: c, status, ...(status === 'completed' ? { grade: 'A' as const } : {}) }), next);
    return p;
  }

  it('registers both rules, in order, with unique ids', () => {
    expect(createDefaultRegistry().all().map((r) => r.id)).toEqual(['term-au-load', 'offering-mismatch', 'prereq-readiness', 'bucket-minimums', 'mpe-slots', 'audit-suggestions', 'specialisation-pins', 'specialisation-targets', 'internship-term', 'csl-parts', 'fyp-parts', 'exchange-last-semester', 'exchange-allowed', 'exchange-eligibility', 'exchange-limits', 'honours-standing', 'requirement-checks']);
  });

  it('refuses to register the same rule id twice', () => {
    const r: Rule = { id: 'x', group: 'g', description: 'd', evaluate: () => [] };
    expect(() => new RuleRegistry().register(r).register(r)).toThrow(/already registered/);
  });

  it('orders results fail, warn, pass and keeps registration order within a severity', () => {
    const mk = (id: string, ...sev: ('pass' | 'warn' | 'fail')[]): Rule => ({ id, group: 'g', description: id, evaluate: () => sev.map((s, i) => makeResult(id, s, `${id}${i}`)) });
    const reg = new RuleRegistry().register(mk('a', 'pass', 'warn')).register(mk('b', 'fail', 'warn'));
    expect(reg.run(ctxFor(emptyPlan('main', 'p'))).map((r) => r.message)).toEqual(['b0', 'a1', 'b1', 'a0']);
  });

  it('memoises derived analysers per context', () => {
    let runs = 0;
    const analyser = { key: 'k', compute: () => ++runs };
    const ctx = ctxFor(emptyPlan('main', 'p'));
    expect(ctx.derived(analyser)).toBe(1);
    expect(ctx.derived(analyser)).toBe(1);
    expect(runs).toBe(1);
  });

  it('term-au-load: passes when all terms are within their cap', () => {
    const r = createDefaultRegistry().run(ctxFor(planWith('Y1S1', ['AA1000'])));
    expect(r.filter((x) => x.ruleId === 'term-au-load')).toEqual([expect.objectContaining({ severity: 'pass' })]);
  });

  it('term-au-load: warns for an overloaded term, naming the term and the fix', () => {
    const p = planWith('Y1S1', ['AA1000']);
    const big = { ...p, terms: p.terms.map((t) => ({ ...t, modules: [...t.modules, ...Array.from({ length: 8 }, (_, i): PlanModule => ({ id: `x${i}`, code: `Z${i}`, title: '', au: 3, type: 'BDE', gradingType: 'letter', status: 'planned' }))] })) }; // 27 AU
    const [r] = createDefaultRegistry().run(ctxFor(big)).filter((x) => x.ruleId === 'term-au-load');
    expect(r).toMatchObject({ severity: 'warn', termIds: ['term-1'] });
    expect(r?.message).toBe('Year 1 Semester 1 (Y1S1) has 27 AU, above the 24 AU limit.');
    expect(r?.fixHint).toMatch(/Overload approved/);
    // approving an overload with a cap of 27 clears it; 26 still warns
    const ok = createDefaultRegistry().run(ctxFor(setOverload(big, 'term-1', true, 27))).filter((x) => x.ruleId === 'term-au-load');
    expect(ok.map((x) => x.severity)).toEqual(['pass']);
    const still = createDefaultRegistry().run(ctxFor(setOverload(big, 'term-1', true, 26))).filter((x) => x.ruleId === 'term-au-load');
    expect(still[0]?.message).toMatch(/above the 26 AU approved/);
  });

  it('offering-mismatch: flags not offered and TBC, both as warnings, ignores unknown offerings', () => {
    const wrongSem = createDefaultRegistry().run(ctxFor(planWith('Y1S1', ['AA2000']))).filter((x) => x.ruleId === 'offering-mismatch');
    expect(wrongSem).toEqual([expect.objectContaining({ severity: 'warn', moduleIds: ['m-2'], termIds: ['term-1'] })]);
    expect(wrongSem[0]?.message).toBe('AA2000 is not offered in semester 1 (planned in Year 1 Semester 1).');
    expect(wrongSem[0]?.fixHint).toBe('Move it to a semester 2 term.');
    const tbc = createDefaultRegistry().run(ctxFor(planWith('Y1S1', ['AA3000']))).filter((x) => x.ruleId === 'offering-mismatch');
    expect(tbc.map((x) => x.severity)).toEqual(['warn']);
    const never = createDefaultRegistry().run(ctxFor(planWith('Y1S2', ['AA5000']))).filter((x) => x.ruleId === 'offering-mismatch');
    expect(never.map((x) => x.severity)).toEqual(['warn']);
    const unknown = createDefaultRegistry().run(ctxFor(planWith('Y1S1', ['AA4000', 'AA1000', 'NOTINCAT']))).filter((x) => x.ruleId === 'offering-mismatch');
    expect(unknown.map((x) => x.severity)).toEqual(['pass']);
  });

  it('offering-mismatch: checks the right semester for S2 slots, skips completed modules and special terms', () => {
    expect(createDefaultRegistry().run(ctxFor(planWith('Y1S2', ['AA2000']))).filter((x) => x.ruleId === 'offering-mismatch').map((x) => x.severity)).toEqual(['pass']);
    expect(createDefaultRegistry().run(ctxFor(planWith('Y1S1', ['AA2000'], 'completed'))).filter((x) => x.ruleId === 'offering-mismatch').map((x) => x.severity)).toEqual(['pass']);
    let p = planWith('Y1S1', []);
    const next = (prefix: string) => `${prefix}-extra`; // distinct from the ids planWith already used
    p = addSpecialTerm(p, 'term-1', 'Summer', next);
    p = addModule(p, p.terms[1]!.id, input({ code: 'AA2000' }), next);
    expect(createDefaultRegistry().run(ctxFor(p)).filter((x) => x.ruleId === 'offering-mismatch').map((x) => x.severity)).toEqual(['pass']);
  });
});

describe('PlannerService', () => {
  const clock = { now: () => '2026-03-04T05:06:07.000Z' };
  function setup() {
    const repo = new MemoryRepository(clock);
    const services = composeServices({ repo, catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
    return { repo, services };
  }

  it('creates the plan on the first edit and saves every later edit with a new revision', async () => {
    const { services } = setup();
    const a = await services.planner.addTerm(null, 'Y1S1');
    expect(a.revision).toBe(1);
    const b = await services.planner.addModule(a, a.plan.terms[0]!.id, input({ code: 'QA1003', status: 'completed', grade: 'A' }));
    expect(b.revision).toBe(2);
    expect((await services.plans.load())?.plan.terms[0]?.modules[0]?.code).toBe('QA1003');
  });

  it('refuses an edit based on a stale revision, so a second tab cannot overwrite newer data', async () => {
    const { services } = setup();
    const a = await services.planner.addTerm(null, 'Y1S1');
    await services.planner.addTerm(a, 'Y1S2');
    await expect(services.planner.addTerm(a, 'Y2S1')).rejects.toBeInstanceOf(RevisionConflictError);
    expect((await services.plans.load())?.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2']);
  });

  it('does not save anything when an edit is invalid', async () => {
    const { services } = setup();
    const a = await services.planner.addTerm(null, 'Y1S1');
    await expect(services.planner.addModule(a, a.plan.terms[0]!.id, input({ code: '' }))).rejects.toBeInstanceOf(PlanEditError);
    expect((await services.plans.load())?.revision).toBe(1);
  });

  it('keeps a manual module as a catalogue entry with its offering and prerequisite text', async () => {
    const { services } = setup();
    const a = await services.planner.addTerm(null, 'Y1S1');
    const manual = { offering: offeringFromChoice('s2'), prereq: '  QA1003   AND QA1004 ' };
    const b = await services.planner.addModule(a, a.plan.terms[0]!.id, input({ code: 'xx4321', title: 'Special topic', type: 'MPE' }), manual);
    expect(b.plan.manualModules).toHaveLength(1);
    expect(b.plan.manualModules[0]).toMatchObject({ code: 'XX4321', level: 4, source: 'manual', offering: { s1: 'no', s2: 'yes' }, prereq: { raw: 'QA1003 AND QA1004' } });
    const found = (await services.catalogue.load()).find((m) => m.code === 'XX4321');
    expect(found?.title).toBe('Special topic');
    // and the offering rule now knows about it: planned in S1 although it is S2 only
    const r = await services.planner.report(b.plan, syntheticProgramme.defaults);
    expect(r.results.find((x) => x.ruleId === 'offering-mismatch')?.severity).toBe('warn');
  });

  it('refuses a manual entry whose code is already in the built-in catalogue', async () => {
    const { services } = setup();
    const a = await services.planner.addTerm(null, 'Y1S1');
    await expect(
      services.planner.addModule(a, a.plan.terms[0]!.id, input({ code: 'QA1004' }), { offering: offeringFromChoice('both'), prereq: '' }),
    ).rejects.toThrow(/already in the catalogue/);
  });

  it('edits a hand-typed module and its catalogue entry together, and can remove the entry', async () => {
    const { services } = setup();
    let cur = await services.planner.addTerm(null, 'Y1S1');
    const tid = cur.plan.terms[0]!.id;
    cur = await services.planner.addModule(cur, tid, input({ code: 'ZZ7000', title: 'Mine' }), { offering: offeringFromChoice('s1'), prereq: '' });
    const id = cur.plan.terms[0]!.modules[0]!.id;
    cur = await services.planner.updateModule(cur, id, input({ code: 'ZZ7000', title: 'Mine', status: 'completed', grade: 'B+' }), { offering: offeringFromChoice('both'), prereq: 'QA1003' });
    expect(cur.plan.manualModules).toHaveLength(1);
    expect(cur.plan.manualModules[0]).toMatchObject({ offering: { s1: 'yes', s2: 'yes' }, prereq: { raw: 'QA1003' } });
    expect(cur.plan.terms[0]?.modules[0]).toMatchObject({ status: 'completed', grade: 'B+' });
    cur = await services.planner.removeManualModule(cur, 'zz7000');
    expect(cur.plan.manualModules).toEqual([]);
    expect(cur.plan.terms[0]?.modules).toHaveLength(1); // the module in the plan stays
  });

  it('moves a module between terms through the service, and a special term can be added, renamed and removed', async () => {
    const { services } = setup();
    let cur = await services.planner.addTerm(null, 'Y1S1');
    cur = await services.planner.addTerm(cur, 'Y1S2');
    const [a, b] = cur.plan.terms.map((t) => t.id) as [string, string];
    cur = await services.planner.addModule(cur, a, input({ code: 'QA1007' }));
    const mid = cur.plan.terms[0]!.modules[0]!.id;
    cur = await services.planner.moveModule(cur, mid, b);
    expect(cur.plan.terms[1]?.modules.map((m) => m.code)).toEqual(['QA1007']);
    cur = await services.planner.addSpecialTerm(cur, a, 'Summer');
    expect(cur.plan.terms.map((t) => t.label)).toEqual(['Year 1 Semester 1', 'Summer', 'Year 1 Semester 2']);
    const sp = cur.plan.terms[1]!.id;
    cur = await services.planner.renameTerm(cur, sp, 'Summer 2026');
    cur = await services.planner.removeTerm(cur, sp);
    expect(cur.plan.terms.map((t) => t.label)).toEqual(['Year 1 Semester 1', 'Year 1 Semester 2']);
    expect(validatePlan(cur.plan)).toEqual([]);
  });

  it('reports AU load per term and the rule results', async () => {
    const { services } = setup();
    let cur = await services.planner.addTerm(null, 'Y1S1');
    const tid = cur.plan.terms[0]!.id;
    for (let i = 0; i < 9; i++) cur = await services.planner.addModule(cur, tid, input({ code: `ZZ100${i}`, au: 3 }));
    const report = await services.planner.report(cur.plan, syntheticProgramme.defaults);
    expect(report.loads[tid]).toMatchObject({ totalAU: 27, baseCap: 24, status: 'over', warn: true });
    expect(report.results.some((r) => r.ruleId === 'term-au-load' && r.severity === 'warn')).toBe(true);
    cur = await services.planner.setOverload(cur, tid, true, 28);
    const after = await services.planner.report(cur.plan, syntheticProgramme.defaults);
    expect(after.loads[tid]?.status).toBe('within-approved');
    expect(after.results.some((r) => r.ruleId === 'term-au-load' && r.severity === 'warn')).toBe(false);
  });

  it('fills the schedule from the template, then a second press changes nothing', async () => {
    const { services } = setup();
    const first = await services.planner.applyTemplate(null);
    expect(first.saved.plan.terms).toHaveLength(8);
    expect(first.fill.added).toBeGreaterThan(40);
    const second = await services.planner.applyTemplate(first.saved);
    expect(second.fill.added).toBe(0);
    expect(second.fill.skippedSlots).toHaveLength(8);
  });

  it('pace by term compares planned grades with the estimator', async () => {
    const { services } = setup();
    let cur = await services.planner.addTerm(null, 'Y1S1');
    const tid = cur.plan.terms[0]!.id;
    cur = await services.planner.addModule(cur, tid, input({ code: 'QA1007', au: 3, expectedGrade: 'B' }));
    const noTarget = services.gpa.paceByTerm(cur.plan).get(tid);
    expect(noTarget?.pace.kind).toBe('no-target');
    const withTarget = { ...cur.plan, gpa: { targetCGPA: 4, remainingAU: 3 } };
    const t = services.gpa.paceByTerm(withTarget).get(tid);
    expect(t?.pace).toMatchObject({ kind: 'behind', required: 4, plannedGpa: 3.5 });
  });
});

describe('type overrides are edited as a whole table', () => {
  it('a patch replaces the table, so a default entry can be removed and others added', async () => {
    const clock = { now: () => '2026-03-04T05:06:07.000Z' };
    const repo = new MemoryRepository(clock);
    const services = composeServices({ repo, catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
    expect((await services.settings.load()).effective.typeOverrides).toEqual({});

    const added = await services.settings.update({ typeOverrides: { QA1003: 'Core', QA1007: 'BDE' } });
    expect(added.effective.typeOverrides).toEqual({ QA1003: 'Core', QA1007: 'BDE' });

    const removed = await services.settings.update({ typeOverrides: { QA1007: 'BDE' } });
    expect(removed.effective.typeOverrides).toEqual({ QA1007: 'BDE' }); // an entry can be removed
    expect(removed.overrides.typeOverrides).toEqual({ QA1007: 'BDE' });

    const cleared = await services.settings.update({ typeOverrides: {} });
    expect(cleared.effective.typeOverrides).toEqual({});
    // and the import default follows: with no override QA1003 takes the catalogue's type (Professional Series = ICC)
    const rows = (await services.imports.parseTranscript('Year 1 Semester 1\nQA1003 PROG 3.0 A 5.00')).flatMap((g) => g.rows);
    expect(rows[0]?.type).toBe('ICC');
  });

  it('other settings still merge as before', async () => {
    const clock = { now: () => '2026-03-04T05:06:07.000Z' };
    const services = composeServices({ repo: new MemoryRepository(clock), catalogue: syntheticCatalogueSource(), programme: syntheticProgramme, clock, ids: new CounterIdGenerator() });
    await services.settings.update({ requirementOverrides: { specialisations: { minAU: 12 } } });
    const s = await services.settings.update({ requirementOverrides: { specialisations: { minCourses: 4 } } });
    expect(s.effective.requirementOverrides).toEqual({ specialisations: { minAU: 12, minCourses: 4 } });
    expect(ruleParams(syntheticProgramme, s.effective).award).toMatchObject({ minAU: 12, minCourses: 4, maxAwards: 2 });
  });
});

describe('searchModules', () => {
  const mods = [
    { code: 'QA1007', title: 'Sample Structures & Methods' },
    { code: 'QA2002', title: 'Sample Design & Practice' },
    { code: 'QA4000', title: 'Machine Learning' },
    { code: 'QB1007', title: 'Something about structures' },
  ] as ModuleDef[];

  it('matches words in code or title, code-prefix matches first', () => {
    expect(searchModules(mods, 'structures').map((m) => m.code)).toEqual(['QA1007', 'QB1007']);
    expect(searchModules(mods, 'qa20').map((m) => m.code)).toEqual(['QA2002']);
    expect(searchModules(mods, 'machine learn').map((m) => m.code)).toEqual(['QA4000']);
    expect(searchModules(mods, '1007').map((m) => m.code)).toEqual(['QA1007', 'QB1007']);
  });

  it('returns nothing for an empty query and respects the limit', () => {
    expect(searchModules(mods, '  ')).toEqual([]);
    expect(searchModules(mods, 's', 2)).toHaveLength(2);
  });
});

describe('plan helpers keep order consistent', () => {
  it('orderTerms still puts special terms after their anchor after edits', () => {
    const { plan, next } = sample();
    const p = addSpecialTerm(addSpecialTerm(plan, 'term-1', 'A', next), 'term-1', 'B', next);
    expect(orderTerms(p.terms).map((t) => t.label)).toEqual(['Year 1 Semester 1', 'A', 'B', 'Year 1 Semester 2']);
  });
});
