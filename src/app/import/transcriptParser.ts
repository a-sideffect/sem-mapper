/**
 * Transcript text -> semester-grouped module rows. A faithful port of the gpa mapper app's parser: for the same
 * text it returns the same groups and rows (row ids are the only difference; they are numbered here).
 *
 * Transcripts come out in very different shapes depending on the source (portal table copy vs a PDF's extracted
 * text, which can wrap a long course title onto its own line, with the AU/Grade/Point values before or after
 * that continuation). So rather than assuming column order, the parser walks the text token by token:
 *   - any token that looks like a module code opens a new pending record; every token on every line until the
 *     next code or semester header is collected into it;
 *   - when a record closes, the "<AU> <grade> <point?>" cluster is found anywhere in its tokens and everything
 *     else, in original order, is the course name.
 * The result is a best effort and is always shown in an editable review table before anything is saved.
 */

// Words that only ever appear in a transcript's table header row. A line made up entirely of these is skipped.
const HEADER_WORDS = new Set(['code', 'course', 'au', 'grade', 'point', 'points', 'module', 'title', 'no']);

// Grade tokens as printed on an NTU transcript. CU/CF are NTU's codes for a pass/fail-graded module
// (Complete Satisfactory / Complete Fail) and EX is an exemption; they map onto this app's own vocabulary.
const TRANSCRIPT_GRADE_TOKENS = new Set(['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D+', 'D', 'F', 'S', 'U', 'CU', 'CF', 'LOA', 'MC', 'EX']);
const TRANSCRIPT_GRADE_MAP: Record<string, string> = { CU: 'Pass', CF: 'Fail', EX: 'Exempted' };

// A module code TOKEN: 2-3 letters, 3-4 digits, optional trailing letters ("CC0003", "EG1001", "MH1812A").
const CODE_TOKEN_RE = /^[A-Z]{2,3}\d{3,4}[A-Z]{0,2}$/i;
const NUMBER_TOKEN_RE = /^\d+(?:\.\d+)?$/;
// A line announcing a new semester / academic year block.
const SEMESTER_HEADER_RE = /semester|academic year|\bAY\s*\d{2,4}|^year\s+\d/i;

// Page furniture an NTU transcript prints around the module table: the per-semester summary, the end-of-results notice, the page
// footer and the header repeated on every page. None of it belongs to a module, so everything from the first such phrase on a line
// is cut off, and the lines that follow are skipped until the next module row or semester heading.
const BOILERPLATE_RES: readonly RegExp[] = [
  /no\.?\s*of\s+academic\s+units/i,
  /cumulative\s+grade\s+point/i,
  /total\s+academic\s+units/i,
  /end\s+of\s+results/i,
  /complete\s+transcript/i,
  /conferment\s+of\s+degree/i,
  /print\s+date/i,
  /computer[\s-]generated/i,
  /\bpage\s+\d+\s+of\s+\d+/i,
  /nanyang\s+technological/i,
  /examination\s+results/i,
  /name\s+of\s+student/i,
  /matric\s+no/i,
  /\bprogramme\s*:/i,
];
// A heading that really starts a semester block (used to leave the skipped page furniture).
const STRONG_SEMESTER_RE = /\bsemester\b|^academic\s+year\s*\d|^ay\s*\d|special\s+term/i;

/** Index where page furniture starts on this line, or -1 when the line has none. */
function boilerplateStart(line: string): number {
  let at = -1;
  for (const re of BOILERPLATE_RES) {
    const m = re.exec(line);
    if (m && (at === -1 || m.index < at)) at = m.index;
  }
  return at;
}

export interface TranscriptRow {
  id: string;
  code: string;
  name: string;
  /** As text, because the review table lets the student edit it. '' when not found. */
  au: string;
  /** A grade in this app's vocabulary, or '' when none was found. */
  grade: string;
  type: string;
  include: boolean;
}

export interface TranscriptGroup {
  label: string;
  rows: TranscriptRow[];
}

/** True if every word on the line is a known table-header word. */
export function isHeaderLine(line: string): boolean {
  const words = line.toLowerCase().replace(/[^a-z\s/]/g, '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  return words.every((w) => HEADER_WORDS.has(w));
}

function normalizeTranscriptGrade(token: string): string {
  const t = token.toUpperCase();
  return TRANSCRIPT_GRADE_MAP[t] ?? t;
}

/**
 * Finds the "<AU> <grade> <gradePoint?>" cluster in a flat token list, wherever it sits (scanning back to front,
 * so a number-like word in a title never beats the real, rightmost data cluster). Null if there is none.
 */
export function extractRowFields(tokens: readonly string[]): { name: string; au: string; grade: string; point: string } | null {
  for (let i = tokens.length - 1; i >= 1; i--) {
    const t = (tokens[i] as string).toUpperCase();
    if (!TRANSCRIPT_GRADE_TOKENS.has(t)) continue;
    if (!NUMBER_TOKEN_RE.test(tokens[i - 1] as string)) continue;
    const au = tokens[i - 1] as string;
    const grade = normalizeTranscriptGrade(t);
    let consumedEnd = i + 1;
    let point = '';
    if (i + 1 < tokens.length && NUMBER_TOKEN_RE.test(tokens[i + 1] as string)) {
      point = tokens[i + 1] as string;
      consumedEnd = i + 2;
    }
    const nameTokens = tokens.slice(0, i - 1).concat(tokens.slice(consumedEnd));
    return { name: nameTokens.join(' '), au, grade, point };
  }
  return null;
}

export function parseTranscriptText(text: string): TranscriptGroup[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const groups: TranscriptGroup[] = [];
  let currentLabel = 'Imported Modules';
  let pending: { code: string; tokens: string[]; label: string } | null = null;
  let counter = 0;

  const ensureGroup = (label: string): TranscriptGroup => {
    let g = groups.find((x) => x.label === label);
    if (!g) {
      g = { label, rows: [] };
      groups.push(g);
    }
    return g;
  };

  const flush = (): void => {
    if (!pending) return;
    const tokens = pending.tokens.filter((t) => !/^(-|N\.?A\.?)$/i.test(t));
    const fields = extractRowFields(tokens);
    ensureGroup(pending.label).rows.push({
      id: `row-${++counter}`,
      code: pending.code,
      name: (fields ? fields.name : tokens.join(' ')).replace(/\s+/g, ' ').trim(),
      au: fields ? fields.au : '',
      grade: fields ? fields.grade : '',
      type: pending.code.startsWith('CC') ? 'ICC' : 'Core',
      include: true,
    });
    pending = null;
  };

  const handle = (line: string): void => {
    if (isHeaderLine(line)) return;
    const tokens = line.split(/\s+/).filter(Boolean);
    const codeIdx = tokens.findIndex((t) => CODE_TOKEN_RE.test(t));
    if (SEMESTER_HEADER_RE.test(line) && codeIdx === -1) {
      flush();
      currentLabel = line;
      return;
    }
    if (codeIdx === -1) {
      if (pending) pending.tokens.push(...tokens);
      return; // stray line before any module code / header: ignore
    }
    if (codeIdx > 0 && pending) pending.tokens.push(...tokens.slice(0, codeIdx));
    flush();
    pending = { code: (tokens[codeIdx] as string).toUpperCase(), tokens: tokens.slice(codeIdx + 1), label: currentLabel };
  };

  let skipping = false; // inside page furniture: ignore lines until the next module row or semester heading
  for (const raw of lines) {
    const cut = boilerplateStart(raw);
    if (skipping) {
      const startsData = cut < 0 && (raw.split(/\s+/).some((t) => CODE_TOKEN_RE.test(t)) || STRONG_SEMESTER_RE.test(raw));
      if (!startsData) continue;
      skipping = false;
    }
    handle(cut >= 0 ? raw.slice(0, cut).trim() : raw);
    if (cut >= 0) {
      flush(); // the module before the furniture is complete; nothing after it belongs to it
      skipping = true;
    }
  }
  flush();

  return groups;
}

// ---- PDF text reconstruction -------------------------------------------------------------------------------

/** One positioned text run, as pdf.js reports it. */
export interface PdfTextItem {
  str: string;
  /** pdf.js text matrix: [a, b, c, d, x, y]. */
  transform: readonly number[];
}

/**
 * pdf.js gives positioned text runs, not lines, so rows are rebuilt here: runs are bucketed by y (with a small
 * tolerance for baseline jitter), each bucket is sorted left to right by x, and buckets are emitted top to
 * bottom. More reliable than trusting a viewer's own copy-paste order. Same algorithm as the gpa mapper app.
 */
export function pdfPagesToText(pages: readonly (readonly PdfTextItem[])[]): string {
  let out = '';
  for (const items of pages) {
    const buckets: { y: number; parts: { x: number; str: string }[] }[] = [];
    for (const item of items) {
      if (!item.str || !item.str.trim()) continue;
      const y = item.transform[5] as number;
      const x = item.transform[4] as number;
      let bucket = buckets.find((l) => Math.abs(l.y - y) <= 2.5);
      if (!bucket) {
        bucket = { y, parts: [] };
        buckets.push(bucket);
      }
      bucket.parts.push({ x, str: item.str });
    }
    buckets.sort((a, b) => b.y - a.y);
    for (const bucket of buckets) {
      bucket.parts.sort((a, b) => a.x - b.x);
      out += bucket.parts.map((p) => p.str).join(' ').replace(/\s+/g, ' ').trim() + '\n';
    }
    out += '\n';
  }
  return out;
}
