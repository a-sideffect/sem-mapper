/** A course that may count toward a specialisation. */
export interface SpecCourse {
  moduleId: string;
  code: string;
  title: string;
  au: number;
  state: 'earned' | 'planned';
  /** Specialisation ids the course may count for (its catalogue lists, or the one a student pinned it to). */
  specs: readonly string[];
  /** The student pinned the course to this specialisation: it may count there only. */
  pinned?: string;
  /** An exchange (pass/fail) MPE: only a limited number may count toward one specialisation. */
  passFail?: boolean;
  /** An exchange MPE mapped to "generic MPE": limited in total and per specialisation. */
  generic?: boolean;
}

export interface SpecRules {
  minCourses: number;
  minAU: number;
  /** Most specialisations that can be awarded. */
  maxAwarded: number;
  /** Most pass/fail (exchange) MPEs that may count toward one specialisation. Unset = no limit. */
  maxPassFailPerSpec?: number;
  /** Most generic MPEs that may count toward one specialisation. Unset = no limit. */
  maxGenericPerSpec?: number;
  /** Most generic MPEs that may count toward specialisations in total. Unset = no limit. */
  maxGenericTotal?: number;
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
const MAX_RESTRICTED = 8;
const MAX_LEAVES = 150;

/** Whether this course may be used for spec `id`. */
function usable(c: SpecCourse, id: string): boolean {
  return c.specs.includes(id) && (c.pinned === undefined || c.pinned === id);
}

const restricted = (c: SpecCourse) => c.passFail === true || c.generic === true;

interface Preset {
  cnt: number[];
  au: number[];
  got: Record<string, SpecCourse[]>;
}

/**
 * Can every specialisation in `set` get at least `minCourses` courses AND `minAU`, when each course counts toward at most one of
 * them? Exact: a dynamic programme over (courses, AU) reached per specialisation, capped at the requirement. `preset` is what
 * the restricted (exchange) courses already contribute. Returns the assignment or null.
 */
function assignSet(courses: readonly SpecCourse[], set: readonly string[], rules: SpecRules, preset?: Preset): Record<string, SpecCourse[]> | null {
  const k = set.length;
  const cap = (v: number, max: number) => Math.min(v, max);
  const keyOf = (cnt: number[], au: number[]) => cnt.join(',') + '|' + au.map((a) => Math.round(a * 1e6)).join(',');
  type Node = { cnt: number[]; au: number[]; prev: string | null; course: number; spec: number };
  let layer = new Map<string, Node>();
  const start: Node = { cnt: preset ? preset.cnt.slice() : new Array<number>(k).fill(0), au: preset ? preset.au.slice() : new Array<number>(k).fill(0), prev: null, course: -1, spec: -1 };
  layer.set(keyOf(start.cnt, start.au), start);
  const history: Map<string, Node>[] = [layer];

  courses.forEach((c, ci) => {
    const next = new Map<string, Node>();
    for (const [key, node] of layer) {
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
  const result: Record<string, SpecCourse[]> = Object.fromEntries(set.map((id) => [id, [...(preset?.got[id] ?? [])]]));
  const own: Record<string, SpecCourse[]> = Object.fromEntries(set.map((id) => [id, [] as SpecCourse[]]));
  let key = done[0];
  for (let i = courses.length; i >= 1; i--) {
    const node = (history[i] as Map<string, Node>).get(key) as Node;
    if (node.spec >= 0) (own[set[node.spec] as string] as SpecCourse[]).push(courses[node.course] as SpecCourse);
    key = node.prev as string;
  }
  for (const id of set) result[id] = [...(result[id] as SpecCourse[]), ...(own[id] as SpecCourse[]).reverse()];
  return result;
}

/**
 * Like assignSet, but exchange (pass/fail and generic) courses are limited: at most `maxPassFailPerSpec` pass/fail MPEs and
 * `maxGenericPerSpec` generic MPEs per specialisation, and `maxGenericTotal` generic MPEs overall. Those few courses are tried in
 * every allowed combination (preferring to count as many as possible); the ordinary courses are then settled exactly.
 */
function assignSetLimited(courses: readonly SpecCourse[], set: readonly string[], rules: SpecRules): Record<string, SpecCourse[]> | null {
  const plain = courses.filter((c) => !restricted(c));
  const restr = courses.filter(restricted).slice(0, MAX_RESTRICTED);
  if (restr.length === 0) return assignSet(plain, set, rules);

  const k = set.length;
  const pf = new Array<number>(k).fill(0);
  const gen = new Array<number>(k).fill(0);
  let genTotal = 0;
  const chosen: number[] = new Array<number>(restr.length).fill(-1);
  let best: { result: Record<string, SpecCourse[]>; used: number } | null = null;
  let leaves = 0;

  const evaluate = () => {
    leaves++;
    const cnt = new Array<number>(k).fill(0);
    const au = new Array<number>(k).fill(0);
    const got: Record<string, SpecCourse[]> = Object.fromEntries(set.map((id) => [id, [] as SpecCourse[]]));
    restr.forEach((c, i) => {
      const si = chosen[i] as number;
      if (si < 0) return;
      cnt[si] = Math.min((cnt[si] as number) + 1, rules.minCourses);
      au[si] = Math.min((au[si] as number) + c.au, rules.minAU);
      (got[set[si] as string] as SpecCourse[]).push(c);
    });
    const result = assignSet(plain, set, rules, { cnt, au, got });
    if (!result) return;
    const used = Object.values(result).reduce((n, l) => n + l.length, 0);
    if (!best || used > best.used) best = { result, used };
  };

  const dfs = (i: number) => {
    if (leaves >= MAX_LEAVES) return;
    if (i === restr.length) return evaluate();
    const c = restr[i] as SpecCourse;
    for (let si = 0; si < k; si++) {
      if (!usable(c, set[si] as string)) continue;
      if (c.passFail && rules.maxPassFailPerSpec !== undefined && (pf[si] as number) >= rules.maxPassFailPerSpec) continue;
      if (c.generic && rules.maxGenericPerSpec !== undefined && (gen[si] as number) >= rules.maxGenericPerSpec) continue;
      if (c.generic && rules.maxGenericTotal !== undefined && genTotal >= rules.maxGenericTotal) continue;
      chosen[i] = si;
      if (c.passFail) pf[si] = (pf[si] as number) + 1;
      if (c.generic) {
        gen[si] = (gen[si] as number) + 1;
        genTotal++;
      }
      dfs(i + 1);
      if (c.passFail) pf[si] = (pf[si] as number) - 1;
      if (c.generic) {
        gen[si] = (gen[si] as number) - 1;
        genTotal--;
      }
    }
    chosen[i] = -1;
    dfs(i + 1); // leave this course uncounted
  };
  dfs(0);
  return best ? (best as { result: Record<string, SpecCourse[]> }).result : null;
}

function subsets<T>(items: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (items.length < size) return [];
  const [head, ...rest] = items as T[];
  return [...subsets(rest, size - 1).map((s) => [head as T, ...s]), ...subsets(rest, size)];
}

/**
 * The best set of specialisations to award: the largest set (up to `maxAwarded`) that the courses can support, each course
 * counting toward at most one, within the limits on exchange courses. Among sets of that size it prefers the one that uses the most
 * courses, then the order of `specIds`. Returns an empty plan when no single specialisation can be awarded.
 */
export function planSpecialisations(courses: readonly SpecCourse[], specIds: readonly string[], rules: SpecRules): SpecPlan {
  const biggest = Math.min(Math.max(rules.maxAwarded, 0), specIds.length);
  for (let size = biggest; size >= 1; size--) {
    const feasible: { set: string[]; assignment: Record<string, SpecCourse[]>; used: number }[] = [];
    for (const set of subsets(specIds, size)) {
      const assignment = assignSetLimited(courses, set, rules);
      if (assignment) feasible.push({ set, assignment, used: Object.values(assignment).reduce((n, l) => n + l.length, 0) });
    }
    if (feasible.length > 0) {
      const best = feasible.reduce((a, b) => (b.used > a.used ? b : a));
      return { awarded: best.set, assignment: best.assignment, alternatives: feasible.map((f) => f.set) };
    }
  }
  return { awarded: [], assignment: {}, alternatives: [] };
}

/** What one specialisation looks like on its own, ignoring the other specialisations (and the limits on exchange courses). */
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
