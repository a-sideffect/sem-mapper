import type { ModuleDef, ModuleType, Plan, PlanModule, Programme, Settings, TemplateItem } from '../model';
import { ruleParams } from '../requirements/resolve';
import { addRegularTerm, type NextId } from './planEdit';

export interface TemplateFill {
  plan: Plan;
  /** Modules and placeholder slots added. */
  added: number;
  /** Slots that got modules from the recommended schedule. */
  filledSlots: string[];
  /** Slots left alone because the plan already has modules in them. */
  skippedSlots: string[];
  /** Template modules not added because the plan already has them somewhere (e.g. imported from a transcript). */
  alreadyPresent: string[];
}

const keyOf = (code: string, part: number | undefined) => `${code.toUpperCase()}|${part ?? ''}`;

function placeholder(item: Exclude<TemplateItem, { kind: 'module' }>, id: string, cslAU: (part: number) => number | null): PlanModule {
  // CSL: the AU of each part follows the programme setting (which part carries them); the schedule's own figure is the fallback.
  const au = item.kind === 'csl' ? cslAU(item.part) ?? item.au : item.au;
  const base = { id, code: '', status: 'planned', au } as const;
  if (item.kind === 'mpe-slot') return { ...base, gradingType: 'letter', title: `MPE slot (${item.slotId})`, type: 'MPE' };
  if (item.kind === 'bde-slot') return { ...base, gradingType: 'letter', title: 'BDE slot', type: 'BDE' };
  // CSL is pass/fail (confirmed by the student).
  return { ...base, gradingType: 'pass-fail', title: `Care, Serve, Learn (CSL), part ${item.part}`, type: 'ICC', part: item.part };
}

/**
 * Adds the programme's recommended schedule to the plan as PLANNED modules. A slot that already has modules is left
 * alone, and a module the plan already holds anywhere (same code and part) is not added again, so a transcript imported
 * first is never duplicated. Elective places in the schedule become empty placeholder slots the student fills later.
 * `typeOverrides` is the student's own code-to-type table (Settings.typeOverrides).
 */
export function fillFromTemplate(
  plan: Plan,
  programme: Programme,
  catalogue: ReadonlyMap<string, ModuleDef>,
  typeOverrides: Readonly<Record<string, ModuleType>>,
  nextId: NextId,
  settings: { requirementOverrides?: Settings['requirementOverrides'] } = {},
): TemplateFill {
  const csl = ruleParams(programme, settings).csl;
  const cslAU = (part: number): number | null => (csl ? (part === csl.countedInPart ? csl.totalAU : 0) : null);
  const present = new Set(plan.terms.flatMap((t) => t.modules.filter((m) => m.code).map((m) => keyOf(m.code, m.part))));
  let work = plan;
  let added = 0;
  const filledSlots: string[] = [];
  const skippedSlots: string[] = [];
  const alreadyPresent: string[] = [];

  for (const tpl of programme.template) {
    let term = work.terms.find((t) => t.slot === tpl.slot);
    if (term && term.modules.length > 0) {
      skippedSlots.push(tpl.slot);
      continue;
    }
    if (!term) {
      work = addRegularTerm(work, tpl.slot, nextId);
      term = work.terms.find((t) => t.slot === tpl.slot);
    }
    if (!term) continue;
    const mods: PlanModule[] = [];
    for (const item of tpl.items) {
      if (item.kind !== 'module') {
        mods.push(placeholder(item, nextId('m'), cslAU));
        continue;
      }
      const code = item.code.toUpperCase();
      if (present.has(keyOf(code, item.part))) {
        alreadyPresent.push(code);
        continue;
      }
      const def = catalogue.get(code);
      const mod: PlanModule = {
        id: nextId('m'),
        code,
        title: def?.title ?? code,
        au: item.au,
        type: typeOverrides[code] ?? def?.type ?? 'Core',
        gradingType: 'letter',
        status: 'planned',
      };
      if (item.part !== undefined) mod.part = item.part;
      mods.push(mod);
      present.add(keyOf(code, item.part));
    }
    added += mods.length;
    if (mods.length > 0) filledSlots.push(tpl.slot);
    const termId = term.id;
    work = { ...work, terms: work.terms.map((t) => (t.id === termId ? { ...t, modules: mods } : t)) };
  }
  return { plan: work, added, filledSlots, skippedSlots, alreadyPresent };
}
