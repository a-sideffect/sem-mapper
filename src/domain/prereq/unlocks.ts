import type { ModuleDef } from '../model';
import { parsePrereq } from './parse';
import { codesIn, type PrereqNode } from './tree';

export interface Unlock {
  code: string;
  title: string;
  /** The dependent's prerequisite, as written. */
  raw: string;
  /** True when the module is only required as a co-requisite. */
  coreq: boolean;
  /** True when this module appears in a position where other modules could take its place (inside an OR). */
  alternative: boolean;
}

function findAtom(node: PrereqNode, code: string, insideOr: boolean): { coreq: boolean; alternative: boolean } | null {
  if (node.kind === 'module') return node.code === code ? { coreq: node.coreq, alternative: insideOr } : null;
  if (node.kind === 'and' || node.kind === 'or') {
    for (const c of node.children) {
      const hit = findAtom(c, code, insideOr || node.kind === 'or');
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Modules whose prerequisite mentions `code`: what taking it can open up. Reads the prerequisite text of every catalogue
 * entry. (Whether the other parts of a dependent's prerequisite are also met is shown by that module's own tree.)
 */
export function unlocksOf(code: string, catalogue: readonly ModuleDef[]): Unlock[] {
  const target = code.trim().toUpperCase();
  const out: Unlock[] = [];
  for (const def of catalogue) {
    if (def.code.toUpperCase() === target) continue;
    const parsed = parsePrereq(def.prereq.raw);
    if (parsed.kind !== 'tree' || !codesIn(parsed.root).includes(target)) continue;
    const hit = findAtom(parsed.root, target, false);
    out.push({ code: def.code, title: def.title, raw: parsed.raw, coreq: hit?.coreq ?? false, alternative: hit?.alternative ?? false });
  }
  return out.sort((a, b) => a.code.localeCompare(b.code));
}
