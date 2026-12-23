import type { Grade, ModuleType, Term } from '../model';

/**
 * Retake handling.
 *
 * A module is a retake when the same code was already taken in an EARLIER term (codes compare trimmed and
 * case-insensitively; two attempts in the same term are not retakes, as in the gpa mapper app).
 * Parts of one module (a project taken over two semesters) are not retakes of each other.
 * Only completed modules with a grade count as attempts; planned modules never do.
 *
 * An earlier attempt that a later attempt replaces ("superseded") is treated by its grade:
 *   F   -> 'failed-to-fgo': dropped from CGPA; its AU is charged to the FGO allowance. The retake counts normally.
 *   MC  -> 'medical':       not counted at all (an MC grade carries no points or AU anyway). The retake counts normally.
 *   any other grade         -> 'kept': counted exactly as before. The rules for retaking a module that was already
 *                              passed are not specified, so nothing special happens (and the UI says so).
 */

export type SupersededEffect = 'failed-to-fgo' | 'medical' | 'kept';

export interface Attempt {
  id: string;
  termId: string;
  termLabel: string;
  termIndex: number;
  code: string;
  title: string;
  au: number;
  type: ModuleType;
  grade: Grade;
  /** Part number of a multi-part module. */
  part?: number;
}

export interface RetakeAnalysis {
  /** Attempts that have an earlier attempt of the same code in an earlier term (shown as a "Retake" tag). */
  retakeIds: ReadonlySet<string>;
  /** Earlier attempts replaced by a later one, by what that means for their grade. */
  superseded: ReadonlyMap<string, SupersededEffect>;
}

export function normaliseCode(code: string): string {
  return code.trim().toLowerCase();
}

/** Completed, graded modules in order (term order, then module order). Planned and ungraded modules are skipped. */
export function attemptsOf(terms: readonly Term[]): Attempt[] {
  const out: Attempt[] = [];
  terms.forEach((t, termIndex) => {
    for (const m of t.modules) {
      if (m.status !== 'completed' || m.grade === undefined) continue;
      out.push({
        id: m.id,
        termId: t.id,
        termLabel: t.label,
        termIndex,
        code: m.code,
        title: m.title,
        au: m.au,
        type: m.type,
        grade: m.grade,
        ...(m.part === undefined ? {} : { part: m.part }),
      });
    }
  });
  return out;
}

/** Two attempts at the same thing: different parts of a multi-part module are not. */
const samePart = (a: Attempt, b: Attempt): boolean => a.part === undefined || b.part === undefined || a.part === b.part;

export function analyseRetakes(terms: readonly Term[]): RetakeAnalysis {
  const byCode = new Map<string, Attempt[]>();
  for (const a of attemptsOf(terms)) {
    const key = normaliseCode(a.code);
    if (!key) continue;
    byCode.set(key, [...(byCode.get(key) ?? []), a]);
  }
  const retakeIds = new Set<string>();
  const superseded = new Map<string, SupersededEffect>();
  for (const list of byCode.values()) {
    for (const a of list) {
      if (list.some((b) => b.termIndex < a.termIndex && samePart(a, b))) retakeIds.add(a.id);
      if (list.some((b) => b.termIndex > a.termIndex && samePart(a, b))) {
        superseded.set(a.id, a.grade === 'F' ? 'failed-to-fgo' : a.grade === 'MC' ? 'medical' : 'kept');
      }
    }
  }
  return { retakeIds, superseded };
}

/** Ids of attempts that must not count toward CGPA, AU or FGO candidates. */
export function droppedIds(analysis: RetakeAnalysis): Set<string> {
  const out = new Set<string>();
  for (const [id, effect] of analysis.superseded) if (effect !== 'kept') out.add(id);
  return out;
}

const PASSED: ReadonlySet<Grade> = new Set<Grade>(['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D+', 'D', 'S', 'Pass']);

export interface RepeatedPass {
  code: string;
  /** The earlier passing attempts, which are probably duplicates of the last one (or it of them). */
  extras: Attempt[];
  last: Attempt;
}

/**
 * Modules recorded as passed in more than one term. A passed module cannot be repeated at NTU (Academic Handbook, 6.1.4), so this is
 * almost always one module entered twice, and it is then counted twice in the CGPA.
 */
export function repeatedPasses(terms: readonly Term[]): RepeatedPass[] {
  const byKey = new Map<string, Attempt[]>();
  for (const a of attemptsOf(terms)) {
    const code = normaliseCode(a.code);
    if (!code || !PASSED.has(a.grade)) continue;
    const key = `${code}#${a.part ?? ''}`;
    byKey.set(key, [...(byKey.get(key) ?? []), a]);
  }
  return [...byKey.values()].flatMap((list) => {
    const last = list[list.length - 1] as Attempt;
    const extras = list.filter((a) => a.termIndex < last.termIndex);
    return extras.length > 0 ? [{ code: last.code.trim(), extras, last }] : [];
  });
}
