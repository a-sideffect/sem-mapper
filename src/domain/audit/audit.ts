import { withExchangeModules, type ExcludedExchange } from '../exchange/effective';
import type { BucketDef, ModuleDef, Plan, Programme, Settings, Term } from '../model';
import { matchesPattern } from '../requirements/match';
import { patternLabel, ruleParams, type RuleParams } from '../requirements/resolve';
import { assignBuckets, shortLabel, type AssignedModule, type Assignment } from './assign';
import { planSpecialisations, standingOf, type SpecCourse, type SpecPlan, type SpecRules, type SpecStanding } from './specialisation';

export interface BucketProgress {
  id: string;
  label: string;
  /** The programme minimum. Going above it is fine and never reported. */
  required: number;
  /** AU of completed, passed modules. */
  earned: number;
  /** AU of completed plus planned modules (what the plan delivers). */
  planned: number;
  /** AU the plan is still short of the minimum (0 when met or exceeded). */
  shortfall: number;
  children?: BucketProgress[];
}

export type UnmetKind = 'bucket' | 'mpe-slot' | 'open-slot' | 'advice';

/** Something the audit wants the student to look at. Only `hard` items stop graduation; the rest are suggestions. */
export interface UnmetItem {
  kind: UnmetKind;
  hard: boolean;
  message: string;
  hint?: string;
  bucketId?: string;
  moduleIds: string[];
}

export interface SpecAudit {
  id: string;
  name: string;
  /** On its own: every course that lists it (counting earned and planned). */
  standing: SpecStanding;
  /** On its own, earned courses only. */
  standingEarned: SpecStanding;
  /** Can be awarded from earned courses alone, within the limit on how many can be awarded. */
  awardedNow: boolean;
  /** Can be awarded once the planned courses are done, within the limit. */
  achievable: boolean;
  /** The courses counted toward it in the best plan (earned and planned). Empty when it is not in the chosen set. */
  counted: SpecCourse[];
  /** Meets the minimums on its own but is not in the set being counted (the limit on how many can be awarded, or shared courses). Not set for a specialisation the student did not choose. */
  leftOut: boolean;
  /** The student chose to aim for it. */
  chosen: boolean;
  /** It is part of the automatic suggestion. */
  suggested: boolean;
  /** Chosen, but the plan cannot award it (not enough courses or AU, or its courses are needed by another chosen one). */
  chosenShort: boolean;
}

export interface DegreeAudit {
  totalRequired: number;
  totalEarned: number;
  totalPlanned: number;
  buckets: BucketProgress[];
  assignment: Assignment;
  /** All hard shortfalls and suggestions, hard ones first. */
  unmet: UnmetItem[];
  specs: SpecAudit[];
  /** What the student chose to aim for (valid ids, in order). Empty = nothing chosen yet. */
  chosen: string[];
  /** The automatic best set. Only ever a suggestion: the student makes the final call. */
  suggestion: SpecPlan;
  /** What is counted: the student's choice when they made one (at most the allowed number can be awarded), otherwise the suggestion. */
  activePlan: SpecPlan;
  /** The same, using earned courses only. */
  nowPlan: SpecPlan;
  /** True when nothing was chosen and the suggestion is being shown. */
  showingSuggestion: boolean;
  /** The student chose more than can be awarded. */
  chosenOverLimit: boolean;
  /** Pins naming a specialisation the module is not listed in; they are ignored. */
  invalidPins: { moduleId: string; code: string; specId: string }[];
  /** Exchange host modules that are not counted (pending, rejected, failed), with the reason. */
  exchangeExcluded: ExcludedExchange[];
  /** The requirement parameters this audit was run with (the programme's, with the student's edits). */
  rules: RuleParams;
  /** The award limits in the form the specialisation search uses. */
  specRules: SpecRules;
}

export interface AuditInput {
  plan: Plan;
  /** Terms in schedule order. */
  terms: readonly Term[];
  catalogue: ReadonlyMap<string, ModuleDef>;
  programme: Programme;
  settings: Settings;
}

function progressOf(b: BucketDef, sums: Map<string, { earned: number; planned: number }>, extraForParent: Map<string, { earned: number; planned: number }>, requiredOf: (id: string) => number): BucketProgress {
  if (b.children && b.children.length > 0) {
    const kids = b.children.map((c) => progressOf(c, sums, extraForParent, requiredOf));
    const extra = extraForParent.get(b.id) ?? { earned: 0, planned: 0 };
    const earned = kids.reduce((a, k) => a + k.earned, 0) + extra.earned;
    const planned = kids.reduce((a, k) => a + k.planned, 0) + extra.planned;
    const required = requiredOf(b.id);
    return { id: b.id, label: b.label, required, earned, planned, shortfall: Math.max(0, required - planned), children: kids };
  }
  const s = sums.get(b.id) ?? { earned: 0, planned: 0 };
  const required = requiredOf(b.id);
  return { id: b.id, label: b.label, required, earned: s.earned, planned: s.planned, shortfall: Math.max(0, required - s.planned) };
}

const leavesOf = (b: BucketProgress): BucketProgress[] => (b.children ? b.children.flatMap(leavesOf) : [b]);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n: number) => WORDS[n] ?? String(n);
/** The same pattern at another level: SC4* at level 3 is SC3*. */
const atLevel = (pattern: string, level: number) => pattern.replace(/\d/, String(level));

/**
 * The degree audit: which bucket every module counts in, progress against each minimum, the MPE slot and level rule, extras
 * spilling into BDE, and the best specialisations.
 *
 * Bucket AUs are MINIMUMS. Having more than a minimum (for example 22 AU of BDE, or 138 AU in total) never produces an item;
 * only a shortfall does. Every shortfall is a hard requirement, and an ICC shortfall (Common Core, Professional Series,
 * CSL) can never be traded for AU elsewhere.
 */
export function buildDegreeAudit(input: AuditInput): DegreeAudit {
  const { plan, terms, catalogue, programme, settings } = input;
  const rp = ruleParams(programme, settings);
  const withEx = withExchangeModules(terms, plan, catalogue);
  const assignment = assignBuckets({ terms: withEx.terms, catalogue, programme, bucketOverrides: plan.bucketOverrides, exchange: withEx.info, settings });

  // ---- bucket totals ---------------------------------------------------------------------------------------
  const sums = new Map<string, { earned: number; planned: number }>();
  for (const m of assignment.modules) {
    if (m.bucketId === null) continue;
    const s = sums.get(m.bucketId) ?? { earned: 0, planned: 0 };
    s.planned += m.au;
    if (m.state === 'earned') s.earned += m.au;
    sums.set(m.bucketId, s);
  }
  const buckets = programme.buckets.map((b) => progressOf(b, sums, sums, (id) => rp.minimumAU.get(id) ?? 0)); // 'icc' (sub-bucket unknown) adds to the ICC total only
  const totalEarned = buckets.reduce((a, b) => a + b.earned, 0);
  const totalPlanned = buckets.reduce((a, b) => a + b.planned, 0);

  // ---- hard shortfalls and suggestions ---------------------------------------------------------------------
  const unmet: UnmetItem[] = [];
  const pathLabel = (b: BucketProgress, top: BucketProgress) => (b === top ? b.label : `${top.label}, ${b.label}`);
  for (const top of buckets) {
    for (const leaf of leavesOf(top)) {
      if (leaf.shortfall > 0) {
        unmet.push({
          kind: 'bucket',
          hard: true,
          bucketId: leaf.id,
          moduleIds: [],
          message: `${pathLabel(leaf, top)}: ${fmt(leaf.planned)} of ${fmt(leaf.required)} AU planned, ${fmt(leaf.shortfall)} AU short.`,
          hint: `Plan at least ${fmt(leaf.shortfall)} more AU in this bucket. This is a minimum for graduation.${(rp.alternativeAU.get(leaf.id)?.length ?? 0) > 1 ? ` It can be met in more than one way (${(rp.alternativeAU.get(leaf.id) ?? []).map(fmt).join(' or ')} AU, see "Choices in your degree"); the lowest is the least that can be enough.` : ''}`,
        });
      }
    }
  }
  // Courses with their own slots (MPE): the requirement is the number of courses and how many match a level pattern; the slot
  // labels (MPE-1..6) are only a guide, and the first slots may accept a lower level.
  const sr = rp.slotRule;
  if (sr) {
    const label = shortLabel(programme.buckets.find((b) => b.id === sr.bucketId)?.label ?? sr.bucketId);
    const count = sr.count;
    const levelRule = sr.levels[0];
    const emptySlots = assignment.mpeSlots.filter((s) => s.occupant === null);
    const heldSlots = assignment.mpeSlots.filter((s) => s.occupant?.placeholder);
    const filledSlots = assignment.mpeSlots.length - emptySlots.length;
    const matching = levelRule ? assignment.modules.filter((m) => m.mpeSlot !== null && !m.placeholder && matchesPattern(m.code, levelRule.pattern)).length : 0;
    const pat = levelRule ? patternLabel(levelRule.pattern) : '';
    const levelOfPattern = levelRule ? Number(/\d/.exec(levelRule.pattern)?.[0]) : NaN;
    const looser = levelRule ? assignment.mpeSlots.filter((s) => s.allowedLevels.some((l) => l !== levelOfPattern)) : [];
    const looserLevels = levelRule ? [...new Set(assignment.mpeSlots.flatMap((s) => s.allowedLevels).filter((l) => l !== levelOfPattern))] : [];
    const looserPat = levelRule && looserLevels.length > 0 ? patternLabel(atLevel(levelRule.pattern, looserLevels[0] as number)) : '';
    const mustLine = levelRule ? ` At least ${levelRule.n} of the ${count} must be ${pat} (${matching} so far).` : '';
    const mayLine = looser.length > 0 && looserPat ? ` The first ${word(looser.length)} may be ${looserPat}.` : '';
    if (emptySlots.length > 0) {
      unmet.push({
        kind: 'mpe-slot',
        hard: true,
        bucketId: sr.bucketId,
        moduleIds: [],
        message: `${label}: ${filledSlots} of ${count} ${label} courses are planned, so ${emptySlots.length} more ${emptySlots.length === 1 ? 'is' : 'are'} needed.${mustLine}`,
        hint: `Add ${label} courses${levelRule ? `, at least ${word(levelRule.n)} of them ${pat}` : ''}.${mayLine}`,
      });
    }
    if (heldSlots.length > 0) {
      unmet.push({
        kind: 'open-slot',
        hard: false,
        bucketId: sr.bucketId,
        moduleIds: heldSlots.map((s) => (s.occupant as { moduleId: string }).moduleId),
        message: `${heldSlots.length} ${label} place${heldSlots.length === 1 ? ' is' : 's are'} still empty placeholders: pick the courses${levelRule ? ` (at least ${levelRule.n} of the ${count} must be ${pat}${looser.length > 0 && looserPat ? `; the first ${word(looser.length)} may be ${looserPat}` : ''})` : ''}.`,
      });
    }
  }
  for (const m of assignment.modules) {
    if (m.how === 'unplaced-mpe' && !m.placeholder) {
      unmet.push({ kind: 'advice', hard: false, moduleIds: [m.moduleId], message: `${m.code} cannot count as an MPE yet. ${m.note}`, hint: 'Plan more level 4 MPEs, or choose BDE for it yourself.' });
    }
    if (m.overridden && m.bucketId !== null && m.bucketId === rp.slotRule?.spillTo && m.type === 'MPE' && !assignment.mpeMet) {
      unmet.push({ kind: 'advice', hard: false, moduleIds: [m.moduleId], message: `${m.code} is counted as BDE by your choice while the MPE slots are not all filled.` });
    }
    if (m.how === 'icc-unspecified') {
      unmet.push({ kind: 'advice', hard: false, moduleIds: [m.moduleId], message: `${m.code} is ICC but not known to be Common Core, Professional Series or CSL, so it counts toward no ICC part yet.`, hint: 'Choose its bucket.' });
    }
  }
  for (const x of withEx.excluded) {
    unmet.push({ kind: 'advice', hard: false, moduleIds: [], message: `Exchange module ${x.mapping.hostCode} (${x.mapping.hostAU} AU) is not counted. ${x.reason}` });
  }
  unmet.sort((a, b) => Number(b.hard) - Number(a.hard));

  // ---- specialisations -------------------------------------------------------------------------------------
  const award = rp.award;
  const specRules = {
    minCourses: award?.minCourses ?? 0,
    minAU: award?.minAU ?? 0,
    maxAwarded: award?.maxAwards ?? 0,
    ...(award?.maxPassFailPerList !== undefined ? { maxPassFailPerSpec: award.maxPassFailPerList } : {}),
    ...(award?.maxGenericPerList !== undefined ? { maxGenericPerSpec: award.maxGenericPerList } : {}),
    ...(award?.maxGenericTotal !== undefined ? { maxGenericTotal: award.maxGenericTotal } : {}),
  };
  const lists = award?.lists ?? [];
  const specIds = lists.map((s) => s.id);
  // Only courses read in these buckets (MPE, BDE) can count toward an award.
  const awardBuckets = new Set(award?.countedBuckets ?? []);
  const invalidPins: DegreeAudit['invalidPins'] = [];
  const toCourse = (m: AssignedModule): SpecCourse | null => {
    // Only courses read as MPE or BDE count.
    if (m.bucketId === null || !awardBuckets.has(m.bucketId) || m.placeholder) return null;
    // An exchange MPE with no NTU course is on no list: it counts only for the specialisation the student pins it to.
    const wildcard = m.exchange?.wildcard === true;
    if (!wildcard && m.specialisations.length === 0) return null;
    const pin = plan.specialisationOverrides[m.moduleId];
    let specs: readonly string[] = m.specialisations;
    let pinned: string | undefined;
    if (wildcard) {
      if (pin === undefined) return null;
      if (!specIds.includes(pin)) {
        invalidPins.push({ moduleId: m.moduleId, code: m.code || m.title, specId: pin });
        return null;
      }
      specs = [pin];
      pinned = pin;
    } else if (pin !== undefined) {
      if (m.specialisations.includes(pin)) pinned = pin;
      else invalidPins.push({ moduleId: m.moduleId, code: m.code, specId: pin });
    }
    const course: SpecCourse = { moduleId: m.moduleId, code: m.code || m.title, title: m.title, au: m.au, state: m.state, specs };
    if (pinned !== undefined) course.pinned = pinned;
    if (m.exchange && m.type === 'MPE') {
      course.passFail = true;
      if (m.exchange.generic) course.generic = true;
    }
    return course;
  };
  const all = assignment.modules.map(toCourse).filter((c): c is SpecCourse => c !== null);
  for (const [moduleId, specId] of Object.entries(plan.specialisationOverrides)) {
    const m = assignment.modules.find((x) => x.moduleId === moduleId);
    if (m && !all.some((c) => c.moduleId === moduleId) && m.bucketId !== null && awardBuckets.has(m.bucketId) && !m.exchange?.wildcard && !m.specialisations.includes(specId) && !invalidPins.some((p) => p.moduleId === moduleId)) {
      invalidPins.push({ moduleId, code: m.code, specId });
    }
  }
  const earnedOnly = all.filter((c) => c.state === 'earned');
  const chosen = (plan.targetSpecialisations ?? []).filter((id, i, a) => specIds.includes(id) && a.indexOf(id) === i);
  const suggestion = planSpecialisations(all, specIds, specRules);
  // With a choice, only the chosen specialisations are considered; without one, the suggestion is shown (and labelled as such).
  const considered = chosen.length > 0 ? chosen : specIds;
  const activePlan = chosen.length > 0 ? planSpecialisations(all, chosen, specRules) : suggestion;
  const nowPlan = planSpecialisations(earnedOnly, considered, specRules);
  const specs: SpecAudit[] = lists.map((s) => {
    const standing = standingOf(all, s.id, specRules);
    const standingEarned = standingOf(earnedOnly, s.id, specRules);
    const inBest = activePlan.awarded.includes(s.id);
    const isChosen = chosen.includes(s.id);
    return {
      id: s.id,
      name: s.name,
      standing,
      standingEarned,
      awardedNow: nowPlan.awarded.includes(s.id),
      achievable: inBest,
      counted: inBest ? (activePlan.assignment[s.id] ?? []) : [],
      leftOut: !inBest && !(chosen.length > 0 && !isChosen) && standing.needCourses === 0 && standing.needAU === 0,
      chosen: isChosen,
      suggested: suggestion.awarded.includes(s.id),
      chosenShort: isChosen && !inBest,
    };
  });

  return { totalRequired: rp.minimumAU.get('*') ?? 0, totalEarned, totalPlanned, buckets, assignment, unmet, specs, chosen, suggestion, activePlan, nowPlan, exchangeExcluded: withEx.excluded, rules: rp, specRules, showingSuggestion: chosen.length === 0, chosenOverLimit: chosen.length > specRules.maxAwarded, invalidPins };
}
