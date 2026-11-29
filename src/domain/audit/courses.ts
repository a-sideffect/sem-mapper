import type { Grade, PlanModule, Term } from '../model';

export type CountState = 'earned' | 'planned';

export interface CountedModule {
  module: PlanModule;
  term: Term;
  termIndex: number;
  /** earned = completed and passed; planned = still to do. */
  state: CountState;
}

export interface IgnoredModule {
  module: PlanModule;
  term: Term;
  reason: string;
}

/** Completed grades that earn the module's AU: letter grades except F, plus S and Pass. */
const EARNING_GRADES: readonly Grade[] = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D+', 'D', 'S', 'Pass'];
export const earnsAU = (g: Grade | undefined): boolean => g !== undefined && EARNING_GRADES.includes(g);

/**
 * The modules that count toward the degree. Completed modules count only when they earned their AU (so F, U, Fail, MC, LOA
 * and Exempted do not), planned modules always count, and each module code counts once (a retaken or repeated module does
 * not double its AU, but the parts of a multi-part module such as the FYP are separate; the earned copy wins over a planned one, and the earlier one over a later one). Blank-code
 * placeholder slots always count, by their own type and AU.
 */
export function selectCountable(terms: readonly Term[]): { counted: CountedModule[]; ignored: IgnoredModule[] } {
  const candidates: CountedModule[] = [];
  const ignored: IgnoredModule[] = [];
  terms.forEach((term, termIndex) => {
    for (const module of term.modules) {
      if (module.status === 'completed') {
        if (earnsAU(module.grade)) candidates.push({ module, term, termIndex, state: 'earned' });
        else ignored.push({ module, term, reason: `Not counted: ${module.grade ? `grade ${module.grade} does not earn AU` : 'no grade'}.` });
      } else {
        candidates.push({ module, term, termIndex, state: 'planned' });
      }
    }
  });

  const byCode = new Map<string, CountedModule[]>();
  const counted: CountedModule[] = [];
  for (const c of candidates) {
    const code = c.module.code.trim().toUpperCase();
    if (!code) {
      counted.push(c);
      continue;
    }
    const key = `${code}${c.module.part !== undefined ? ` part ${c.module.part}` : ''}`;
    byCode.set(key, [...(byCode.get(key) ?? []), c]);
  }
  for (const [key, list] of byCode) {
    const best = [...list].sort((a, b) => (a.state === b.state ? a.termIndex - b.termIndex : a.state === 'earned' ? -1 : 1))[0] as CountedModule;
    counted.push(best);
    for (const other of list) {
      if (other !== best) ignored.push({ module: other.module, term: other.term, reason: `Not counted again: ${key} already counts in ${best.term.label}.` });
    }
  }
  counted.sort((a, b) => a.termIndex - b.termIndex || terms[a.termIndex]!.modules.indexOf(a.module) - terms[b.termIndex]!.modules.indexOf(b.module));
  return { counted, ignored };
}
