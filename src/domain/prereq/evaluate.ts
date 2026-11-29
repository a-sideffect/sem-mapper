import { REGULAR_SLOTS, type Grade, type PlanModule, type Term } from '../model';
import type { ParsedPrereq, PrereqNode } from './tree';

/**
 *  met      the plan satisfies it (modules done or planned in an earlier semester, standing reached, ...)
 *  unknown  it cannot be checked here: a code outside this programme, "TBC", or text that could not be read
 *  unmet    the plan does not satisfy it
 * Prerequisites only ever WARN. A module can always be placed anywhere.
 */
export type Readiness = 'met' | 'unknown' | 'unmet';

export interface NodeResult {
  node: PrereqNode;
  status: Readiness;
  /** One line saying why, for the tree view. */
  detail: string;
  /** Results of the children of an and / or group. */
  children?: NodeResult[];
}

export interface PrereqEvaluation {
  status: Readiness;
  parsed: ParsedPrereq;
  /** Absent when there is no prerequisite or the text could not be parsed. */
  root?: NodeResult;
  /** One line for the whole prerequisite. */
  summary: string;
}

export interface PrereqContext {
  /** All terms in schedule order (see orderTerms). */
  terms: readonly Term[];
  /** Codes the programme knows (catalogue and manual entries), upper-case. A code outside this set and outside the plan is "external". */
  known: ReadonlySet<string>;
}

/** Where a term sits: its year of study, and how many regular semesters come before it. null year = no regular semester before it. */
export interface TermPosition {
  year: number | null;
  semestersBefore: number;
}

export function termPosition(terms: readonly Term[], index: number): TermPosition {
  const term = terms[index] as Term;
  if (term.kind === 'regular' && term.slot) {
    return { year: Number(term.slot[1]), semestersBefore: REGULAR_SLOTS.indexOf(term.slot) };
  }
  // A special term sits after the last regular semester before it.
  for (let i = index - 1; i >= 0; i--) {
    const t = terms[i] as Term;
    if (t.kind === 'regular' && t.slot) return { year: Number(t.slot[1]), semestersBefore: REGULAR_SLOTS.indexOf(t.slot) + 1 };
  }
  return { year: null, semestersBefore: 0 };
}

/** Grades that do not count as having taken a module. (Exempted does count.) */
const NOT_TAKEN: readonly Grade[] = ['F', 'U', 'Fail', 'LOA', 'MC'];

interface Occurrence {
  termIndex: number;
  term: Term;
  module: PlanModule;
}

function occurrencesOf(code: string, terms: readonly Term[]): Occurrence[] {
  const out: Occurrence[] = [];
  terms.forEach((term, termIndex) => {
    for (const module of term.modules) if (module.code.trim().toUpperCase() === code) out.push({ termIndex, term, module });
  });
  return out;
}

const passed = (o: Occurrence) => o.module.status === 'completed' && o.module.grade !== undefined && !NOT_TAKEN.includes(o.module.grade);
const failed = (o: Occurrence) => o.module.status === 'completed' && (o.module.grade === undefined || NOT_TAKEN.includes(o.module.grade));

function moduleAtom(node: Extract<PrereqNode, { kind: 'module' }>, termIndex: number, ctx: PrereqContext): NodeResult {
  const all = occurrencesOf(node.code, ctx.terms);
  // A module cannot satisfy its own requirement, and a pre-req must come strictly earlier; a co-req may share the semester.
  const usable = all.filter((o) => (node.coreq ? o.termIndex <= termIndex : o.termIndex < termIndex));
  const done = usable.find(passed);
  const label = node.coreq ? `${node.code} (co-req)` : node.code;
  if (done) return { node, status: 'met', detail: `${label}: completed in ${done.term.label}.` };
  const planned = usable.find((o) => o.module.status === 'planned');
  if (planned) return { node, status: 'met', detail: `${label}: planned in ${planned.term.label}.` };
  const bad = usable.find(failed);
  if (bad) return { node, status: 'unmet', detail: `${label}: taken in ${bad.term.label} but not passed (${bad.module.grade ?? 'no grade'}).` };
  if (all.length > 0) {
    const where = all.map((o) => o.term.label).join(', ');
    return {
      node,
      status: 'unmet',
      detail: node.coreq
        ? `${label}: it is in ${where}, which is after this semester. A co-requisite must be in the same semester or earlier.`
        : `${label}: it is in ${where}, which is not before this semester.`,
    };
  }
  if (!ctx.known.has(node.code)) {
    return {
      node,
      status: 'unknown',
      detail: `${label}: ${node.code} is not part of this programme, so it cannot be checked. If you have it, add it to your plan as completed.`,
    };
  }
  return { node, status: 'unmet', detail: `${label}: not in your plan yet.` };
}

function evalNode(node: PrereqNode, termIndex: number, pos: TermPosition, ctx: PrereqContext): NodeResult {
  switch (node.kind) {
    case 'module':
      return moduleAtom(node, termIndex, ctx);
    case 'standing': {
      if (pos.year === null) return { node, status: 'unknown', detail: `Year ${node.year} standing: this term is before your first regular semester.` };
      return pos.year >= node.year
        ? { node, status: 'met', detail: `Year ${node.year} standing: this term is in Year ${pos.year}.` }
        : { node, status: 'unmet', detail: `Year ${node.year} standing: this term is in Year ${pos.year}.` };
    }
    case 'semesters':
      return pos.semestersBefore >= node.count
        ? { node, status: 'met', detail: `${node.count} semesters completed: ${pos.semestersBefore} regular semesters come before this term.` }
        : { node, status: 'unmet', detail: `${node.count} semesters completed: only ${pos.semestersBefore} regular semesters come before this term.` };
    case 'pending':
      return { node, status: 'unknown', detail: 'The requirement is still TBC (pending approval), so it cannot be checked.' };
    case 'and':
    case 'or': {
      const children = node.children.map((c) => evalNode(c, termIndex, pos, ctx));
      const has = (s: Readiness) => children.some((c) => c.status === s);
      let status: Readiness;
      if (node.kind === 'and') status = has('unmet') ? 'unmet' : has('unknown') ? 'unknown' : 'met';
      else status = has('met') ? 'met' : has('unknown') ? 'unknown' : 'unmet';
      const detail =
        node.kind === 'and'
          ? status === 'met' ? 'All of these are satisfied.' : status === 'unmet' ? 'All of these are needed, and at least one is not satisfied.' : 'All of these are needed; some cannot be checked.'
          : status === 'met' ? 'At least one of these is satisfied.' : status === 'unmet' ? 'One of these is needed, and none is satisfied.' : 'One of these is needed; none is satisfied that can be checked, and some cannot be checked.';
      return { node, status, detail, children };
    }
  }
}

/** Evaluates a parsed prerequisite for a module sitting in `terms[termIndex]`. */
export function evaluatePrereq(parsed: ParsedPrereq, termIndex: number, ctx: PrereqContext): PrereqEvaluation {
  if (parsed.kind === 'none') return { status: 'met', parsed, summary: 'No prerequisites.' };
  if (parsed.kind === 'unparseable') {
    return { status: 'unknown', parsed, summary: `The prerequisite text could not be read (${parsed.reason}). Check it by hand: ${parsed.raw}` };
  }
  const root = evalNode(parsed.root, termIndex, termPosition(ctx.terms, termIndex), ctx);
  const summary =
    root.status === 'met' ? 'Prerequisites are met.' : root.status === 'unmet' ? 'Prerequisites are not met.' : 'Some prerequisites cannot be checked.';
  return { status: root.status, parsed, root, summary };
}

/** The tree with no plan position: which parts it is made of, with nothing marked met or unmet. */
export function describeStructure(parsed: ParsedPrereq): PrereqNode | null {
  return parsed.kind === 'tree' ? parsed.root : null;
}
