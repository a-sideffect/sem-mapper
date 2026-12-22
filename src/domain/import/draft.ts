import type { CellSource } from './grid';
import type { ParsedPrereq } from '../prereq/tree';
import type { FieldId } from './profile';

/**
 * What the Classify, Map, Normalise and Validate stages produce for one document: everything found in it, each value with the
 * place it came from, and everything that needs the student's eye (flags and failed checks). Nothing here is saved or applied;
 * the review screen shows it, and only what the student confirms becomes a programme.
 */

export interface Locator {
  file: string;
  /** Readable: "U25_CE!B7", or "page 1, line 12" for a PDF. */
  where: string;
  source: CellSource;
}

export type Severity = 'info' | 'warn' | 'error';

export interface ReviewFlag {
  code: string;
  severity: Severity;
  message: string;
  at?: Locator;
}

/** A number as a document writes it. */
export type AuValue =
  | { kind: 'number'; amount: number }
  /** "35 / 36": two ways of meeting a requirement. Never read as one number. */
  | { kind: 'alternatives'; amounts: number[]; raw: string }
  /** "-": a conditional module, or 0 AU (a later CSL part). Needs the student's decision. */
  | { kind: 'dash'; raw: string }
  | { kind: 'blank' }
  | { kind: 'text'; raw: string };

export interface SlotDraft {
  id: string;
  kind: 'mpe' | 'bde' | 'csl';
  /** Code patterns written in the code cell: ["SC3xxx", "SC4xxx"]. Empty for a slot with no code. */
  codePatterns: string[];
  part?: number;
}

export interface ScheduleRow {
  at: Locator;
  /** Upper case; '' when the row has none. */
  code: string;
  codeRaw: string;
  title: string;
  typeRaw: string;
  /** Module type ("Core", "ICC", "MPE", "BDE"), or null when the type label is unknown. */
  type: string | null;
  bucketId: string | null;
  /** MPE-C: a required course that counts as an MPE. */
  compulsory: boolean;
  au: AuValue;
  prereqRaw: string;
  prereq: ParsedPrereq;
  /** A remark that is not a prerequisite ("Refer to Class Schedule", "(Continue in Y3S1)"). */
  remark: string | null;
  /** The row is conditional ("For student failed QET"): counted only for some students. */
  conditional: boolean;
  /** Part number of a multi-part module ("Final Year Project (Part 1)"), or null. */
  part: number | null;
  /** Set when the row is a place to fill in, not a module. */
  slot: SlotDraft | null;
  fields: Partial<Record<FieldId, Locator>>;
}

export interface TotalAt {
  value: AuValue;
  at: Locator;
}

export interface SemesterDraft {
  /** 1 to 4 (year of study) and 1 or 2. */
  year: number;
  semester: number;
  heading: Locator;
  rows: ScheduleRow[];
  total: TotalAt | null;
  /** How the columns of this table were found: field, its label as written, and the columns it covers. */
  columns: MappedColumn[];
}

export interface MappedColumn {
  field: FieldId;
  label: string;
  colStart: number;
  colEnd: number;
}

export interface BucketDraft {
  id: string;
  label: string;
  parentId: string | null;
  /** The header text it was found under, joined ("ICC Common - Core"). */
  columnLabel: string;
  /** The minimum AU the summary's total row gives for it, or null when the row has none. */
  required: AuValue | null;
}

export interface SummaryRow {
  label: string;
  /** 1 to 4 for a year row, null for the total row. */
  year: number | null;
  at: Locator;
  /** By bucket id; "total" is the Total AU column. */
  values: Record<string, AuValue>;
}

export interface SummaryDraft {
  at: Locator;
  buckets: BucketDraft[];
  rows: SummaryRow[];
  totalRow: SummaryRow | null;
}

export interface MpeStructureRow {
  at: Locator;
  slotId: string;
  codePatterns: string[];
  au: AuValue;
  remarks: string;
}

export interface MpeStructureDraft {
  at: Locator;
  rows: MpeStructureRow[];
  total: TotalAt | null;
}

export type OfferFlag = 'yes' | 'no' | 'tbc' | 'unknown';

export interface OfferingDraft {
  s1: OfferFlag;
  s2: OfferFlag;
  /** The cell texts as written. */
  raw: { s1: string; s2: string };
  /** The document says "Not offered": kept as a fact, not just as two "no"s. */
  notOffered: boolean;
}

export interface ListEntry {
  at: Locator;
  code: string;
  title: string;
  au: AuValue;
  offering: OfferingDraft;
  prereqRaw: string;
  prereq: ParsedPrereq;
  remark: string | null;
  /** Programmes a note restricts it to: "(Only for CSC)" gives ["CSC"]. */
  restrictedTo: string[];
}

export interface ListDraft {
  /** The heading as written, case tidied ("Artificial Intelligence"). */
  name: string;
  id: string;
  heading: Locator;
  entries: ListEntry[];
  columns: MappedColumn[];
}

export interface NotesDraft {
  heading: string;
  at: Locator;
  lines: { text: string; at: Locator }[];
}

export interface YearTotalDraft {
  year: number;
  value: AuValue;
  at: Locator;
}

export interface ProgrammeMeta {
  /** From the sheet name ("U25_CE" gives "CE"), or null. */
  code: string | null;
  /** From "CURRICULUM FOR COMPUTER ENGINEERING": "Computer Engineering". */
  name: string | null;
  /** "AY2025" (start year), from the document, or from the sheet name when the document has none. */
  cohort: string | null;
  cohortSource: 'document' | 'sheet-name' | null;
  /** As written, with dashes tidied: "AY2025-2026". */
  cohortRaw: string | null;
  /** "05 Oct 2026" as written, or null when the document has none. */
  lastUpdated: string | null;
  lastUpdatedAt: Locator | null;
  /** The document is marked "Classification: Restricted". */
  restricted: boolean;
}

/** 'coverage' asks whether a part was read at all; the others compare figures that were. */
export type CheckKind = 'coverage' | 'semester-total' | 'year-total' | 'grand-total' | 'summary-sums' | 'summary-vs-schedule' | 'mpe-structure';

export interface CheckResult {
  kind: CheckKind;
  ok: boolean;
  message: string;
  at?: Locator;
}

export interface ImportDraft {
  file: string;
  /** The sheet name for a workbook; null for a PDF. */
  sheet: string | null;
  profileId: string;
  meta: ProgrammeMeta;
  summary: SummaryDraft | null;
  semesters: SemesterDraft[];
  yearTotals: YearTotalDraft[];
  grandTotal: TotalAt | null;
  mpeStructure: MpeStructureDraft | null;
  lists: ListDraft[];
  notes: NotesDraft[];
  /** Everything that needs the student's eye. */
  flags: ReviewFlag[];
  /** Every total and sum the document states, checked; failures are listed with where they are. */
  checks: CheckResult[];
}
