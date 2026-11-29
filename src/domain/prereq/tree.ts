/**
 * A prerequisite as a typed expression tree.
 *
 *  module     a module code; `coreq` means it may be taken in the same semester or earlier
 *  and / or   groups (an `or` always has at least two children, an `and` too)
 *  standing   "Year N Standing"
 *  semesters  "completed N semesters"
 *  pending    "TBC (Pending Approval)": the school has not fixed the requirement yet
 */
export type PrereqNode =
  | { kind: 'module'; code: string; coreq: boolean }
  | { kind: 'and'; children: PrereqNode[] }
  | { kind: 'or'; children: PrereqNode[] }
  | { kind: 'standing'; year: number }
  | { kind: 'semesters'; count: number }
  | { kind: 'pending' };

/** What parsing the text of a prerequisite gave. The raw text is always kept. */
export type ParsedPrereq =
  | { kind: 'none'; raw: string }
  | { kind: 'tree'; raw: string; root: PrereqNode }
  /** The text could not be understood. It is shown as written with a "check by hand" warning. */
  | { kind: 'unparseable'; raw: string; reason: string };

/** Every module code mentioned anywhere in a tree, in order of first appearance. */
export function codesIn(node: PrereqNode): string[] {
  const out: string[] = [];
  const walk = (n: PrereqNode) => {
    if (n.kind === 'module') {
      if (!out.includes(n.code)) out.push(n.code);
    } else if (n.kind === 'and' || n.kind === 'or') n.children.forEach(walk);
  };
  walk(node);
  return out;
}

/** Writes a tree back as text, e.g. "(SC1004 AND SC1007) OR MH2500". Used for display and tests. */
export function formatNode(node: PrereqNode, parent: 'and' | 'or' | null = null): string {
  switch (node.kind) {
    case 'module':
      return node.coreq ? `${node.code} (co-req)` : node.code;
    case 'standing':
      return `Year ${node.year} Standing`;
    case 'semesters':
      return `completed ${node.count} semesters`;
    case 'pending':
      return 'TBC (Pending Approval)';
    case 'and':
    case 'or': {
      const text = node.children.map((c) => formatNode(c, node.kind as 'and' | 'or')).join(node.kind === 'and' ? ' AND ' : ' OR ');
      return parent !== null && parent !== node.kind ? `(${text})` : text;
    }
  }
}
