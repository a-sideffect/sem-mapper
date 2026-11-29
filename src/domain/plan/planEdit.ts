import { isRegularSlot, type ModuleDef, type Plan, type PlanModule, type RegularSlot, type Term } from '../model';
import { buildModule, validateModuleInput, type ModuleInput } from './moduleInput';
import { orderTerms } from './termOrder';

/** Raised when an edit cannot be applied (unknown id, invalid form). The message is meant for the student. */
export class PlanEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanEditError';
  }
}

/** Makes a new id for the given prefix. The app layer supplies this (so tests can be predictable). */
export type NextId = (prefix: string) => string;

/** "Year 2 Semester 1" for Y2S1. */
export function slotLabel(slot: RegularSlot): string {
  return `Year ${slot[1]} Semester ${slot[3]}`;
}

function termIndex(plan: Plan, termId: string): number {
  const i = plan.terms.findIndex((t) => t.id === termId);
  if (i < 0) throw new PlanEditError('That term no longer exists.');
  return i;
}

function mapTerm(plan: Plan, termId: string, f: (t: Term) => Term): Plan {
  termIndex(plan, termId);
  return { ...plan, terms: plan.terms.map((t) => (t.id === termId ? f(t) : t)) };
}

function locate(plan: Plan, moduleId: string): { term: Term; mod: PlanModule } {
  for (const term of plan.terms) {
    const mod = term.modules.find((m) => m.id === moduleId);
    if (mod) return { term, mod };
  }
  throw new PlanEditError('That module no longer exists.');
}

// ---- terms -----------------------------------------------------------------------------------------------

/** Adds an empty regular term for a slot. */
export function addRegularTerm(plan: Plan, slot: RegularSlot, nextId: NextId): Plan {
  if (!isRegularSlot(slot)) throw new PlanEditError(`"${slot}" is not a semester slot.`);
  if (plan.terms.some((t) => t.slot === slot)) throw new PlanEditError(`${slot} already exists.`);
  const term: Term = {
    id: nextId('term'),
    kind: 'regular',
    slot,
    label: slotLabel(slot),
    mode: 'normal',
    overloadApproved: false,
    overloadCap: null,
    modules: [],
  };
  return { ...plan, terms: orderTerms([...plan.terms, term]) };
}

/** Adds an empty Special Term directly after `afterTermId`. */
export function addSpecialTerm(plan: Plan, afterTermId: string, label: string, nextId: NextId): Plan {
  termIndex(plan, afterTermId);
  const existing = plan.terms.filter((t) => t.kind === 'special').length;
  const term: Term = {
    id: nextId('term'),
    kind: 'special',
    afterTermId,
    label: label.trim() || `Special Term ${existing + 1}`,
    mode: 'normal',
    overloadApproved: false,
    overloadCap: null,
    modules: [],
  };
  return { ...plan, terms: orderTerms([...plan.terms, term]) };
}

/** Removes a term and everything in it. Special terms that were anchored to it move to the term before it. */
export function removeTerm(plan: Plan, termId: string): Plan {
  const ordered = orderTerms(plan.terms);
  const i = ordered.findIndex((t) => t.id === termId);
  if (i < 0) throw new PlanEditError('That term no longer exists.');
  const gone = ordered[i] as Term;
  const before = ordered[i - 1];
  const goneModules = new Set(gone.modules.map((m) => m.id));
  const terms = ordered
    .filter((t) => t.id !== termId)
    .map((t): Term => {
      if (t.kind !== 'special' || t.afterTermId !== termId) return t;
      const { afterTermId: _dropped, ...rest } = t;
      return before ? { ...rest, afterTermId: before.id } : rest;
    });
  for (const x of plan.exchangeMappings) if (x.termId === termId) goneModules.add(x.id);
  const without = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).filter(([id]) => !goneModules.has(id)));
  return {
    ...plan,
    terms: orderTerms(terms),
    bucketOverrides: without(plan.bucketOverrides),
    specialisationOverrides: without(plan.specialisationOverrides),
    exchangeMappings: plan.exchangeMappings.filter((x) => x.termId !== termId),
  };
}

export function renameTerm(plan: Plan, termId: string, label: string): Plan {
  const name = label.trim();
  if (!name) throw new PlanEditError('A term needs a name.');
  return mapTerm(plan, termId, (t) => ({ ...t, label: name }));
}

/** Sets the per-term "overload approved" toggle and the cap that applies when it is on (null = not entered yet). */
export function setOverload(plan: Plan, termId: string, approved: boolean, cap: number | null): Plan {
  if (cap !== null && (!Number.isFinite(cap) || cap <= 0)) throw new PlanEditError('The approved cap must be a number above 0.');
  return mapTerm(plan, termId, (t) => ({ ...t, overloadApproved: approved, overloadCap: cap }));
}

// ---- modules ---------------------------------------------------------------------------------------------

function checked(input: ModuleInput, opts?: { allowBlankCode?: boolean }): void {
  const problems = validateModuleInput(input, opts);
  if (problems.length > 0) throw new PlanEditError(problems.join(' '));
}

/** Adds a module to a term. */
export function addModule(plan: Plan, termId: string, input: ModuleInput, nextId: NextId): Plan {
  checked(input);
  const mod = buildModule(nextId('m'), input);
  return mapTerm(plan, termId, (t) => ({ ...t, modules: [...t.modules, mod] }));
}

/** Replaces a module's details (the id and its term stay). */
export function updateModule(plan: Plan, moduleId: string, input: ModuleInput): Plan {
  const { mod } = locate(plan, moduleId);
  checked(input, { allowBlankCode: mod.code === '' });
  return {
    ...plan,
    terms: plan.terms.map((t) => ({ ...t, modules: t.modules.map((m) => (m.id === moduleId ? buildModule(m.id, input, m) : m)) })),
  };
}

export function removeModule(plan: Plan, moduleId: string): Plan {
  locate(plan, moduleId);
  const without = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).filter(([id]) => id !== moduleId));
  return {
    ...plan,
    terms: plan.terms.map((t) => ({ ...t, modules: t.modules.filter((m) => m.id !== moduleId) })),
    bucketOverrides: without(plan.bucketOverrides),
    specialisationOverrides: without(plan.specialisationOverrides),
  };
}

/** Moves a module to the end of another term. Moving within the same term changes nothing. Never refuses on academic grounds. */
export function moveModule(plan: Plan, moduleId: string, toTermId: string): Plan {
  const { term, mod } = locate(plan, moduleId);
  termIndex(plan, toTermId);
  if (term.id === toTermId) return plan;
  return {
    ...plan,
    terms: plan.terms.map((t) => {
      if (t.id === term.id) return { ...t, modules: t.modules.filter((m) => m.id !== moduleId) };
      if (t.id === toTermId) return { ...t, modules: [...t.modules, mod] };
      return t;
    }),
  };
}

/** Sets the expected grade of a planned module ('' clears it). Used by the quick what-if selector. */
export function setExpectedGrade(plan: Plan, moduleId: string, grade: PlanModule['expectedGrade'] | ''): Plan {
  const { mod } = locate(plan, moduleId);
  if (mod.status !== 'planned') throw new PlanEditError('Only planned modules have an expected grade.');
  return {
    ...plan,
    terms: plan.terms.map((t) => ({
      ...t,
      modules: t.modules.map((m): PlanModule => {
        if (m.id !== moduleId) return m;
        const { expectedGrade: _old, ...rest } = m;
        return grade ? { ...rest, expectedGrade: grade } : rest;
      }),
    })),
  };
}

// ---- manual catalogue entries ------------------------------------------------------------------------------

/** Adds a hand-typed catalogue entry, or replaces the one with the same code. */
export function upsertManualModule(plan: Plan, def: ModuleDef): Plan {
  const code = def.code.toUpperCase();
  const rest = plan.manualModules.filter((m) => m.code.toUpperCase() !== code);
  return { ...plan, manualModules: [...rest, def] };
}

export function removeManualModule(plan: Plan, code: string): Plan {
  return { ...plan, manualModules: plan.manualModules.filter((m) => m.code.toUpperCase() !== code.toUpperCase()) };
}

// ---- audit overrides ---------------------------------------------------------------------------------------

/** Sets (or, with null, clears) the bucket the student chose for a module. `validBuckets` are the programme's leaf bucket ids. */
/** An override can point at a plan module or at an exchange host module (they share the id space). */
function assertCountable(plan: Plan, id: string): void {
  if (plan.exchangeMappings.some((x) => x.id === id)) return;
  locate(plan, id);
}

export function setBucketOverride(plan: Plan, moduleId: string, bucketId: string | null, validBuckets: readonly string[]): Plan {
  assertCountable(plan, moduleId);
  if (bucketId !== null && !validBuckets.includes(bucketId)) throw new PlanEditError(`"${bucketId}" is not a bucket of this programme.`);
  const { [moduleId]: _old, ...rest } = plan.bucketOverrides;
  return { ...plan, bucketOverrides: bucketId === null ? rest : { ...rest, [moduleId]: bucketId } };
}

/** Pins a module to one specialisation (it then counts toward that one only), or clears the pin with null. */
export function setSpecialisationOverride(plan: Plan, moduleId: string, specId: string | null, validSpecs: readonly string[]): Plan {
  assertCountable(plan, moduleId);
  if (specId !== null && !validSpecs.includes(specId)) throw new PlanEditError(`"${specId}" is not a specialisation of this programme.`);
  const { [moduleId]: _old, ...rest } = plan.specialisationOverrides;
  return { ...plan, specialisationOverrides: specId === null ? rest : { ...rest, [moduleId]: specId } };
}

/** Sets the specialisations the student aims for (in the order given, duplicates dropped). An empty list clears the choice. */
export function setTargetSpecialisations(plan: Plan, ids: readonly string[], validSpecs: readonly string[]): Plan {
  for (const id of ids) if (!validSpecs.includes(id)) throw new PlanEditError(`"${id}" is not a specialisation of this programme.`);
  const unique = ids.filter((id, i) => ids.indexOf(id) === i);
  const { targetSpecialisations: _old, ...rest } = plan;
  return unique.length === 0 ? rest : { ...rest, targetSpecialisations: unique };
}
