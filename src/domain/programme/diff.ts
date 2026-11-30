import type { BucketDef, ModuleDef, Programme, SlotDef, TemplateItem, TermTemplate } from '../model';
import { formatNode, parsePrereq } from '../prereq';
import { createDefaultTemplateRegistry } from '../requirements/registrations';
import type { RequirementInstance } from '../requirements/types';
import { normaliseText } from '../import/text';

/**
 * Differences between two versions of one programme (same cohort), as separate items the student accepts one by one. What counts
 * as a difference is the MEANING: "P-Series" against "Professional Series", "(co-req)" against "(co-requisite)", or a changed
 * space or dash are NOT changes, because the type goes through the type table, a prerequisite is compared as a parsed tree and
 * text is compared after tidying. Each item says what it affects, and whether it touches modules or requirements the current
 * plan uses.
 */

export interface VersionContent {
  programme: Programme;
  modules: ModuleDef[];
}

export type ChangeKind =
  | 'module-added'
  | 'module-removed'
  | 'module-changed'
  | 'bucket-added'
  | 'bucket-removed'
  | 'bucket-changed'
  | 'schedule-added'
  | 'schedule-removed'
  | 'slot-changed'
  | 'schedule-changed'
  | 'requirement-added'
  | 'requirement-removed'
  | 'requirement-changed'
  | 'specialisation-added'
  | 'specialisation-removed'
  | 'specialisation-changed'
  | 'note-added'
  | 'note-removed';

export interface ChangeItem {
  /** Stable for a given pair of versions: the kind, the thing and the field. */
  id: string;
  kind: ChangeKind;
  /** A module code, bucket id, "Y3S1 MPE-1", requirement id... */
  target: string;
  field?: string;
  summary: string;
  before?: string;
  after?: string;
  /** The change touches something the current plan uses (a module in the plan, or the rules the audit runs on). */
  affectsPlan: boolean;
}

const norm = (s: string) => normaliseText(s).toLowerCase();
const show = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));

const registry = createDefaultTemplateRegistry();
/** A requirement in words ("At least 68 AU in core"), falling back to its settings when the template cannot describe it. */
const said = (r: RequirementInstance): string => {
  const t = registry.get(r.template);
  if (!t || t.validate(r.params).length > 0) return show(r.params);
  try {
    return t.describe(r.params);
  } catch {
    return show(r.params);
  }
};

/** A prerequisite as its meaning: the parsed tree written back, so wording variants of the same prerequisite are equal. */
function prereqKey(raw: string): string {
  const t = normaliseText(raw);
  if (t === '' || /^nil$/i.test(t)) return '';
  const p = parsePrereq(t);
  return p.kind === 'tree' ? formatNode(p.root) : p.kind === 'none' ? '' : `raw:${t.toLowerCase()}`;
}

const MODULE_FIELDS: { field: keyof ModuleDef; label: string; key: (m: ModuleDef) => string; shown: (m: ModuleDef) => string }[] = [
  { field: 'title', label: 'title', key: (m) => norm(m.title), shown: (m) => m.title },
  { field: 'au', label: 'AU', key: (m) => String(m.au), shown: (m) => String(m.au) },
  { field: 'parts', label: 'parts', key: (m) => String(m.parts ?? 1), shown: (m) => String(m.parts ?? 1) },
  { field: 'type', label: 'type', key: (m) => `${m.type}|${m.bucketId ?? ''}`, shown: (m) => `${m.type}${m.bucketId ? ` (${m.bucketId})` : ''}` },
  { field: 'offering', label: 'offering', key: (m) => `${m.offering.s1}/${m.offering.s2}`, shown: (m) => `S1 ${m.offering.s1}, S2 ${m.offering.s2}` },
  { field: 'prereq', label: 'prerequisite', key: (m) => prereqKey(m.prereq.raw), shown: (m) => m.prereq.raw || 'none' },
  { field: 'specialisations', label: 'specialisations', key: (m) => [...m.specialisations].sort().join(','), shown: (m) => m.specialisations.join(', ') || 'none' },
  { field: 'mpeList', label: 'on the MPE list', key: (m) => String(m.mpeList), shown: (m) => String(m.mpeList) },
];

const flat = (bs: readonly BucketDef[]): BucketDef[] => bs.flatMap((b) => [b, ...flat(b.children ?? [])]);
const itemKey = (i: TemplateItem): string => (i.kind === 'module' ? `module ${i.code}${i.part ? ` part ${i.part}` : ''}` : i.kind === 'mpe-slot' ? `slot ${i.slotId}` : i.kind === 'csl' ? `CSL part ${i.part}` : 'BDE slot');
const itemAU = (i: TemplateItem): number => i.au;

/**
 * What the new file covers. A file with only a schedule says nothing about MPE lists, so the lists, specialisations, offerings
 * and list notes are not compared (they are not "removed"); a file with only lists says nothing about the schedule.
 */
export interface DiffScope {
  schedule: boolean;
  lists: boolean;
}

const LIST_FIELDS = new Set<string>(['offering', 'specialisations', 'mpeList']);

export function diffVersions(base: VersionContent, next: VersionContent, planCodes: ReadonlySet<string> = new Set(), scope: DiffScope = { schedule: true, lists: true }): ChangeItem[] {
  const out: ChangeItem[] = [];
  const planHasModules = planCodes.size > 0;
  const add = (c: ChangeItem) => out.push(c);

  // ---- modules ---------------------------------------------------------------------------------------------------------
  const baseMods = new Map(base.modules.map((m) => [m.code, m]));
  const nextMods = new Map(next.modules.map((m) => [m.code, m]));
  for (const m of next.modules) {
    const b = baseMods.get(m.code);
    if (!b) {
      add({ id: `module-added:${m.code}`, kind: 'module-added', target: m.code, summary: `${m.code} ${m.title} is added (${m.type}, ${m.au} AU).`, affectsPlan: planCodes.has(m.code) });
      continue;
    }
    for (const f of MODULE_FIELDS) {
      if (!scope.lists && LIST_FIELDS.has(f.field)) continue;
      if (!scope.schedule && !LIST_FIELDS.has(f.field) && b.source === 'schedule') continue;
      if (f.key(b) !== f.key(m)) {
        add({ id: `module-changed:${m.code}:${f.field}`, kind: 'module-changed', target: m.code, field: f.field, summary: `${m.code}: ${f.label} changes.`, before: f.shown(b), after: f.shown(m), affectsPlan: planCodes.has(m.code) });
      }
    }
  }
  for (const b of base.modules) {
    if ((b.source === 'mpe-list' && !scope.lists) || (b.source === 'schedule' && !scope.schedule)) continue;
    if (!nextMods.has(b.code)) add({ id: `module-removed:${b.code}`, kind: 'module-removed', target: b.code, summary: `${b.code} ${b.title} is removed.`, affectsPlan: planCodes.has(b.code) });
  }

  // ---- buckets ---------------------------------------------------------------------------------------------------------
  if (scope.schedule) {
    const baseB = new Map(flat(base.programme.buckets).map((b) => [b.id, b]));
    const nextB = new Map(flat(next.programme.buckets).map((b) => [b.id, b]));
    for (const [id, b] of nextB) {
      const o = baseB.get(id);
      if (!o) add({ id: `bucket-added:${id}`, kind: 'bucket-added', target: id, summary: `${b.label} is added with a minimum of ${b.requiredAU} AU.`, affectsPlan: planHasModules });
      else if (o.requiredAU !== b.requiredAU) add({ id: `bucket-changed:${id}`, kind: 'bucket-changed', target: id, field: 'requiredAU', summary: `${b.label}: the minimum changes.`, before: `${o.requiredAU} AU`, after: `${b.requiredAU} AU`, affectsPlan: planHasModules });
    }
    for (const [id, o] of baseB) if (!nextB.has(id)) add({ id: `bucket-removed:${id}`, kind: 'bucket-removed', target: id, summary: `${o.label} is removed.`, affectsPlan: planHasModules });
  }

  // ---- the recommended schedule ----------------------------------------------------------------------------------------
  if (scope.schedule) {
    const cells = (t: readonly TermTemplate[]) => new Map(t.flatMap((tt) => tt.items.map((i) => [`${tt.slot} ${itemKey(i)}`, { slot: tt.slot, item: i }] as const)));
    const baseT = cells(base.programme.template);
    const nextT = cells(next.programme.template);
    for (const [k, n] of nextT) {
      const o = baseT.get(k);
      if (!o) add({ id: `schedule-added:${k}`, kind: 'schedule-added', target: k, summary: `${itemKey(n.item)} is added to ${n.slot} (${itemAU(n.item)} AU).`, affectsPlan: n.item.kind === 'module' && planCodes.has(n.item.code) });
      else if (itemAU(o.item) !== itemAU(n.item)) add({ id: `schedule-changed:${k}`, kind: 'schedule-changed', target: k, field: 'au', summary: `${itemKey(n.item)} in ${n.slot}: the AU change.`, before: `${itemAU(o.item)} AU`, after: `${itemAU(n.item)} AU`, affectsPlan: n.item.kind === 'module' && planCodes.has(n.item.code) });
    }
    for (const [k, o] of baseT) if (!nextT.has(k)) add({ id: `schedule-removed:${k}`, kind: 'schedule-removed', target: k, summary: `${itemKey(o.item)} is removed from ${o.slot}.`, affectsPlan: o.item.kind === 'module' && planCodes.has(o.item.code) });
    const baseSl = new Map(base.programme.slots.map((x) => [x.id, x]));
    for (const n of next.programme.slots) {
      const o = baseSl.get(n.id);
      if (!o) continue;
      const diffs: string[] = [];
      if (prereqKey(o.prereq ?? '') !== prereqKey(n.prereq ?? '')) diffs.push('prerequisite');
      if ([...(o.codePatterns ?? [])].sort().join('/') !== [...(n.codePatterns ?? [])].sort().join('/')) diffs.push('code pattern');
      if (diffs.length > 0) {
        add({ id: `slot-changed:${n.id}`, kind: 'slot-changed', target: n.id, summary: `${n.id}: the ${diffs.join(' and ')} changes.`, before: `${o.prereq || o.remark || ''}${o.codePatterns?.length ? ` [${o.codePatterns.join('/')}]` : ''}`.trim(), after: `${n.prereq || n.remark || ''}${n.codePatterns?.length ? ` [${n.codePatterns.join('/')}]` : ''}`.trim(), affectsPlan: planHasModules });
      }
    }
  }

  // ---- requirements ----------------------------------------------------------------------------------------------------
  // a requirement is compared when the new file covers what it is about: lists for an award, the schedule for the rest
  const inScope = (r: RequirementInstance) => (r.template === 'award' ? scope.lists : scope.schedule);
  const baseR = new Map(base.programme.requirements.filter(inScope).map((r) => [r.id, r]));
  const nextR = new Map(next.programme.requirements.filter(inScope).map((r) => [r.id, r]));
  const rLabel = (r: RequirementInstance) => r.label ?? r.id;
  for (const [id, r] of nextR) {
    const o = baseR.get(id);
    if (!o) add({ id: `requirement-added:${id}`, kind: 'requirement-added', target: id, summary: `The requirement "${rLabel(r)}" is added.`, affectsPlan: planHasModules });
    else if (JSON.stringify(o.params) !== JSON.stringify(r.params) || o.template !== r.template) {
      add({ id: `requirement-changed:${id}`, kind: 'requirement-changed', target: id, summary: `The requirement "${rLabel(r)}" changes.`, before: said(o), after: said(r), affectsPlan: planHasModules });
    }
  }
  for (const [id, o] of baseR) if (!nextR.has(id)) add({ id: `requirement-removed:${id}`, kind: 'requirement-removed', target: id, summary: `The requirement "${rLabel(o)}" is removed.`, affectsPlan: planHasModules });

  // ---- specialisation lists ----------------------------------------------------------------------------------------------
  if (scope.lists) {
    const baseS = new Map(base.programme.specialisations.map((s) => [s.id, s]));
    const nextS = new Map(next.programme.specialisations.map((s) => [s.id, s]));
    for (const [id, s] of nextS) {
      const o = baseS.get(id);
      if (!o) add({ id: `specialisation-added:${id}`, kind: 'specialisation-added', target: id, summary: `The specialisation ${s.name} is added.`, affectsPlan: planHasModules });
      else if ([...o.moduleCodes].sort().join() !== [...s.moduleCodes].sort().join()) {
        add({ id: `specialisation-changed:${id}`, kind: 'specialisation-changed', target: id, summary: `${s.name}: its list of modules changes.`, before: o.moduleCodes.join(', '), after: s.moduleCodes.join(', '), affectsPlan: s.moduleCodes.concat(o.moduleCodes).some((c) => planCodes.has(c)) });
      }
    }
    for (const [id, o] of baseS) if (!nextS.has(id)) add({ id: `specialisation-removed:${id}`, kind: 'specialisation-removed', target: id, summary: `The specialisation ${o.name} is removed.`, affectsPlan: planHasModules });
  }

  // ---- notes (sentences) -----------------------------------------------------------------------------------------------
  for (const [group, label] of [['curriculum', 'curriculum'], ['mpeList', 'MPE list']] as const) {
    if (group === 'mpeList' ? !scope.lists : !scope.schedule) continue;
    const bn = new Set(base.programme.notes[group].map(norm));
    const nn = new Set(next.programme.notes[group].map(norm));
    for (const t of next.programme.notes[group]) if (!bn.has(norm(t))) add({ id: `note-added:${group}:${norm(t)}`, kind: 'note-added', target: group, summary: `A ${label} note is added.`, after: t, affectsPlan: false });
    for (const t of base.programme.notes[group]) if (!nn.has(norm(t))) add({ id: `note-removed:${group}:${norm(t)}`, kind: 'note-removed', target: group, summary: `A ${label} note is missing from the new file.`, before: t, affectsPlan: false });
  }
  return out;
}

/**
 * The base version with the accepted changes applied, taking each accepted item's new value from `next`. Anything not accepted
 * stays exactly as it was. The result is a new version's content; the base is never modified.
 */
export function applyChanges(base: VersionContent, next: VersionContent, items: readonly ChangeItem[], accepted: ReadonlySet<string>): VersionContent {
  const programme: Programme = JSON.parse(JSON.stringify(base.programme)) as Programme;
  let modules: ModuleDef[] = JSON.parse(JSON.stringify(base.modules)) as ModuleDef[];
  const nextMod = new Map(next.modules.map((m) => [m.code, m]));
  const nextBuckets = new Map(flat(next.programme.buckets).map((b) => [b.id, b]));
  const bucketsOf = flat(programme.buckets);
  const nextRequirements = new Map(next.programme.requirements.map((r) => [r.id, r]));
  const nextSpecs = new Map(next.programme.specialisations.map((s) => [s.id, s]));

  for (const c of items) {
    if (!accepted.has(c.id)) continue;
    switch (c.kind) {
      case 'module-added': {
        const m = nextMod.get(c.target);
        if (m && !modules.some((x) => x.code === m.code)) modules.push(JSON.parse(JSON.stringify(m)) as ModuleDef);
        break;
      }
      case 'module-removed':
        modules = modules.filter((m) => m.code !== c.target);
        break;
      case 'module-changed': {
        const m = modules.find((x) => x.code === c.target);
        const n = nextMod.get(c.target);
        if (m && n && c.field) {
          const f = c.field as keyof ModuleDef;
          if (f === 'type') {
            m.type = n.type;
            m.bucketId = n.bucketId;
            m.sheetType = n.sheetType;
          } else if (n[f] === undefined) delete (m as unknown as Record<string, unknown>)[f];
          else (m as unknown as Record<string, unknown>)[f] = JSON.parse(JSON.stringify(n[f]));
        }
        break;
      }
      case 'bucket-changed': {
        const b = bucketsOf.find((x) => x.id === c.target);
        const n = nextBuckets.get(c.target);
        if (b && n) b.requiredAU = n.requiredAU;
        break;
      }
      case 'bucket-added': {
        const n = flat(next.programme.buckets).find((x) => x.id === c.target);
        const parent = flat(next.programme.buckets).find((x) => x.children?.some((k) => k.id === c.target));
        if (n && !bucketsOf.some((x) => x.id === n.id)) {
          const copy = JSON.parse(JSON.stringify(n)) as BucketDef;
          const into = parent ? bucketsOf.find((x) => x.id === parent.id) : undefined;
          if (into) (into.children ??= []).push(copy);
          else programme.buckets.push(copy);
        }
        break;
      }
      case 'bucket-removed': {
        const drop = (bs: BucketDef[]): BucketDef[] => bs.filter((b) => b.id !== c.target).map((b) => (b.children ? { ...b, children: drop(b.children) } : b));
        programme.buckets = drop(programme.buckets);
        break;
      }
      case 'schedule-added':
      case 'schedule-changed':
      case 'schedule-removed': {
        const [slot] = c.target.split(' ');
        const key = c.target;
        const keyOf = (t: TermTemplate, i: TemplateItem) => `${t.slot} ${itemKey(i)}`;
        if (c.kind === 'schedule-removed') {
          for (const t of programme.template) t.items = t.items.filter((i) => keyOf(t, i) !== key);
          programme.template = programme.template.filter((t) => t.items.length > 0);
          programme.slots = programme.slots.filter((s) => !(s.termSlot === slot && key.endsWith(s.id.startsWith('CSL-') ? `CSL part ${s.part}` : s.id.startsWith('BDE-') ? 'BDE slot' : `slot ${s.id}`)));
          break;
        }
        const nt = next.programme.template.find((t) => t.slot === slot);
        const item = nt?.items.find((i) => keyOf(nt, i) === key);
        if (!nt || !item) break;
        let t = programme.template.find((x) => x.slot === slot);
        if (!t) {
          t = { slot: nt.slot, items: [] };
          programme.template.push(t);
          programme.template.sort((a, b) => a.slot.localeCompare(b.slot));
        }
        const at = t.items.findIndex((i) => keyOf(t as TermTemplate, i) === key);
        if (at >= 0) t.items[at] = JSON.parse(JSON.stringify(item)) as TemplateItem;
        else t.items.push(JSON.parse(JSON.stringify(item)) as TemplateItem);
        // a place to fill in comes with its slot definition
        const slotDef: SlotDef | undefined = next.programme.slots.find((s) => s.termSlot === slot && (item.kind === 'mpe-slot' ? s.id === item.slotId : item.kind === 'csl' ? s.id === `CSL-${item.part}` : item.kind === 'bde-slot' && s.kind === 'bde' && !programme.slots.some((p) => p.id === s.id)));
        if (slotDef) {
          const i = programme.slots.findIndex((s) => s.id === slotDef.id);
          if (i >= 0) programme.slots[i] = JSON.parse(JSON.stringify(slotDef)) as SlotDef;
          else programme.slots.push(JSON.parse(JSON.stringify(slotDef)) as SlotDef);
        }
        break;
      }
      case 'slot-changed': {
        const n = next.programme.slots.find((x) => x.id === c.target);
        const i = programme.slots.findIndex((x) => x.id === c.target);
        if (n && i >= 0) programme.slots[i] = { ...JSON.parse(JSON.stringify(n)) as SlotDef, termSlot: (programme.slots[i] as SlotDef).termSlot };
        break;
      }
      case 'requirement-added':
      case 'requirement-changed': {
        const r = nextRequirements.get(c.target);
        if (!r) break;
        const i = programme.requirements.findIndex((x) => x.id === c.target);
        if (i >= 0) programme.requirements[i] = JSON.parse(JSON.stringify(r)) as RequirementInstance;
        else programme.requirements.push(JSON.parse(JSON.stringify(r)) as RequirementInstance);
        break;
      }
      case 'requirement-removed':
        programme.requirements = programme.requirements.filter((r) => r.id !== c.target);
        break;
      case 'specialisation-added':
      case 'specialisation-changed': {
        const s = nextSpecs.get(c.target);
        if (!s) break;
        const i = programme.specialisations.findIndex((x) => x.id === c.target);
        if (i >= 0) programme.specialisations[i] = JSON.parse(JSON.stringify(s)) as Programme['specialisations'][number];
        else programme.specialisations.push(JSON.parse(JSON.stringify(s)) as Programme['specialisations'][number]);
        break;
      }
      case 'specialisation-removed':
        programme.specialisations = programme.specialisations.filter((s) => s.id !== c.target);
        break;
      case 'note-added': {
        const group = c.target as 'curriculum' | 'mpeList';
        if (c.after !== undefined && !programme.notes[group].some((t) => norm(t) === norm(c.after as string))) programme.notes[group].push(c.after);
        break;
      }
      case 'note-removed': {
        const group = c.target as 'curriculum' | 'mpeList';
        programme.notes[group] = programme.notes[group].filter((t) => norm(t) !== norm(c.before ?? ''));
        break;
      }
    }
  }
  // the stated total follows its requirement
  if (accepted.has('requirement-changed:total') || accepted.has('requirement-added:total')) programme.totalAU = next.programme.totalAU;
  return { programme, modules };
}

/** Which of the plan's modules (codes) a change touches, for the "affects your plan" mark. */
export const planCodesOf = (plan: { terms: readonly { modules: readonly { code: string }[] }[] }): Set<string> =>
  new Set(plan.terms.flatMap((t) => t.modules.map((m) => m.code.trim().toUpperCase()).filter((c) => c !== '')));
