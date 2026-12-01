import { bucketRoles, plainLabel, type BucketProgress, type DegreeAudit } from '../audit';
import { withExchangeModules } from '../exchange/effective';
import type { ModuleDef, ModuleType, Plan, PlanModule, Programme, Settings, Term } from '../model';
import { termLoad } from '../plan/load';
import { matchesPattern } from '../requirements/match';
import { patternLabel } from '../requirements/resolve';
import { offeredIn, semesterOfSlot } from '../plan/offering';
import { evaluatePrereq, parsePrereq } from '../prereq';

/** One proposed change to the plan. Nothing is applied until the student approves it. */
export interface Suggestion {
  /** Stable within one result. */
  id: string;
  code: string;
  title: string;
  au: number;
  /** The category it would be added as. */
  type: ModuleType;
  /** What gap it fills, in words. */
  purpose: string;
  termId: string;
  termLabel: string;
  /** Set when it would take the place of an empty placeholder slot in that term. */
  fillsModuleId?: string;
  /**
   * Set when the module would be taken on EXCHANGE in that semester, as an equivalent of this NTU module. It is saved as a pending
   * exchange module with the host module still to be filled in.
   */
  exchange?: boolean;
  reasons: string[];
  /** Things the student should know before saying yes (a prerequisite that cannot be fully checked, an offering still TBC). */
  cautions: string[];
}

export interface SuggestResult {
  suggestions: Suggestion[];
  /** General remarks about how the suggestions were chosen. */
  notes: string[];
  /** Gaps nothing could be suggested for, with the reason. */
  unresolved: string[];
}

export interface SuggestInput {
  plan: Plan;
  /** Terms in schedule order. */
  terms: readonly Term[];
  catalogue: ReadonlyMap<string, ModuleDef>;
  programme: Programme;
  settings: Settings;
  audit: DegreeAudit;
}

const leaves = (b: BucketProgress): BucketProgress[] => (b.children ? b.children.flatMap(leaves) : [b]);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * Proposes modules to fill the plan's gaps: Core and ICC modules the plan is missing, MPEs for empty or placeholder MPE places,
 * and BDE AU. Each module is placed in a semester where it is offered (not "not offered"), its prerequisites are not unmet, and the
 * semester stays within its AU limit. Only semesters after the last one with completed modules are used, and internship and
 * exchange semesters are never given ordinary modules. MPEs lean toward the specialisations the student chose (or, with no choice, the suggested
 * ones), and toward SC4xxx while the minimum number of those is not yet reached.
 *
 * This only PROPOSES. Applying is a separate step the student takes, one suggestion at a time or all.
 */
export function suggestModules(input: SuggestInput): SuggestResult {
  const { plan, catalogue, programme, settings, audit } = input;
  const work: Term[] = input.terms.map((t) => ({ ...t, modules: [...t.modules] }));
  const unresolved: string[] = [];
  const notes: string[] = [];
  const suggestions: Suggestion[] = [];
  const internshipCode = (audit.rules.internship?.code ?? '').toUpperCase();
  const known = new Set(catalogue.keys());

  const lastCompleted = work.reduce((last, t, i) => (t.modules.some((m) => m.status === 'completed') ? i : last), -1);
  const isOpen = (t: Term, i: number) =>
    i > lastCompleted &&
    t.kind === 'regular' &&
    !!t.slot &&
    t.mode === 'normal' &&
    !t.modules.some((m) => m.code.trim().toUpperCase() === internshipCode) &&
    !plan.exchangeMappings.some((x) => x.termId === t.id);

  const exchangeCodes = new Set<string>();
  const isOpenExchange = (t: Term, i: number) =>
    i > lastCompleted && !!t.slot && (t.mode === 'exchange' || plan.exchangeMappings.some((x) => x.termId === t.id)) && !t.modules.some((m) => m.code.trim().toUpperCase() === internshipCode);

  const taken = () => {
    const codes = new Set<string>(exchangeCodes);
    for (const t of work) for (const m of t.modules) if (m.code.trim()) codes.add(m.code.trim().toUpperCase());
    for (const x of plan.exchangeMappings) if (x.target.kind === 'equivalent') codes.add(x.target.code.toUpperCase());
    return codes;
  };

  /** Whether `def` can go into `term` (replacing `replaceId`), and what to warn about. null = it cannot. */
  function fits(def: ModuleDef, type: ModuleType, term: Term, replaceId?: string): { cautions: string[]; load: number } | null {
    if (!term.slot) return null;
    const cautions: string[] = [];
    const flag = offeredIn(def.offering, semesterOfSlot(term.slot));
    if (flag === 'no') return null;
    if (flag === 'tbc') cautions.push(`Whether it is offered in ${term.label} is still TBC.`);
    const cand: PlanModule = { id: '__candidate', code: def.code, title: def.title, au: def.au, type, gradingType: 'letter', status: 'planned' };
    const changed: Term = { ...term, modules: [...term.modules.filter((m) => m.id !== replaceId), cand] };
    const load = termLoad(changed, settings);
    if (load.warn) return null;
    const trial = work.map((t) => (t.id === term.id ? changed : t));
    const ex = withExchangeModules(trial, plan, catalogue);
    const idx = ex.terms.findIndex((t) => t.id === term.id);
    const ev = evaluatePrereq(parsePrereq(def.prereq.raw), idx, { terms: ex.terms, known });
    if (ev.status === 'unmet') return null;
    if (ev.status === 'unknown') cautions.push('Some of its prerequisites cannot be checked here (an outside module, or text that could not be read).');
    return { cautions, load: load.totalAU };
  }

  /** The best semester for `def`: the preferred one if given, otherwise the lightest open semester that fits (earliest on a tie). */
  function choose(def: ModuleDef, type: ModuleType, preferred?: { termId: string; replaceId?: string }) {
    const options: { term: Term; index: number; load: number; cautions: string[] }[] = [];
    work.forEach((t, i) => {
      if (preferred && t.id !== preferred.termId) return;
      if (!isOpen(t, i)) return;
      const f = fits(def, type, t, preferred?.replaceId);
      if (f) options.push({ term: t, index: i, load: f.load, cautions: f.cautions });
    });
    options.sort((a, b) => a.load - b.load || a.index - b.index);
    if (options[0]) return { ...options[0], exchange: false as const };
    // Electives can also be taken on exchange. The host university decides the limits, so only the semester matters: it must be an
    // exchange semester still ahead. Used only when no ordinary semester fits, and never to fill an empty placeholder.
    if (!preferred && (type === 'MPE' || type === 'BDE')) {
      const idx = work.findIndex((t, i) => isOpenExchange(t, i));
      if (idx >= 0) {
        return {
          term: work[idx] as Term,
          index: idx,
          load: 0,
          cautions: ['It would be taken on exchange as an equivalent. It is saved as a pending exchange module with the host module still to fill in, and it counts toward your degree only once it is approved.'],
          exchange: true as const,
        };
      }
    }
    return null;
  }

  function commit(def: ModuleDef, type: ModuleType, purpose: string, reasons: string[], preferred?: { termId: string; replaceId?: string }): boolean {
    const spot = choose(def, type, preferred);
    if (!spot) return false;
    if (spot.exchange) {
      exchangeCodes.add(def.code.toUpperCase());
    } else {
      const mod: PlanModule = { id: `suggested-${suggestions.length + 1}`, code: def.code, title: def.title, au: def.au, type, gradingType: 'letter', status: 'planned' };
      const t = work[spot.index] as Term;
      work[spot.index] = { ...t, modules: [...t.modules.filter((m) => m.id !== preferred?.replaceId), mod] };
    }
    suggestions.push({
      id: `s${suggestions.length + 1}`,
      code: def.code,
      title: def.title,
      au: def.au,
      type,
      purpose,
      termId: spot.term.id,
      termLabel: spot.term.label,
      ...(preferred?.replaceId ? { fillsModuleId: preferred.replaceId } : {}),
      ...(spot.exchange ? { exchange: true } : {}),
      reasons,
      cautions: spot.cautions,
    });
    return true;
  }

  const roles = bucketRoles(programme);

  // ---- Core and ICC modules the plan is missing --------------------------------------------------------------------
  for (const top of audit.buckets) {
    for (const leaf of leaves(top)) {
      if (leaf.shortfall <= 0) continue;
      if (leaf.id === roles.core || roles.iccParts.includes(leaf.id)) {
        const type: ModuleType = leaf.id === roles.core ? 'Core' : 'ICC';
        const pool = [...catalogue.values()]
          .filter((m) => m.bucketId === leaf.id && !taken().has(m.code.toUpperCase()))
          .sort((a, b) => (a.level ?? 9) - (b.level ?? 9) || a.code.localeCompare(b.code));
        let need = leaf.shortfall;
        for (const def of pool) {
          if (need <= 0) break;
          if (commit(def, type, `${leaf.label} (${fmt(leaf.shortfall)} AU short)`, [`The plan is ${fmt(leaf.shortfall)} AU short in ${leaf.label}, and ${def.code} is a ${leaf.label} module you have not planned.`])) need -= def.au;
        }
        if (need > 0) unresolved.push(`${leaf.label}: ${fmt(need)} AU still short. ${pool.length === 0 ? 'Every module of this kind is already in your plan.' : 'No semester has room for the remaining modules (offering, prerequisites or AU limit).'}`);
      } else if (leaf.id === roles.csl) {
        const c = audit.rules.csl;
        unresolved.push(`${plainLabel(leaf.label)}: it has no modules in the catalogue. Add its ${c ? (c.partCount === 2 ? 'two' : String(c.partCount)) : ''} parts in the planner${c ? ` (${c.totalAU} AU in part ${c.countedInPart}, the other ${c.partCount === 2 ? 'part' : 'parts'} 0 AU)` : ''}.`);
      }
    }
  }

  // ---- MPEs ---------------------------------------------------------------------------------------------------------
  const focus = audit.chosen.length > 0 ? audit.chosen : audit.suggestion.awarded.length > 0 ? audit.suggestion.awarded : [];
  const score = (def: ModuleDef) => def.specialisations.filter((s) => focus.includes(s)).length;
  // The level rule of the MPE-style bucket, e.g. at least 4 courses matching SC4*. Without one, no level is preferred.
  const levelRule = audit.rules.slotRule?.levels[0];
  const atLevel = (def: { code: string }) => (levelRule ? matchesPattern(def.code, levelRule.pattern) : false);
  const rank = (needLevel4: boolean) => (a: ModuleDef, b: ModuleDef) =>
    (needLevel4 ? Number(atLevel(b)) - Number(atLevel(a)) : 0) || score(b) - score(a) || (b.level ?? 0) - (a.level ?? 0) || a.code.localeCompare(b.code);
  const mpePool = () => [...catalogue.values()].filter((m) => m.mpeList && m.type === 'MPE' && !taken().has(m.code.toUpperCase()));
  const min4 = levelRule?.n ?? 0;
  const mpeCount = audit.rules.slotRule?.count ?? 0;
  const countWord = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][mpeCount] ?? String(mpeCount);
  let level4 = levelRule ? audit.assignment.modules.filter((m) => m.mpeSlot !== null && !m.placeholder && atLevel(m)).length : 0;

  const targets = audit.assignment.mpeSlots
    .filter((s) => s.occupant === null || s.occupant.placeholder)
    .map((s) => ({ slot: s.slotId, replaceId: s.occupant?.moduleId, termId: s.occupant ? audit.assignment.modules.find((m) => m.moduleId === s.occupant?.moduleId)?.termId : undefined }));
  targets.forEach((t, k) => {
    const left = targets.length - k;
    const mustBe4 = Math.max(0, min4 - level4) >= left;
    const pool = mpePool().filter((m) => !mustBe4 || atLevel(m)).sort(rank(level4 < min4));
    const preferred = t.replaceId && t.termId ? { termId: t.termId, replaceId: t.replaceId } : undefined;
    const placeholderTerm = preferred ? work.find((w) => w.id === preferred.termId)?.label : undefined;
    for (const def of pool) {
      const why = [`MPE needed: ${t.replaceId ? `an empty MPE place in ${placeholderTerm}` : `the plan has fewer than ${countWord} MPE courses`}.`];
      if (levelRule && atLevel(def) && level4 < min4) why.push(`It is ${patternLabel(levelRule.pattern)}, and at least ${min4} of the ${countWord} MPEs must be (${level4} so far).`);
      if (score(def) > 0) why.push(`It is on the list for ${def.specialisations.filter((s) => focus.includes(s)).map((s) => audit.specs.find((x) => x.id === s)?.name ?? s).join(' and ')}, which you are ${audit.chosen.length > 0 ? 'aiming for' : 'closest to'}.`);
      if (commit(def, 'MPE', 'MPE', why, preferred)) {
        if (atLevel(def)) level4++;
        return;
      }
    }
    unresolved.push(`${t.replaceId ? `The empty MPE place in ${placeholderTerm}` : 'An MPE course'}: no eligible MPE fits ${t.replaceId ? 'that semester' : 'any later semester'} (offering, prerequisites or AU limit).`);
  });

  // ---- MPE AU, for a programme whose MPE requirement has no places of its own ----------------------------------------
  // (a number of AU, not numbered places): MPE modules are proposed until the minimum is covered, as for Core.
  const mpeLeaf = audit.buckets.flatMap(leaves).find((b) => b.id === roles.slotted);
  if (audit.assignment.mpeSlots.length === 0 && mpeLeaf && mpeLeaf.shortfall > 0) {
    let need = mpeLeaf.shortfall;
    const pool = [...catalogue.values()].filter((m) => (m.type === 'MPE' || m.mpeList) && !taken().has(m.code.toUpperCase())).sort(rank(false));
    for (const def of pool) {
      if (need <= 0) break;
      const why = [`${mpeLeaf.label} is ${fmt(mpeLeaf.shortfall)} AU short, and ${def.code} is a module that counts there which you have not planned.`];
      if (score(def) > 0) why.push(`It is on the list for ${def.specialisations.filter((s) => focus.includes(s)).map((s) => audit.specs.find((x) => x.id === s)?.name ?? s).join(' and ')}.`);
      if (commit(def, 'MPE', 'MPE', why)) need -= def.au;
    }
    if (need > 0) unresolved.push(`${mpeLeaf.label}: ${fmt(need)} AU still short. ${pool.length === 0 ? 'The catalogue has no more modules that count there.' : 'No semester has room for the remaining modules (offering, prerequisites or AU limit).'} Add what you like in the planner.`);
  }

  // ---- BDE AU -------------------------------------------------------------------------------------------------------
  const bde = audit.buckets.flatMap(leaves).find((b) => b.id === roles.bde);
  if (bde && bde.shortfall > 0) {
    let need = bde.shortfall;
    for (const def of mpePool().sort(rank(false))) {
      if (need <= 0) break;
      const why = [`BDE is ${fmt(bde.shortfall)} AU short. Any module can count as BDE; ${def.code} is an MPE-list module, so it can also count toward a specialisation.`];
      if (score(def) > 0) why.push(`It is on the list for ${def.specialisations.filter((s) => focus.includes(s)).map((s) => audit.specs.find((x) => x.id === s)?.name ?? s).join(' and ')}.`);
      if (commit(def, 'BDE', 'BDE', why)) need -= def.au;
    }
    if (need > 0) unresolved.push(`BDE: ${fmt(need)} AU still short. Any module counts as BDE, so add what you like in the planner.`);
  }
  if (focus.length === 0 && audit.specs.length > 0 && suggestions.some((x) => x.purpose === 'MPE')) {
    notes.push('No specialisation is chosen or close to being earned yet, so the MPEs were picked by level and code. Choose a specialisation in the Specialisations section above, then look again, to get MPEs that work toward it.');
  }
  return { suggestions, unresolved, notes };
}
