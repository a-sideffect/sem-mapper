import { describe, expect, it } from 'vitest';
import { syntheticCatalogueFile, syntheticProgramme } from './helpers/syntheticProgramme';
import { buildDegreeAudit } from '../src/domain/audit';
import type { Plan, PlanModule, Programme, Settings, Term } from '../src/domain/model';
import { emptyPlan } from '../src/domain/plan/edit';
import { orderTerms } from '../src/domain/plan/termOrder';
import { createDefaultTemplateRegistry, ruleParams, type RequirementInstance } from '../src/domain/requirements';
import { createRuleContext } from '../src/domain/rules/Rule';
import { degreeAudit } from '../src/domain/rules/audit.rules';
import { requirementFacts } from '../src/domain/rules/facts';
import { factsFromAudit } from '../src/domain/rules/requirement-checks.rule';
import { createDefaultRegistry } from '../src/domain/rules/registrations';

/**
 * Parity gate for the move onto requirement templates: the audit's own bucket and MPE verdicts must agree with what the template
 * registry says about the same instances, for the programme the app ships with. These are the numbers the v1 rule code used to
 * hold on its own.
 */
const catalogue = syntheticCatalogueFile.modules;
const settings: Settings = syntheticProgramme.defaults;
const registry = createDefaultTemplateRegistry();
let n = 0;
const mod = (code: string): PlanModule => {
  const def = catalogue.find((m) => m.code === code)!;
  return { id: `p${++n}-${code}`, code, title: def.title, au: def.au, type: def.type, gradingType: 'letter', status: 'planned' };
};
const term = (slot: Term['slot'], ...modules: PlanModule[]): Term => ({ id: `t-${slot}`, kind: 'regular', slot, label: String(slot), mode: 'normal', overloadApproved: false, overloadCap: null, modules });
const planOf = (...terms: Term[]): Plan => ({ ...emptyPlan('main', syntheticProgramme.id), terms });
const codes = (pred: (m: (typeof catalogue)[number]) => boolean) => catalogue.filter(pred).map((m) => m.code);
const core = codes((m) => m.bucketId === 'core' && m.parts === undefined);
const mpe4 = codes((m) => m.mpeList && m.type === 'MPE' && m.level === 4 && m.offering.s1 !== 'no');
const mpe3 = codes((m) => m.mpeList && m.type === 'MPE' && m.level === 3);

function both(plan: Plan, programme: Programme = syntheticProgramme, s: Settings = settings) {
  const ctx = createRuleContext({ plan, programme, settings: s, catalogue });
  const audit = ctx.derived(degreeAudit);
  const outcomes = registry.evaluateAll(factsFromAudit(audit, ctx.derived(requirementFacts)), ruleParams(programme, s).requirements);
  return { audit, outcomes, ctx };
}
const failingMinAU = (outcomes: ReturnType<typeof both>['outcomes'], leaves: string[]) =>
  outcomes
    .filter((o) => o.template === 'minAU' && o.severity === 'fail')
    .map((o) => (o.instanceId.startsWith('bucket-') ? o.instanceId.slice('bucket-'.length) : ''))
    .filter((b) => leaves.includes(b))
    .sort();

const plans: [string, Plan][] = [
  ['an empty plan', planOf()],
  ['Core only', planOf(term('Y1S1', ...core.map(mod)))],
  ['Core with one module missing', planOf(term('Y1S1', ...core.slice(1).map(mod)))],
  ['six level 4 MPEs', planOf(term('Y4S1', ...mpe4.slice(0, 6).map(mod)))],
  ['five level 4 MPEs', planOf(term('Y4S1', ...mpe4.slice(0, 5).map(mod)))],
  ['six MPEs of which only three are level 4', planOf(term('Y4S1', ...mpe4.slice(0, 3).map(mod), ...mpe3.slice(0, 3).map(mod)))],
  ['seven level 4 MPEs (one spills into BDE)', planOf(term('Y4S1', ...mpe4.slice(0, 7).map(mod)))],
];

describe('the audit and the requirement templates agree (CE data)', () => {
  const leaves = ['core', 'mpe', 'icc.common', 'icc.professional', 'icc.csl', 'bde'];

  it.each(plans)('bucket minimums: %s', (_name, plan) => {
    const { audit, outcomes } = both(plan);
    const auditFails = audit.unmet.filter((u) => u.kind === 'bucket').map((u) => u.bucketId as string).sort();
    expect(failingMinAU(outcomes, leaves)).toEqual(auditFails);
  });

  it.each(plans)('bucket AU progress: %s', (_name, plan) => {
    const { audit, outcomes } = both(plan);
    for (const b of audit.buckets.flatMap((x) => x.children ?? [x])) {
      const o = outcomes.find((x) => x.instanceId === `bucket-${b.id}`);
      expect(o?.progress, b.id).toEqual({ have: b.planned, need: b.required, unit: 'AU' });
    }
  });

  it.each(plans)('MPE count and level: %s', (_name, plan) => {
    const { audit, outcomes } = both(plan);
    const count = outcomes.find((o) => o.instanceId === 'mpe-count')!;
    const level = outcomes.find((o) => o.instanceId === 'mpe-level-4')!;
    const auditShort = audit.unmet.some((u) => u.kind === 'mpe-slot');
    expect(count.severity === 'fail' || level.severity === 'fail').toBe(auditShort);
  });

  it.each(plans)('spill into BDE: %s', (_name, plan) => {
    const { audit, outcomes } = both(plan);
    const spill = outcomes.find((o) => o.instanceId === 'mpe-spill')!;
    const spilled = audit.assignment.modules.filter((m) => m.how === 'mpe-spill').reduce((a, m) => a + m.au, 0);
    expect(spill.detail?.spilledAU).toBe(spilled);
  });

  it('the seven-MPE plan really spills one course', () => {
    const { audit } = both(plans[6]![1]);
    expect(audit.assignment.modules.filter((m) => m.how === 'mpe-spill')).toHaveLength(1);
  });
});

describe('requirement edits reach the rules', () => {
  const sixWithThreeAt4 = planOf(term('Y4S1', ...mpe4.slice(0, 3).map(mod), ...mpe3.slice(0, 3).map(mod)));

  it('an edit to a number changes the audit message, and the programme itself is untouched', () => {
    const before = both(sixWithThreeAt4).audit.unmet.find((u) => u.kind === 'mpe-slot')?.message;
    expect(before).toContain('At least 4 of the 6 must be QA4xxx (3 so far)');
    const edited: Settings = { ...settings, requirementOverrides: { 'mpe-level-4': { n: 5 }, 'mpe-count': { n: 7 } } };
    const after = both(sixWithThreeAt4, syntheticProgramme, edited).audit.unmet.find((u) => u.kind === 'mpe-slot')?.message;
    expect(after).toContain('At least 5 of the 7 must be QA4xxx');
    expect(syntheticProgramme.requirements.find((r) => r.id === 'mpe-level-4')?.params).toMatchObject({ n: 4 });
  });

  it('a bucket minimum edit changes the shortfall', () => {
    const edited: Settings = { ...settings, requirementOverrides: { 'bucket-core': { n: 70 } } };
    const { audit } = both(planOf(term('Y1S1', ...core.map(mod))), syntheticProgramme, edited);
    expect(audit.unmet.find((u) => u.bucketId === 'core')?.message).toContain('of 70 AU planned');
  });

  it('a different programme is just different requirement data: no CE number is left in the rule code', () => {
    const other: Programme = {
      ...syntheticProgramme,
      requirements: syntheticProgramme.requirements.map((r) => (r.id === 'mpe-count' ? { ...r, params: { bucket: 'mpe', n: 3 } } : r.id === 'mpe-level-4' ? { ...r, params: { bucket: 'mpe', codePattern: 'QA4*', n: 1 } } : r)),
    };
    const { audit } = both(planOf(term('Y4S1', ...mpe4.slice(0, 3).map(mod))), other);
    expect(audit.unmet.some((u) => u.kind === 'mpe-slot')).toBe(true); // the six slots still exist: slots are data too
    expect(audit.rules.slotRule?.count).toBe(3);
    expect(ruleParams(other, {}).slotRule?.levels[0]?.n).toBe(1);
  });
});

describe('requirement-checks: requirements no dedicated rule covers', () => {
  const alt: RequirementInstance = {
    id: 'final-choice',
    template: 'alternativePaths',
    label: 'Final requirement',
    params: {
      paths: [
        { id: 'a', label: 'Three BDE courses', requirements: [{ id: 'a1', template: 'slotCount', params: { bucket: 'bde', n: 3 } }] },
        { id: 'b', label: 'One Core AU', requirements: [{ id: 'b1', template: 'minAU', params: { bucket: 'core', n: 1 } }] },
      ],
    },
  };
  const withAlt: Programme = { ...syntheticProgramme, requirements: [...syntheticProgramme.requirements, alt] };
  const results = (plan: Plan, programme: Programme) =>
    createDefaultRegistry().run(createRuleContext({ plan, programme, settings, catalogue }), 'audit').filter((r) => r.ruleId === 'requirement-checks');

  it('passes with a note when the programme has nothing extra', () => {
    expect(results(planOf(), syntheticProgramme).map((r) => r.severity)).toEqual(['pass']);
  });

  it('runs an alternativePaths requirement: fails when no path is met, passes when one is', () => {
    const fail = results(planOf(), withAlt);
    expect(fail).toHaveLength(1);
    expect(fail[0]?.severity).toBe('fail');
    expect(fail[0]?.message).toContain('Final requirement: no path is met');
    expect(results(planOf(term('Y1S1', mod(core[0]!))), withAlt)[0]?.severity).toBe('pass');
  });

  it('does not run the requirements the dedicated rules already cover twice', () => {
    expect(results(planOf(), withAlt).every((r) => !/Total|MPE|Core:/.test(r.message) || r.message.startsWith('Final requirement'))).toBe(true);
  });

  it('warns about a requirement of a kind this app does not know, instead of failing silently', () => {
    const unknown: Programme = { ...syntheticProgramme, requirements: [...syntheticProgramme.requirements, { id: 'x', template: 'quantum', label: 'Odd', params: {} }] };
    const r = results(planOf(), unknown);
    expect(r[0]?.severity).toBe('warn');
    expect(r[0]?.message).toContain('unknown template');
  });

  it('is part of the Graduation Check rules and runs in the audit scope only', () => {
    const rule = createDefaultRegistry().all().find((r) => r.id === 'requirement-checks');
    expect(rule?.scope).toBe('audit');
  });
});

// keep the unused-helper import honest: buildDegreeAudit is the public entry the services use
void buildDegreeAudit;
void orderTerms;
