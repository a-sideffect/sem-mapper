/** A course that may count toward a specialisation. */
export interface SpecCourse {
  moduleId: string;
  code: string;
  title: string;
  au: number;
  state: 'earned' | 'planned';
  /** Specialisation ids whose list includes the course. */
  specs: readonly string[];
  /** The student pinned the course to this specialisation: it may count there only. */
  pinned?: string;
}

export interface SpecRules {
  minCourses: number;
  minAU: number;
  /** Most specialisations that can be awarded. */
  maxAwarded: number;
}

export interface SpecPlan {
  /** The chosen specialisations (at most `maxAwarded`), in the order given. */
  awarded: string[];
  /** For each awarded specialisation, the courses counted toward it. A course appears under at most one. */
  assignment: Record<string, SpecCourse[]>;
  /** Every set of that size that can be awarded (the chosen one is among them). */
  alternatives: string[][];
}

const EPS = 1e-9;

/** Whether this course may be used for spec `id`. */
function usable(c: SpecCourse, id: string): boolean {
  return c.specs.includes(id) && (c.pinned === undefined || c.pinned === id);
}

/**
 * Can every specialisation in `set` get at least `minCourses` courses AND `minAU`, when each course counts toward at most one
 * of them? Exact: a dynamic programme over (courses, AU) reached per specialisation, capped at the requirement. Returns the
 * assignment or null.
 */
function assignSet(courses: readonly SpecCourse[], set: readonly string[], rules: SpecRules): Record<string, SpecCourse[]> | null {
  const k = set.length;
  const cap = (v: number, max: number) => Math.min(v, max);
  const keyOf = (cnt: number[], au: number[]) => cnt.join(',') + '|' + au.map((a) => Math.round(a * 1e6)).join(',');
  type Node = { cnt: number[]; au: number[]; prev: string | null; course: number; spec: number };
  let layer = new Map<string, Node>();
  const zero = { cnt: new Array<number>(k).fill(0), au: new Array<number>(k).fill(0), prev: null, course: -1, spec: -1 };
  layer.set(keyOf(zero.cnt, zero.au), zero);
  const history: Map<string, Node>[] = [layer];

  courses.forEach((c, ci) => {
    const next = new Map<string, Node>();
    for (const [key, node] of layer) {
      // skip the course
      if (!next.has(key)) next.set(key, { ...node, prev: key, course: ci, spec: -1 });
      set.forEach((id, si) => {
        if (!usable(c, id)) return;
        const cnt = node.cnt.slice();
        const au = node.au.slice();
        cnt[si] = cap((cnt[si] as number) + 1, rules.minCourses);
        au[si] = cap((au[si] as number) + c.au, rules.minAU);
        const nk = keyOf(cnt, au);
        if (!next.has(nk)) next.set(nk, { cnt, au, prev: key, course: ci, spec: si });
      });
    }
    layer = next;
    history.push(layer);
  });

  const done = [...layer.entries()].find(([, n]) => n.cnt.every((x) => x >= rules.minCourses) && n.au.every((x) => x >= rules.minAU - EPS));
  if (!done) return null;
  const result: Record<string, SpecCourse[]> = Object.fromEntries(set.map((id) => [id, [] as SpecCourse[]]));
  let key = done[0];
  for (let i = courses.length; i >= 1; i--) {
    const node = (history[i] as Map<string, Node>).get(key) as Node;
    if (node.spec >= 0) (result[set[node.spec] as string] as SpecCourse[]).push(courses[node.course] as SpecCourse);
    key = node.prev as string;
  }
  for (const id of set) (result[id] as SpecCourse[]).reverse();
  return result;
}

function subsets<T>(items: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (items.length < size) return [];
  const [head, ...rest] = items as T[];
  return [...subsets(rest, size - 1).map((s) => [head as T, ...s]), ...subsets(rest, size)];
}

/**
 * The best set of specialisations to award: the largest set (up to `maxAwarded`) that the courses can support, each course
 * counting toward at most one. Among sets of that size it prefers the one that uses the most courses, then the order of `specIds`.
 * Returns an empty plan when no single specialisation can be awarded.
 */
export function planSpecialisations(courses: readonly SpecCourse[], specIds: readonly string[], rules: SpecRules): SpecPlan {
  const biggest = Math.min(Math.max(rules.maxAwarded, 0), specIds.length);
  for (let size = biggest; size >= 1; size--) {
    const feasible: { set: string[]; assignment: Record<string, SpecCourse[]>; used: number }[] = [];
    for (const set of subsets(specIds, size)) {
      const assignment = assignSet(courses, set, rules);
      if (assignment) feasible.push({ set, assignment, used: Object.values(assignment).reduce((n, l) => n + l.length, 0) });
    }
    if (feasible.length > 0) {
      // stable: keeps the earlier set (by spec order) on a tie
      const best = feasible.reduce((a, b) => (b.used > a.used ? b : a));
      return { awarded: best.set, assignment: best.assignment, alternatives: feasible.map((f) => f.set) };
    }
  }
  return { awarded: [], assignment: {}, alternatives: [] };
}

/** What one specialisation looks like on its own, ignoring the other specialisations. */
export interface SpecStanding {
  id: string;
  /** Courses that list it (respecting pins). */
  eligible: SpecCourse[];
  count: number;
  au: number;
  needCourses: number;
  needAU: number;
}

export function standingOf(courses: readonly SpecCourse[], id: string, rules: SpecRules): SpecStanding {
  const eligible = courses.filter((c) => usable(c, id));
  const au = eligible.reduce((a, c) => a + c.au, 0);
  return {
    id,
    eligible,
    count: eligible.length,
    au,
    needCourses: Math.max(0, rules.minCourses - eligible.length),
    needAU: Math.max(0, rules.minAU - au),
  };
}
