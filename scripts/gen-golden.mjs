/**
 * Golden fixture generator.
 *
 * Loads the OLD gpa mapper app (READ-ONLY) in a Node `vm` sandbox with stub DOM/localStorage, feeds it fixed
 * sample data, and records what the old code computes. The new code is then tested against these files, so the
 * old app is the oracle and no expected value is derived by hand.
 *
 *   node scripts/gen-golden.mjs            writes tests/golden/*.json
 *
 * The old file is only read. Nothing is written outside tests/golden/.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const oldHtmlPath = path.resolve(root, '..', 'gpa mapper', 'index.html');
const outDir = path.join(root, 'tests', 'golden');

// ---- Load the old app's inline script into a sandbox -----------------------------------------------------
const html = fs.readFileSync(oldHtmlPath, 'utf8');
const m = html.match(/<script>\r?\n([\s\S]*)<\/script>\s*<\/body>/);
if (!m) throw new Error('Could not find the inline script in the old app');
const script = m[1];

function makeSandbox(pdfjsLib) {
  const store = new Map();
  const el = () => {
    const e = {
      innerHTML: '', value: '', textContent: '', style: {},
      setAttribute() {}, remove() {}, insertAdjacentHTML() {}, appendChild() {}, removeChild() {}, click() {},
      getContext: () => ({}),
    };
    return e;
  };
  const document = {
    getElementById: () => el(),
    createElement: () => el(),
    documentElement: { setAttribute() {} },
    body: { insertAdjacentHTML() {}, appendChild() {}, removeChild() {} },
  };
  const sandbox = {
    document,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    console,
    alert() {}, confirm: () => true,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  };
  sandbox.window = { matchMedia: () => ({ matches: false }) };
  sandbox.window.window = sandbox.window;
  if (pdfjsLib) sandbox.pdfjsLib = pdfjsLib;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(script, ctx, { filename: 'gpa-mapper-index.html.js' });
  return ctx;
}

const ctx = makeSandbox();
const run = (code) => vm.runInContext(code, ctx);

// ---- Deterministic sample data ---------------------------------------------------------------------------
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LETTERS = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D+', 'D', 'F'];
const SPECIAL = ['S', 'U', 'Pass', 'Fail', 'LOA', 'MC', 'Exempted'];
const ALL = [...LETTERS, ...SPECIAL];
const TYPES = ['Core', 'MPE', 'ICC', 'BDE', 'General'];
const AUS = [0, 0.5, 1, 2, 2, 3, 3, 3, 4];

let idc = 0;
const mod = (code, au, type, grade, isPlanned = false) => ({
  id: `m${++idc}`, code, name: `${code} name`, au, type, grade, isPlanned,
});
const sem = (name, modules) => ({ id: `s${++idc}`, name, modules });

function randomDataset(rand, retakeSafe) {
  const nSem = 1 + Math.floor(rand() * 6);
  const semesters = [];
  const pool = [];
  for (let s = 0; s < nSem; s++) {
    const n = Math.floor(rand() * 8);
    const modules = [];
    for (let i = 0; i < n; i++) {
      let code = `SC${1000 + Math.floor(rand() * 3000)}`;
      if (retakeSafe && pool.length && rand() < 0.2) code = pool[Math.floor(rand() * pool.length)];
      else while (pool.includes(code)) code = `SC${1000 + Math.floor(rand() * 3000)}`; // unique unless deliberately reused
      const type = TYPES[Math.floor(rand() * TYPES.length)];
      const au = AUS[Math.floor(rand() * AUS.length)];
      const grade = ALL[Math.floor(rand() * ALL.length)];
      const isPlanned = rand() < 0.1;
      modules.push(mod(code, au, type, grade, isPlanned));
      pool.push(code);
    }
    semesters.push(sem(`Year ${1 + Math.floor(s / 2)} Semester ${1 + (s % 2)}`, modules));
  }
  // Retake handling is DELIBERATELY different in the new app when the earlier attempt is F or MC (see the
  // retake tests). So wherever a code repeats, every attempt gets a passing letter grade, which both apps treat
  // identically. Same-term repeats are not retakes in either app.
  const seen = new Map();
  for (const s of semesters) for (const x of s.modules) seen.set(x.code, (seen.get(x.code) ?? 0) + 1);
  for (const s of semesters) {
    for (const x of s.modules) {
      if (seen.get(x.code) > 1 && (!LETTERS.includes(x.grade) || x.grade === 'F')) x.grade = 'C';
    }
  }
  return semesters;
}

const handmade = [
  { name: 'empty', semesters: [] },
  { name: 'one empty semester', semesters: [sem('Year 1 Semester 1', [])] },
  {
    name: 'all A grades',
    semesters: [sem('Year 1 Semester 1', [mod('QA1003', 3, 'Core', 'A'), mod('QA1004', 4, 'Core', 'A+'), mod('CC0903', 2, 'ICC', 'A-')])],
  },
  {
    name: 'S/U and Pass/Fail mix',
    semesters: [
      sem('Year 1 Semester 1', [
        mod('QA1003', 3, 'Core', 'B'), mod('QA1004', 4, 'Core', 'S'), mod('CC0903', 2, 'ICC', 'U'),
        mod('UE1000', 3, 'BDE', 'Pass'), mod('UE1001', 3, 'BDE', 'Fail'), mod('GE1000', 2, 'General', 'S'),
      ]),
    ],
  },
  {
    name: 'FGO bucket 1 over cap',
    semesters: [
      sem('Year 1 Semester 1', [mod('A1', 4, 'Core', 'S'), mod('A2', 4, 'MPE', 'S'), mod('A3', 4, 'ICC', 'S'), mod('A4', 3, 'Core', 'S'), mod('A5', 3, 'Core', 'B')]),
    ],
  },
  {
    name: 'LOA MC Exempted',
    semesters: [sem('Year 1 Semester 1', [mod('X1', 3, 'Core', 'LOA'), mod('X2', 3, 'Core', 'MC'), mod('X3', 3, 'Core', 'Exempted'), mod('X4', 3, 'Core', 'C+')])],
  },
  {
    name: 'half AU and zero AU',
    semesters: [sem('Year 1 Semester 1', [mod('H1', 0.5, 'BDE', 'A'), mod('H2', 1.5, 'BDE', 'C'), mod('H3', 0, 'Core', 'F'), mod('H4', 2.5, 'MPE', 'B-')])],
  },
  {
    name: 'optimizer with mixed AU sizes in both buckets',
    semesters: [
      sem('Year 1 Semester 1', [mod('B1', 4, 'Core', 'C'), mod('B2', 3, 'Core', 'D+'), mod('B3', 3, 'MPE', 'B-'), mod('B4', 2, 'ICC', 'C+'), mod('B5', 4, 'Core', 'A')]),
      sem('Year 1 Semester 2', [mod('B6', 3, 'BDE', 'D'), mod('B7', 3, 'BDE', 'C'), mod('B8', 2, 'General', 'B'), mod('B9', 4, 'Core', 'A-'), mod('B10', 3, 'ICC', 'F')]),
    ],
  },
  {
    name: 'planned modules are ignored',
    semesters: [sem('Year 1 Semester 1', [mod('P1', 3, 'Core', 'A'), mod('P2', 3, 'Core', 'F', true)]), sem('Year 1 Semester 2', [mod('P3', 3, 'Core', 'F', true)])],
  },
  {
    name: 'retake of a passed module (counts as a separate attempt)',
    semesters: [sem('Year 1 Semester 1', [mod('R1', 3, 'Core', 'C')]), sem('Year 1 Semester 2', [mod('r1 ', 3, 'Core', 'B+'), mod('R2', 3, 'Core', 'A')])],
  },
];

const rand = mulberry32(20260101);
const randoms = Array.from({ length: 80 }, (_, i) => ({ name: `random ${i + 1}`, semesters: randomDataset(rand, i % 2 === 1) }));

const ESTIMATES = [
  { targetCGPA: '4.5', remainingAU: '60' },
  { targetCGPA: '3.0', remainingAU: '10' },
  { targetCGPA: '5', remainingAU: '90' },
  { targetCGPA: '0', remainingAU: '30' },
  { targetCGPA: '4.2', remainingAU: '0.5' },
  { targetCGPA: '4.2', remainingAU: '0' },
  { targetCGPA: '', remainingAU: '30' },
  { targetCGPA: '4.0', remainingAU: '' },
];

function snapshot(dataset, estimate) {
  const input = JSON.stringify({
    semesters: dataset.semesters, targetCGPA: estimate.targetCGPA, remainingAU: estimate.remainingAU, darkMode: false,
  });
  run(`data = ${input};`);
  const out = run(`JSON.stringify({
    overall: overallStats(),
    terms: data.semesters.map((s, i) => ({
      gpa: semesterGPA(s),
      cgpa: cumulativeCGPA(i),
      stats: computeModuleStats(s.modules.filter(m => !m.isPlanned)),
      retakeFlags: s.modules.map(m => !m.isPlanned && isRetake(i, m.code)),
    })),
    fgo: computeFGO(),
    required: computeRequiredAvg(),
    optimizer: (() => {
      const r = computeFgoOptimization();
      const pick = c => ({ semId: c.semId, modId: c.modId, code: c.code, name: c.name, au: c.au, grade: c.grade, type: c.type, semName: c.semName });
      return {
        currentCGPA: r.currentCGPA, optimizedCGPA: r.optimizedCGPA,
        bucket1: r.bucket1Suggestions.map(pick), bucket2: r.bucket2Suggestions.map(pick),
        bucket1Used: r.bucket1Used, bucket2Used: r.bucket2Used,
      };
    })(),
  })`);
  return { input: JSON.parse(input), expected: JSON.parse(out) };
}

const datasets = [...handmade, ...randoms];
const gpaCases = datasets.map((d, i) => ({
  name: d.name,
  ...snapshot(d, i === 0 ? ESTIMATES[0] : ESTIMATES[i % ESTIMATES.length]),
}));
// Every dataset x every estimate pair for the estimator alone (cheap).
const estimatorCases = [];
for (const d of handmade) for (const e of ESTIMATES) {
  const s = snapshot(d, e);
  estimatorCases.push({ name: `${d.name} / ${e.targetCGPA || '-'} / ${e.remainingAU || '-'}`, input: s.input, required: s.expected.required, overall: s.expected.overall });
}

// ---- Transcript parser samples ---------------------------------------------------------------------------
const TRANSCRIPTS = {
  'tidy table': `Code Course AU Grade Grade Point
Academic Year 2024-25 Semester 1
CC0903 MODULE CC0903 2.0 B 3.50
QA1003 MODULE QA1003 3.0 A 5.00
QA1004 MODULE QA1004 4.0 A- 4.50
Academic Year 2024-25 Semester 2
QA1007 MODULE QA1007 3.0 B+ 4.00
CC0915 MODULE CC0915 2.0 CU
QC1001 MODULE QC1001 2.0 EX`,
  'wrapped titles, data before and after the continuation': `Year 1 Semester 1
QA1003 INTRODUCTION TO COMPUTATIONAL THINKING
& PROGRAMMING 3.0 A 5.00
QA1005 DIGITAL 3.0 B 3.50
LOGIC
CC0901 INQUIRY & COMMUNICATION IN AN
INTERDISCIPLINARY WORLD
2.0 A- 4.50`,
  'no semester header, code not at line start': `1 QA1003 Intro to Programming 3 A 5.00
2 QA1004 Linear Algebra 4 B+ 4.00
- CC0903 Ethics 2 S
N.A. QB1812 Module QB1812 3 C`,
  'missing grade and missing AU': `Semester 1
QA1003 Something without data
QA1004 4.0
QA1005 Module QA1005 3.0 F 0.00
CC0903 Ethics 2.0 U`,
  'header words only and a title that looks numeric': `Code Course AU Grade Point
Grade Point
QA1003 Programming 101 3.0 B 3.50
Point
QA1004 Algebra 2 4.0 A 5.00`,
  'two semesters with the same header and lowercase codes': `Semester 1
qa1003 Programming 3.0 a 5.00
Semester 2
qa1004 Algebra 4.0 B+ 4.00
Semester 1
qa1005 Logic 3.0 C 2.00
LOA
MC`,
  'empty': '',
  'garbage': 'hello world\nnothing to see here\n123 456',
};

function parseOld(text) {
  ctx.__text = text;
  const groups = run('parseTranscriptText(__text)');
  return JSON.parse(JSON.stringify(groups)).map((g) => ({
    label: g.label,
    rows: g.rows.map(({ id, ...rest }) => rest),
  }));
}
const transcriptCases = Object.entries(TRANSCRIPTS).map(([name, text]) => ({ name, text, expected: parseOld(text) }));

// ---- PDF text reconstruction (uses a fake pdf.js that returns positioned runs) ---------------------------
const PDF_PAGES = [
  // page 1: items out of order, y jitter within tolerance, two lines at slightly different y
  [
    { str: '3.0', transform: [1, 0, 0, 1, 400, 700.4] },
    { str: 'QA1003', transform: [1, 0, 0, 1, 50, 700] },
    { str: 'PROGRAMMING', transform: [1, 0, 0, 1, 120, 699.2] },
    { str: 'A', transform: [1, 0, 0, 1, 450, 700.1] },
    { str: 'Code', transform: [1, 0, 0, 1, 50, 760] },
    { str: 'Course', transform: [1, 0, 0, 1, 120, 760] },
    { str: ' ', transform: [1, 0, 0, 1, 10, 500] },
    { str: '', transform: [1, 0, 0, 1, 10, 400] },
    { str: 'QA1004', transform: [1, 0, 0, 1, 50, 650] },
    { str: 'ALGEBRA', transform: [1, 0, 0, 1, 120, 650] },
    { str: '4.0   B+', transform: [1, 0, 0, 1, 400, 650] },
  ],
  [{ str: 'Semester 2', transform: [1, 0, 0, 1, 50, 800] }, { str: 'QA1007', transform: [1, 0, 0, 1, 50, 750] }, { str: 'DSA 3.0 A', transform: [1, 0, 0, 1, 120, 750] }],
  [],
];
async function pdfOld(pages) {
  const fake = {
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: pages.length,
        getPage: async (p) => ({ getTextContent: async () => ({ items: pages[p - 1] }) }),
      }),
    }),
    GlobalWorkerOptions: {},
  };
  const c2 = makeSandbox(fake);
  c2.__file = { name: 'x.pdf', arrayBuffer: async () => new ArrayBuffer(0) };
  return vm.runInContext('extractPdfText(__file)', c2);
}
const pdfCases = [{ name: 'three pages', pages: PDF_PAGES, expected: await pdfOld(PDF_PAGES) }];

// ---- Write ----------------------------------------------------------------------------------------------
fs.mkdirSync(outDir, { recursive: true });
const write = (file, obj) => fs.writeFileSync(path.join(outDir, file), JSON.stringify(obj, null, 1) + '\n', 'utf8');
write('gpa-golden.json', { source: 'gpa mapper/index.html', cases: gpaCases });
write('estimator-golden.json', { source: 'gpa mapper/index.html', cases: estimatorCases });
write('transcript-golden.json', { source: 'gpa mapper/index.html', cases: transcriptCases });
write('pdf-text-golden.json', { source: 'gpa mapper/index.html', cases: pdfCases });
console.log(`gpa cases: ${gpaCases.length}, estimator cases: ${estimatorCases.length}, transcript cases: ${transcriptCases.length}, pdf cases: ${pdfCases.length}`);
