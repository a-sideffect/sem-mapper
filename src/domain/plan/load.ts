import type { Settings, Term } from '../model';

/**
 * How a term's AU compares with its limit.
 *  ok               within the normal cap
 *  within-approved  above the normal cap but within the cap the student set when approving an overload
 *  over             above the normal cap and no overload approved
 *  over-approved    above the cap set for the approved overload
 *  approved-no-cap  overload approved but no cap entered, and the total is above the normal cap
 *  no-cap           no cap is set for this kind of term (e.g. a special term before the student fills one in)
 */
export type LoadStatus = 'ok' | 'within-approved' | 'over' | 'over-approved' | 'approved-no-cap' | 'no-cap';

export interface TermLoad {
  termId: string;
  totalAU: number;
  completedAU: number;
  plannedAU: number;
  /** The normal cap for this kind of term, or null when none is set. */
  baseCap: number | null;
  /** The cap in force: the approved overload cap when approved, otherwise the normal cap. */
  effectiveCap: number | null;
  overloadApproved: boolean;
  status: LoadStatus;
  /** True for the statuses that deserve a warning. */
  warn: boolean;
}

/** AU of one term, split by completed and planned. Every module counts, whatever its grade. */
export function termAU(term: Pick<Term, 'modules'>): { total: number; completed: number; planned: number } {
  let completed = 0;
  let planned = 0;
  for (const m of term.modules) {
    const au = Number.isFinite(m.au) ? m.au : 0;
    if (m.status === 'completed') completed += au;
    else planned += au;
  }
  return { total: completed + planned, completed, planned };
}

/** Load of one term. Reads the caps from settings; nothing is hard-coded. */
export function termLoad(term: Term, settings: Pick<Settings, 'auCapPerTerm' | 'auCapPerSpecialTerm'>): TermLoad {
  const au = termAU(term);
  const baseCap = term.kind === 'regular' ? settings.auCapPerTerm : settings.auCapPerSpecialTerm;
  const approvedCap = term.overloadApproved ? term.overloadCap : null;
  const effectiveCap = term.overloadApproved && approvedCap !== null ? approvedCap : baseCap;

  let status: LoadStatus;
  if (term.overloadApproved && approvedCap !== null) {
    if (au.total > approvedCap) status = 'over-approved';
    else if (baseCap !== null && au.total > baseCap) status = 'within-approved';
    else status = 'ok';
  } else if (baseCap === null) {
    status = term.overloadApproved ? 'approved-no-cap' : 'no-cap';
  } else if (au.total <= baseCap) {
    status = 'ok';
  } else {
    status = term.overloadApproved ? 'approved-no-cap' : 'over';
  }

  return {
    termId: term.id,
    totalAU: au.total,
    completedAU: au.completed,
    plannedAU: au.planned,
    baseCap,
    effectiveCap,
    overloadApproved: term.overloadApproved,
    status,
    warn: status === 'over' || status === 'over-approved' || status === 'approved-no-cap',
  };
}
