import { REGULAR_SLOTS, type BucketDef, type ModuleDef, type ModuleType, type Plan, type PlanModule, type Programme, type RegularSlot, type Settings, type TemplateItem } from '../model';
import { ruleParams } from '../requirements/resolve';
import { addRegularTerm, type NextId } from './planEdit';

/** The last regular semester of the programme: the last one its recommended schedule uses (a three-year programme ends earlier), else Year 4 Semester 2. */
export function lastRegularSlot(programme: Pick<Programme, 'template'>): RegularSlot {
  const used = programme.template.map((t) => REGULAR_SLOTS.indexOf(t.slot)).filter((i) => i >= 0);
  return REGULAR_SLOTS[used.length > 0 ? Math.max(...used) : REGULAR_SLOTS.length - 1] as RegularSlot;
}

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

/** What an empty CSL part is called and counted as: the programme's own bucket label and type (never a fixed name). */
interface CslFacts {
  au(part: number): number | null;
  label: string;
  type: ModuleType;
}

const flatBuckets = (bs: readonly BucketDef[]): BucketDef[] => bs.flatMap((b) => [b, ...flatBuckets(b.children ?? [])]);

function placeholder(item: Exclude<TemplateItem, { kind: 'module' }>, id: string, csl: CslFacts): PlanModule {
  // CSL: the AU of each part follows the programme setting (which part carries them); the schedule's own figure is the fallback.
  const au = item.kind === 'csl' ? csl.au(item.part) ?? item.au : item.au;
  const base = { id, code: '', status: 'planned', au } as const;
  if (item.kind === 'mpe-slot') return { ...base, gradingType: 'letter', title: `MPE slot (${item.slotId})`, type: 'MPE' };
  if (item.kind === 'bde-slot') return { ...base, gradingType: 'letter', title: 'BDE slot', type: 'BDE' };
  // CSL is pass/fail (confirmed by the student).
  return { ...base, gradingType: 'pass-fail', title: `${csl.label}, part ${item.part}`, type: csl.type, part: item.part };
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
  const cslRule = ruleParams(programme, settings).csl;
  const cslBucketId = cslRule?.bucket;
  const csl: CslFacts = {
    au: (part) => (cslRule ? (part === cslRule.countedInPart ? cslRule.totalAU : 0) : null),
    label: flatBuckets(programme.buckets).find((b) => b.id === cslBucketId)?.label ?? cslRule?.name ?? 'CSL',
    type: Object.values(programme.typeMap).find((t) => t.bucketId === cslBucketId)?.type ?? 'ICC',
  };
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
        mods.push(placeholder(item, nextId('m'), csl));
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
