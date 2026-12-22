/**
 * A layout profile: the words and patterns that say how one kind of curriculum document is laid out (its header labels, block
 * titles, type names, placeholder codes). A profile is DATA: a new faculty or university needs a new profile file, not new code.
 * All patterns are written as strings in the profile and compiled once, case-insensitively.
 */

export type FieldId = 'code' | 'title' | 'type' | 'au' | 'prereq' | 'offering' | 's1' | 's2';
export const FIELD_IDS: readonly FieldId[] = ['code', 'title', 'type', 'au', 'prereq', 'offering', 's1', 's2'];

export interface TypeRule {
  match: string;
  /** The module type ("Core", "ICC", "MPE", "BDE"). */
  type: string;
  /** Leaf bucket id this label counts toward. */
  bucket: string;
  /** Rows of this type with no real code are slots of this kind. */
  slotKind?: 'mpe' | 'bde' | 'csl';
  /** Slot id, with $1 for the first captured group ("MPE-$1"). */
  slotId?: string;
  /** A required choice (MPE-C: the final year project counted as an MPE). */
  compulsory?: boolean;
}

export interface BucketRule {
  match: string;
  id: string;
  /** Parent bucket id; the parent needs its own rule (it gives the parent's label when the document has none). */
  parent?: string;
  label?: string;
}

export interface LayoutProfileData {
  id: string;
  name: string;
  version: number;
  headerLabels: Record<FieldId, string[]>;
  /** A row is a table header when at least this many of its cells match field labels. */
  headerMinFields: number;
  meta: {
    lastUpdated: string[];
    /** Group 1 and 2 are the two years of "AY2025-2026". */
    cohort: string[];
    programmeTitle: string[];
    /** Lines right under the title that belong to it ("WITH SECOND MAJOR IN ..."). */
    programmeTitleMore?: string[];
    /** Applied to the sheet name: group 1 the two-digit start year, group 2 the programme code ("U25_CE"). */
    sheetName: string;
    restricted: string[];
  };
  blocks: {
    summaryTitle: string[];
    scheduleTitle: string[];
    semesterHeading: string[];
    semesterTotal: string[];
    yearTotal: string[];
    grandTotal: string[];
    notesTitle: string[];
    mpeStructureTitle: string[];
  };
  summary: { yearHeader: string[]; yearRow: string[]; totalRow: string[]; totalColumn: string[] };
  buckets: BucketRule[];
  types: TypeRule[];
  placeholders: { code: string[] };
  /** Text in a prerequisite/remarks cell that is a remark, not a prerequisite. */
  remarks: string[];
  /** Remarks that mean the row is conditional (counted only for some students). */
  conditionalRemarks: string[];
  partInTitle: string;
  continuation: { first: string[]; later: string[] };
  offering: { yes: string[]; notOffered: string[]; tbc: string[] };
  /** Group 1 lists the programmes: "(Only for CSC)". */
  restrictionNote: string;
  /** Titles that identify the internship and the final year project among the schedule's modules. */
  roles: { internship: string[]; fyp: string[] };
  /** Lists that are plain MPE lists and not awards (headings matching these are not specialisations). */
  lists: { nonAward: string[] };
  /**
   * Rules this kind of document does not state in a table. They come from the student's own programme rules and are
   * proposed in review, never applied silently.
   */
  requirementDefaults: {
    award: { minCourses: number; minAU: number; maxAwards: number; noDoubleCount: boolean; maxPassFailPerList: number; maxGenericPerList: number; maxGenericTotal: number; countedBuckets: string[] };
    honoursBands: { label: string; minCGPA: number }[];
    distinction: { minCGPA: number; minGrade: string };
    /** Which part of CSL carries its AU. */
    cslCountedInPart: number;
    internship: { requireLetterGrade: boolean; allowedTermKinds: string[] };
    /** What cannot be done on exchange: every module of these types, and the modules whose title matches one of these patterns. */
    noExchange?: { types: string[]; titles: string[] };
  };
  /** Settings a new programme starts with (AU caps, FGO allowances, exchange thresholds, backups). */
  settingsDefaults: Record<string, unknown>;
}

export interface CompiledProfile {
  data: LayoutProfileData;
  headerLabels: Record<FieldId, Set<string>>;
  lastUpdated: RegExp[];
  cohort: RegExp[];
  programmeTitle: RegExp[];
  programmeTitleMore: RegExp[];
  sheetName: RegExp;
  restricted: RegExp[];
  blocks: Record<keyof LayoutProfileData['blocks'], RegExp[]>;
  summary: { yearHeader: RegExp[]; yearRow: RegExp[]; totalRow: RegExp[]; totalColumn: RegExp[] };
  buckets: { rule: BucketRule; re: RegExp }[];
  types: { rule: TypeRule; re: RegExp }[];
  placeholderCode: RegExp[];
  remarks: RegExp[];
  conditionalRemarks: RegExp[];
  partInTitle: RegExp;
  continuation: { first: RegExp[]; later: RegExp[] };
  offering: { yes: Set<string>; notOffered: RegExp[]; tbc: RegExp[] };
  restrictionNote: RegExp;
  roles: { internship: RegExp[]; fyp: RegExp[] };
  nonAwardLists: RegExp[];
  /** Patterns for the titles of modules that cannot be done on exchange (empty when the profile names none). */
  noExchangeTitles: RegExp[];
}

export class ProfileError extends Error {
  constructor(readonly problems: string[]) {
    super(`The layout profile is not usable: ${problems.join('; ')}`);
    this.name = 'ProfileError';
  }
}

/** Header label comparison: lower case, one space, no trailing colon. */
export const labelKey = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').replace(/[:.]+$/, '').trim();

/** Compiles a profile, collecting every problem (a bad pattern, a missing section) instead of stopping at the first. */
export function compileProfile(data: LayoutProfileData): CompiledProfile {
  const problems: string[] = [];
  const re = (src: string, where: string): RegExp => {
    try {
      return new RegExp(src, 'i');
    } catch {
      problems.push(`${where}: "${src}" is not a valid pattern`);
      return /(?!)/;
    }
  };
  const list = (xs: string[] | undefined, where: string): RegExp[] => {
    if (!Array.isArray(xs)) {
      problems.push(`${where} is missing`);
      return [];
    }
    return xs.map((x) => re(x, where));
  };
  const labels = {} as Record<FieldId, Set<string>>;
  for (const f of FIELD_IDS) {
    const v = data.headerLabels?.[f];
    if (!Array.isArray(v) || v.length === 0) problems.push(`headerLabels.${f} needs at least one label`);
    labels[f] = new Set((v ?? []).map(labelKey));
  }
  if (!Number.isInteger(data.headerMinFields) || data.headerMinFields < 2) problems.push('headerMinFields must be a whole number, 2 or more');
  const blocks = {} as CompiledProfile['blocks'];
  for (const k of ['summaryTitle', 'scheduleTitle', 'semesterHeading', 'semesterTotal', 'yearTotal', 'grandTotal', 'notesTitle', 'mpeStructureTitle'] as const) blocks[k] = list(data.blocks?.[k], `blocks.${k}`);
  const bucketIds = new Set((data.buckets ?? []).map((b) => b.id));
  for (const b of data.buckets ?? []) if (b.parent !== undefined && !bucketIds.has(b.parent)) problems.push(`buckets: "${b.id}" names a parent "${b.parent}" that has no rule`);
  for (const t of data.types ?? []) if (!bucketIds.has(t.bucket)) problems.push(`types: "${t.match}" counts toward "${t.bucket}", which has no bucket rule`);
  const compiled: CompiledProfile = {
    data,
    headerLabels: labels,
    lastUpdated: list(data.meta?.lastUpdated, 'meta.lastUpdated'),
    cohort: list(data.meta?.cohort, 'meta.cohort'),
    programmeTitle: list(data.meta?.programmeTitle, 'meta.programmeTitle'),
    programmeTitleMore: list(data.meta?.programmeTitleMore ?? [], 'meta.programmeTitleMore'),
    sheetName: re(data.meta?.sheetName ?? '', 'meta.sheetName'),
    restricted: list(data.meta?.restricted, 'meta.restricted'),
    blocks,
    summary: {
      yearHeader: list(data.summary?.yearHeader, 'summary.yearHeader'),
      yearRow: list(data.summary?.yearRow, 'summary.yearRow'),
      totalRow: list(data.summary?.totalRow, 'summary.totalRow'),
      totalColumn: list(data.summary?.totalColumn, 'summary.totalColumn'),
    },
    buckets: (data.buckets ?? []).map((rule) => ({ rule, re: re(rule.match, `buckets "${rule.id}"`) })),
    types: (data.types ?? []).map((rule) => ({ rule, re: re(rule.match, `types "${rule.match}"`) })),
    placeholderCode: list(data.placeholders?.code, 'placeholders.code'),
    remarks: list(data.remarks, 'remarks'),
    conditionalRemarks: list(data.conditionalRemarks, 'conditionalRemarks'),
    partInTitle: re(data.partInTitle ?? '', 'partInTitle'),
    continuation: { first: list(data.continuation?.first, 'continuation.first'), later: list(data.continuation?.later, 'continuation.later') },
    offering: {
      yes: new Set((data.offering?.yes ?? []).map((s) => s.trim())),
      notOffered: list(data.offering?.notOffered, 'offering.notOffered'),
      tbc: list(data.offering?.tbc, 'offering.tbc'),
    },
    restrictionNote: re(data.restrictionNote ?? '', 'restrictionNote'),
    roles: { internship: list(data.roles?.internship, 'roles.internship'), fyp: list(data.roles?.fyp, 'roles.fyp') },
    nonAwardLists: list(data.lists?.nonAward, 'lists.nonAward'),
    noExchangeTitles: (data.requirementDefaults?.noExchange?.titles ?? []).map((x) => re(x, 'requirementDefaults.noExchange.titles')),
  };
  if (!data.requirementDefaults) problems.push('requirementDefaults is missing');
  if (!data.settingsDefaults) problems.push('settingsDefaults is missing');
  if (problems.length > 0) throw new ProfileError(problems);
  return compiled;
}

export const matchesAny = (text: string, res: readonly RegExp[]): RegExpExecArray | null => {
  for (const r of res) {
    const m = r.exec(text);
    if (m) return m;
  }
  return null;
};
