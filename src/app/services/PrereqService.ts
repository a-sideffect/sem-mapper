import type { ModuleDef, Plan } from '../../domain/model';
import { withExchangeModules } from '../../domain/exchange/effective';
import { orderTerms } from '../../domain/plan/termOrder';
import { codesIn, evaluatePrereq, parsePrereq, unlocksOf, type ParsedPrereq, type PrereqEvaluation, type Readiness, type Unlock } from '../../domain/prereq';
import { loadCatalogueForPlan, type CatalogueSource } from '../ports/CatalogueSource';

export interface PrereqUnlock extends Unlock {
  /** Where the plan already has this dependent module, and whether its prerequisites are met there. */
  inPlan: { termLabel: string; moduleId: string; status: Readiness | null } | null;
}

export interface PrereqExplanation {
  code: string;
  title: string;
  /** The prerequisite text as written, '' for none. */
  raw: string;
  parsed: ParsedPrereq;
  /** Which placement in the plan was evaluated; null when the module is not in the plan. */
  placement: { moduleId: string; termLabel: string; status: 'planned' | 'completed' } | null;
  /** Met / unmet per part of the tree for that placement; null when the module is not in the plan. */
  evaluation: PrereqEvaluation | null;
  /** Titles of the modules named in the tree (codes the catalogue does not know are left out). */
  titles: Record<string, string>;
  unlocks: PrereqUnlock[];
}

/** Explains a module's prerequisites: the tree, how the plan measures up, and what the module unlocks. Read-only. */
export class PrereqService {
  constructor(private readonly catalogue: CatalogueSource) {}

  /**
   * `moduleId` picks the exact placement to evaluate. Without it the first planned placement of the code is used, then the
   * first of any kind. Returns null when the catalogue has no entry for the code.
   */
  async explain(plan: Plan | null, code: string, moduleId?: string): Promise<PrereqExplanation | null> {
    const all = await loadCatalogueForPlan(this.catalogue, plan);
    const target = code.trim().toUpperCase();
    const def = all.find((m) => m.code.toUpperCase() === target);
    if (!def) return null;
    const parsed = parsePrereq(def.prereq.raw);
    const byCode = new Map(all.map((m) => [m.code.toUpperCase(), m] as const));
    // Approved exchange modules that are equivalent to an NTU module count as having taken it.
    const ex = plan ? withExchangeModules(orderTerms(plan.terms), plan, byCode) : null;
    const terms = ex?.terms ?? [];
    const isHost = (id: string) => ex?.info.has(id) ?? false;
    const known = new Set(all.map((m) => m.code.toUpperCase()));

    let placement: PrereqExplanation['placement'] = null;
    let evaluation: PrereqEvaluation | null = null;
    const placements = terms.flatMap((term, termIndex) =>
      term.modules.filter((m) => m.code.trim().toUpperCase() === target && !isHost(m.id)).map((m) => ({ term, termIndex, m })),
    );
    const chosen = (moduleId ? placements.find((p) => p.m.id === moduleId) : undefined) ?? placements.find((p) => p.m.status === 'planned') ?? placements[0];
    if (chosen) {
      placement = { moduleId: chosen.m.id, termLabel: chosen.term.label, status: chosen.m.status };
      evaluation = evaluatePrereq(parsed, chosen.termIndex, { terms, known });
    }

    const unlocks: PrereqUnlock[] = unlocksOf(target, all).map((u) => {
      const at = terms.flatMap((term, termIndex) => term.modules.filter((m) => m.code.trim().toUpperCase() === u.code.toUpperCase() && !isHost(m.id)).map((m) => ({ term, termIndex, m })))[0];
      if (!at) return { ...u, inPlan: null };
      const depDef = all.find((d) => d.code.toUpperCase() === u.code.toUpperCase()) as ModuleDef;
      const status = at.m.status === 'planned' ? evaluatePrereq(parsePrereq(depDef.prereq.raw), at.termIndex, { terms, known }).status : null;
      return { ...u, inPlan: { termLabel: at.term.label, moduleId: at.m.id, status } };
    });

    const titles: Record<string, string> = {};
    if (parsed.kind === 'tree') for (const c of codesIn(parsed.root)) { const t = all.find((m) => m.code.toUpperCase() === c)?.title; if (t) titles[c] = t; }
    return { code: def.code, title: def.title, raw: parsed.raw, parsed, placement, evaluation, titles, unlocks };
  }
}
