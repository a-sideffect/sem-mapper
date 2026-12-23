# Sem Mapper — Architecture

Local academic-planning app for one NTU Computer Engineering student (AY2025 cohort).
Correctness of academic rules beats speed and polish. This file is the contract for all phases; changing a locked decision means asking first.

Status (checked 30 Nov 2026): **v1 complete. Phases 0–8 are approved and committed**, plus the post-Phase-8 transcript import fixes and planner controls (section 21). 18 commits; **718 tests in 26 files pass**; type check clean. **Next: v2**, where the user uploads or builds their own programme (import pipeline, cohorts and versions, requirement templates, grouped Settings, CSL AU in Part 2). See section 22 for what v2 changes. Phase history: **Phase 8 complete.** Scenarios, comparison, suggestions and the print summary are added (section 20). Before that: **Phase 7 complete.** The Graduation Check, honours bands, projected CGPA and "what it takes" are added (section 19). Before that: **Phase 6 complete.** Internship, CSL, FYP and exchange rules and exchange mapping are added (section 18). Before that: **Phase 5 complete.** The degree audit (section 17). Before that: **Phase 4 complete.** The prerequisite engine (section 16). Before that: **Phase 3 complete.** The semester planner, rules framework and Settings screen are added (section 15). Before that: **Phase 2 complete.** Types, CE AY2025 data, JSON repository, HTTP API, gpa mapper migration, GPA/FGO/optimizer/estimator, transcript import (text and PDF), progression chart, theme and JSON export/import exist. Rules, prerequisite engine, audit and scenarios are later phases. Where this file and `src/domain/model/*.ts` differ, the code is the source of truth.

---

## 1. Shape of the system

```
 Browser (React UI)                          Node server (localhost only)
┌──────────────────────────────┐            ┌─────────────────────────────┐
│ ui/            React views   │            │ server/  tiny HTTP router    │
│   │ calls                    │            │   │ delegates                │
│ app/services   (isomorphic)  │  HTTP/JSON │ infra/json-file              │
│   │ uses ports               │ ─────────► │   JsonFileRepository         │
│ infra/http HttpRepository ───┼────────────┤   atomic write + backups     │
│ domain/  pure maths + rules  │            │ data/*.json on disk          │
└──────────────────────────────┘            └─────────────────────────────┘
```

Key choice: **the server is a thin, file-backed document store.** All academic logic (`domain/`) and orchestration (`app/`) is isomorphic TypeScript. It runs in the browser for instant feedback on every edit, and runs unchanged in Vitest against an in-memory repository. The server never evaluates rules. It only validates paths and reads/writes documents. If a rule ever needs server-side execution (PDF export, scheduled reminders), the same services can be composed in Node with `JsonFileRepository` directly.

Dependency rule (enforced by a test that scans imports):

```
domain  ←  app  ←  ui
   ↑        ↑
   └─ infra (implements app ports; server-only and client-only parts are separate folders)
```

- `domain/` imports nothing outside `domain/` and the TypeScript standard library. No React, Node, DOM, `fs`, `fetch`, `localStorage`, `Date.now()` or `Math.random()` (time and ids are passed in).
- `app/` imports `domain/` only. It defines ports (interfaces) and services. It has no `fs` and no DOM.
- `infra/` implements ports. `infra/json-file` may use `fs`. `infra/http` may use `fetch`.
- `ui/` imports `app/` services and `domain/` *types and formatting helpers*. It never imports rule files, `RuleRegistry` internals or any `infra/json-file` code. Storage is reached only through a service.
- `server/` imports `infra/json-file` and nothing from `ui/`.

---

## 2. Folder layout

```
sem-mapper/
├─ README.md  LICENSE
├─ package.json  tsconfig.json  vite.config.ts  index.html
├─ profiles/
│   └─ ntu-ccds.json              layout profile (DATA): how a school's curriculum files are laid out (§26)
├─ data/                          USER DATA, git-ignored (see §6)
│   ├─ plan.json
│   ├─ settings.json
│   ├─ scenarios/<id>.json
│   └─ backups/<collection>/<id>/r000012.json   (previous version, named by its revision)
├─ docs/
│   └─ ARCHITECTURE.md            this file
├─ scripts/
│   ├─ seed-audit-demo.ts         stores the synthetic programme and a demo plan, for looking at the Audit page
│   └─ gen-golden.mjs             runs the OLD gpa mapper code (read-only) to produce golden fixtures
├─ src/
│   ├─ domain/                    PURE
│   │   ├─ model/                 types: Grade, Module, Term, Plan, Programme, Settings
│   │   ├─ gpa/                   grade scale, CGPA/GPA, retakes, FGO, optimizer, estimator   (Phase 2)
│   │   ├─ prereq/                expression tree, parser, evaluator                           (Phase 4)
│   │   ├─ audit/                 bucket assignment, MPE spill, specialisation optimiser       (Phase 5)
│   │   └─ rules/                 Rule.ts, RuleRegistry.ts, registrations.ts, one file per rule
│   ├─ app/                       isomorphic application layer
│   │   ├─ ports/                 Repository.ts, Clock.ts, CatalogueSource.ts (+ Composite/Manual/Static sources)
│   │   ├─ services/              PlanService, GpaService, AuditService, ScenarioService, SettingsService …
│   │   └─ import/                transcript text parser, gpa-mapper JSON migration (pure)
│   ├─ infra/
│   │   ├─ json-file/             JsonFileRepository (server only)
│   │   ├─ browser/               KeyValueRepository + IndexedDbStore (hosted copy: data in the visitor's browser)
│   │   ├─ http/                  HttpRepository (browser only)
│   │   ├─ memory/                MemoryRepository (tests)
│   │   └─ builtin/               profiles.ts: loads the layout profile (v1's ce2025.ts went in Phase 5c, §29)
│   ├─ server/                    index.ts (node:http, Vite middleware in dev, static dist in prod), api.ts (/api/docs routes + guards)
│   └─ ui/                        main.tsx, App.tsx, features/, components/, theme/
└─ tests/                         *.test.ts (Vitest); helpers/, fixtures/, golden fixtures in tests/golden/ (Phase 2)
```

Programme and catalogue JSON live at the repo root, outside `src/`, to make clear they are data a new cohort replaces, not code.

---

## 3. Core interfaces

Signatures are the intended shape; exact fields are finalised in Phase 1 with the extracted data in front of us.

### 3.1 Rule and RuleRegistry (`domain/rules`)

```ts
type Severity = 'pass' | 'warn' | 'fail';

interface RuleResult {
  ruleId: string;
  severity: Severity;
  message: string;               // human reason
  fixHint?: string;              // what to change
  moduleIds: string[];           // PlanModule ids this result is about
  termIds?: string[];
}

interface Rule {
  readonly id: string;           // stable, kebab-case, e.g. 'mpe-level-minimum'
  readonly description: string;
  readonly group: string;        // for display: 'AU', 'MPE', 'Specialisation', 'Prereq', …
  evaluate(ctx: RuleContext): RuleResult[];   // pure; no I/O
}

interface RuleContext {
  plan: Plan;
  programme: Programme;
  catalogue: Catalogue;          // resolved view: code → ModuleDef (built-in + manual)
  settings: EffectiveSettings;   // programme defaults overlaid with user settings
  derived<T>(analyser: Analyser<T>): T;   // memoised shared computations
}

interface Analyser<T> { readonly key: string; compute(ctx: RuleContext): T }
// e.g. termOrder, standingAtTerm, bucketAssignment, specialisationAssignment

class RuleRegistry {
  register(rule: Rule): void;    // throws on duplicate id
  all(): readonly Rule[];
  run(ctx: RuleContext): RuleResult[];
}
```

Adding a rule = one new file `rules/<name>.rule.ts` plus one line in `rules/registrations.ts`. Nothing else is edited. Analysers hold work several rules need (for example the optimal specialisation assignment), so rules stay small and don't recompute it.

Rules read every number from `ctx.settings` or `ctx.programme`. No literal thresholds in rule code.

### 3.2 Repository (`app/ports`)

```ts
interface DocKey { collection: 'plan' | 'settings' | 'scenarios'; id: string }   // plan/settings use id 'main'

interface Envelope<T> {
  schemaVersion: number;
  revision: number;              // incremented on every write; guards against two tabs overwriting each other
  updatedAt: string;             // ISO, stamped by the repository from its Clock
  data: T;
}

interface Repository {
  read<T>(key: DocKey): Promise<Envelope<T> | null>;
  write<T>(key: DocKey, data: T, opts: { expectedRevision: number | null; schemaVersion: number }): Promise<Envelope<T>>;
  list(collection: DocKey['collection']): Promise<string[]>;
  remove(key: DocKey): Promise<void>;
  listBackups(key: DocKey): Promise<string[]>;
  readBackup<T>(key: DocKey, backupId: string): Promise<Envelope<T> | null>;
}
```

Implementations: `JsonFileRepository` (server), `HttpRepository` (browser, speaks to the server's `/api/docs/...`), `KeyValueRepository` (browser, hosted copy: the same semantics over IndexedDB, with a Web Lock so two tabs cannot both write from one revision), `MemoryRepository` (tests). `ui/bootstrap.ts` picks the server on `localhost` and browser storage on any other address (`ui/storageMode.ts`; `VITE_STORAGE` overrides). With `?demo` in the address it uses a separate IndexedDB database (`sem-mapper-demo`) in either mode, and fills it on first load from `ui/demo/seedDemo.ts` (the synthetic programme, loaded only for the demo). The guide is `ui/demo/Tour.tsx`: steps name a tab and a `data-tour` attribute to highlight. A stale `expectedRevision` is rejected with `RevisionConflictError` rather than silently overwriting. Backup ids are `r<revision>` (e.g. `r000012`), newest first. Over HTTP a missing document is a `200` with JSON `null`, not a 404, so a first run leaves no error in the browser console. A file that is not valid JSON or not a valid envelope raises `corrupt-document` on read AND write and is never overwritten.

### 3.3 CatalogueSource (`app/ports`)

```ts
interface CatalogueSource {
  readonly id: string;           // 'built-in', 'manual', later 'xlsx'
  load(): Promise<ModuleDef[]>;
}
```

`CompositeCatalogueSource` merges sources in priority order: the FIRST source wins on a duplicate code, so list manual entries before built-in. Today: a `StaticCatalogueSource` over the active programme's modules (a stored programme version, §23) and `ManualCatalogueSource` (reads `plan.manualModules` on every load). Later: `XlsxCatalogueSource`. See §7.

### 3.4 Programme schema (`programmes/<id>/programme.json`, type in `domain/model`)

A programme is data. A new cohort or programme is a new file.

The authoritative definition is `src/domain/model/programme.ts`. In outline:

```ts
interface Programme {
  schemaVersion; id; name; cohort; catalogueId; totalAU;      // 'ce-ay2025', 136
  source: { files: string[]; lastUpdated: string };
  buckets: BucketDef[];          // tree: core 65, mpe 18, icc 33 {icc.common 14, icc.professional 16, icc.csl 3}, bde 20
  typeMap: Record<string, { type: ModuleType; bucketId: string }>;   // sheet label ('C-Core', 'P-Series', …) -> type + bucket
  template: TermTemplate[];      // Y1S1..Y4S2; items: module (code, au, part?) | mpe-slot | bde-slot | csl (part, au)
  mpe: { slots: { id: 'MPE-1'…; allowedLevels: number[] }[] };
  specialisations: { id; name; moduleCodes: string[] }[];     // 'Other MPEs' is not a specialisation
  special: { internship; fyp; csl };                          // SC3920, SC4079 parts, CSL 3+0 AU
  notes: { curriculum: string[]; mpeList: string[] };         // sheet notes, for display
  defaults: Settings;            // every threshold; FGO allowances (12 + 12 AU) live here, not in code
}
```

### 3.5 Plan schema (`data/plan.json`, `data/scenarios/<id>.json`)

A scenario is simply a named `Plan`. There is no second model.

```ts
interface Plan {
  id: string;  name: string;
  programmeId: string;
  terms: Term[];                       // ordered. Regular terms Y1S1…Y4S2 + optional Special Terms
  manualModules: ModuleDef[];          // user-entered catalogue entries
  bucketOverrides: Record<string /*planModuleId*/, string /*bucketId*/>;
  specialisationOverrides: Record<string, string>;   // manual pin of a module to a specialisation
  exchangeMappings: ExchangeMapping[];               // host module → NTU equivalent or bucket, with status
  gpa: { targetCGPA: number | null; remainingAU: number | null };   // estimator inputs ported from gpa mapper
  basedOn?: string;                    // scenario lineage
}

interface Term {
  id: string;
  kind: 'regular' | 'special';
  slot?: 'Y1S1' | …;                   // regular terms
  afterTermId?: string;                // special terms: inserted after this term
  label: string;
  mode: 'normal' | 'internship' | 'exchange';
  overloadApproved: boolean;  overloadCap: number | null;
  modules: PlanModule[];
}

interface PlanModule {
  id: string;
  code: string;                        // may be '' for an unfilled slot
  title: string;  au: number;
  type: 'Core' | 'MPE' | 'ICC' | 'BDE' | 'General';   // gpa mapper's category; drives FGO bucketing
  gradingType: 'letter' | 'pass-fail';
  status: 'completed' | 'planned';
  grade?: Grade;                       // actual (completed)
  expectedGrade?: Grade;               // planned
  part?: number;                       // multi-part modules (FYP, CSL)
}
```

Grades keep the gpa mapper vocabulary exactly: `A+ A A- B+ B B- C+ C D+ D F`, plus `S U Pass Fail LOA MC Exempted`.

### 3.6 Settings (`data/settings.json`)

Sparse overrides. `EffectiveSettings = deepMerge(programme.defaults, settings.overrides)`. Covers: AU caps (default 24, per-term overload caps), honours bands, FGO allowances, exchange eligibility (blank by default, never invented), specialisation rules (min courses, min AU, max awarded, max generic MPEs, max P/F MPEs), MPE counts, theme, backup count.

---

## 4. Application services (`app/services`)

The UI talks only to these. Each service takes ports in its constructor.

| Service | Responsibility |
|---|---|
| `PlanService` | load/save plan, add/edit/move/remove modules and terms, revision-checked writes |
| `GpaService` | CGPA/GPA series, FGO usage, FGO optimiser, target estimator (calls `domain/gpa`) |
| `ImportService` | transcript text → review rows → plan; gpa-mapper JSON migration; JSON import/export |
| `AuditService` | bucket assignment, specialisation assignment, progress (Phase 5) |
| `GraduationCheckService` | builds `RuleContext`, runs `RuleRegistry`, returns grouped results (Phase 7) |
| `ScenarioService` | save, duplicate, compare (Phase 8) |
| `SettingsService` | read/write overrides, produce `EffectiveSettings` |

Services are plain classes composed in one `composeServices(repo, catalogueSource)` function, called from `ui/main.tsx` (with `HttpRepository`, or `KeyValueRepository` in the hosted copy) and from tests (with `MemoryRepository`).

---

## 5. Data flow

Edit a module grade:

1. UI event → `PlanService.updateModule(termId, moduleId, patch)`.
2. Service reads current plan, applies the patch immutably, calls `repo.write(plan, { expectedRevision })`.
3. `HttpRepository` → `PUT /api/docs/plan/main` → `JsonFileRepository`: copy current file to `data/backups/…`, write `plan.json.tmp`, `fsync`, rename over `plan.json`.
4. Service returns the new plan. UI state updates.
5. Derived views (CGPA, term AU, audit, rule results) are recomputed in the browser from the new plan by calling `GpaService`/`AuditService`/`GraduationCheckService`. They are pure functions of plan + programme + catalogue + settings, so nothing derived is ever stored.

Graduation Check: `GraduationCheckService` → builds `RuleContext` → `registry.run(ctx)` → `RuleResult[]` sorted by severity → UI.

---

## 6. Storage

- Files in `data/`, git-ignored (grades are personal). `data/.gitkeep` keeps the folder.
- **Atomic write**: write `<file>.tmp` in the same directory, flush, `rename` over the target. On the same volume this is atomic, so a crash leaves either the old or the new file, never half of one.
- **Rolling backup**: before each overwrite, copy the existing file to `data/backups/<collection>/<id>/<ISO-timestamp>.json`; keep the newest N (N is a setting, proposed default 10) and prune older ones.
- **Envelope** with `schemaVersion` and `revision` (see §3.2). Changing the envelope or any stored shape later requires a migration function keyed by `schemaVersion` and my asking you first.
- **Server safety**: binds to `127.0.0.1` only; collection names are an allow-list and ids match `^[a-z0-9-]+$`, so a request can't escape `data/`; request bodies are size-limited; writes require `Content-Type: application/json` and an `Origin` header matching the app's own origin, so another web page can't write to your data through the browser.

---

## 7. Where future features plug in (designed, NOT built)

| Future feature | Extension point | What changes, and what does not |
|---|---|---|
| BDE catalogue and class-schedule import | A new layout profile (data, like `profiles/ntu-ccds.json`, section 26) read by the existing import pipeline; its modules join the catalogue as a second source (`CatalogueSource`), and `ModuleDef` can carry optional `sections?: ClassSection[]`. No xlsx parser dependency is needed: the readers exist (section 25). | No change to rules or the planner. |
| Other faculties and universities | A new layout profile (header labels, type names and their buckets, block titles, the rules a document does not state) loaded in `infra/builtin/profiles.ts`; the pipeline stages, the assembly, versions and the requirement templates are unchanged. A file the profile cannot read is reported in review, never guessed. | One data file and one line that loads it. |
| Minors and second majors | `Programme` is already data and `Plan.programmeId` is the single link. A later schema bump adds `plan.enrolments: {programmeId, role}[]`, and `AuditService` runs per programme. | Existing programme files stay valid. Needs a `schemaVersion` migration. Shared-AU rules arrive as new `Rule`s. |
| Timetable clash checks | New `Rule` (`timetable-clash.rule.ts`) reading `ModuleDef.sections` from the catalogue. | One new file and one registration line. |
| Workload ratings | New optional collection `annotations` behind the same `Repository`, plus a `WorkloadAnalyser` and a `term-workload` Rule that warns above a settings threshold. | Uses the `Analyser` mechanism. No core change. |
| Deadline reminders (exchange and internship application windows) | New port `ReminderProvider { remindersFor(plan, today): Reminder[] }`. Needs optional `Term.startDate?` and window dates in settings. `Clock` is already a port so tests can fix "today". | Pure derivation from the plan. UI adds one panel. |

---

## 8. Testing

- **Vitest** for everything in `domain/`, `app/` and `infra/`. Tests are colocated by area under `tests/`.
- Every rule and calculation gets unit tests in the phase that adds it, including edge cases from the programme rules.
- **Purity test**: scans `src/domain/**` and `src/app/**` imports and fails on forbidden modules (`react`, `node:*`, `fs`, DOM globals, `infra/*`, `ui/*`).
- **Golden tests (Phase 2)**: `scripts/gen-golden.mjs` loads the OLD `gpa mapper/index.html` read-only, evaluates its script in a Node `vm` sandbox with stub `localStorage`/DOM, feeds it fixed sample data, and records CGPA, GPA series, FGO usage, optimiser output, estimator output and transcript-parser output into `tests/golden/*.json`. The new code is tested against those files. The old code is the oracle, so no expected value is hand-derived. The script never writes to the old folder.
- Browser verification each phase at 375px and 1280px with console errors checked.
- Persistence check each phase: write data, restart the server, confirm it is still there.

---

## 9. Runtime and scripts

- `npm run dev`: one Node process. The server runs Vite in middleware mode, so UI and API share one port.
- `npm run build`: type check, then Vite production build to `dist/`.
- `npm start`: serves `dist/` and the API from the same Node server (builds first if `dist/` is missing).
- `npm test`: Vitest. `npm run typecheck`: `tsc --noEmit`.
- Default port 5180, overridable with `PORT`.

---

## 10. Interpretations I'm making (please confirm or correct)

1. **Thin server, logic in the browser** (§1). The prompt says the UI calls application services; I'm placing those services client-side.
2. `programmes/` (one folder per cohort: programme, catalogue and the extracted-module table) lives at the repo root rather than under `src/`, because it is content a new cohort replaces, not compiled code.
3. `data/` is git-ignored because it holds personal grades.
4. Backup depth N = 10 per document.
5. A scenario is a full copy of a `Plan` in `data/scenarios/`, not a diff.

---

## 11. Decisions confirmed by the user (Phase 0 review)

1. **SC3102** is Core for CE. Its appearance in the "Other MPEs" list ("Only for CSC") is ignored for this programme.
2. **Retakes** use real NTU retake handling, NOT the old gpa mapper's behaviour (which only tagged a retake and counted both attempts). This overrides "identical results" for retakes only. The exact NTU rule is still to be specified by the user before Phase 2 (see open question there). Golden tests will cover retake-free data against the old code, and retake cases against the specified rule.
3. **HW0001 and HW0002** (conditional remedial rows) are ignored and not modelled.
4. **Port 5180** and **10 backups per document** are accepted.

---

## 12. Decisions made in Phase 1

1. **Prerequisites are stored as raw text** (`prereq: { raw }`). The expression tree and parser are Phase 4.
2. **Offering flags** are `yes | no | tbc | unknown`. "Not offered" is `no` for both semesters. Core and ICC modules have `unknown` (the curriculum sheet gives no offering), so they are never flagged. SC3102 is the one Core module with offering data, borrowed from the MPE sheet. No module in the sheets is currently `tbc`.
3. **SC4079 (FYP)** is one catalogue entry with `au: 8, parts: 2`; the template lists the two 4-AU parts.
4. **Settings overrides** are a sparse deep-partial of `Settings`; the merge function arrives with `SettingsService` in a later phase.
5. **gpa mapper migration** keeps old ids, maps `isPlanned` to `status`, keeps the grade vocabulary unchanged, and decides each semester's slot (see `app/import/slotSuggestion.ts`) from, in order: the student's own pick; a slot written in the name ("Year 2 Semester 1", "Y2S1"); an academic-year label plus semester number ("AY24/25 Sem 2", years counted from the earliest AY in the file); a bare semester number ("Sem 1", "S2", "1st sem") continuing the sequence of neighbouring semesters, working backwards from the first placed one when needed; next free slot by position. "Special Term" names become special terms. Every suggestion carries a reason and a certain/guessed flag, and the import screen lets the student change each one (duplicates block saving). Regular terms are saved in schedule order; special terms stay right after the term they follow. Modules with an unrecognised grade are skipped and listed.
5a. **Unknown module types** are kept as `General` with `typeAssumed: true` (an optional field on `PlanModule`). The UI shows a "⚠ type assumed" tag wherever such a module is listed until the student picks a real type (Phase 3 planner).
6. **Server guards**: Host allow-list (DNS rebinding), Origin must equal the app origin on writes, JSON content type required, 5 MB body limit, allow-listed collections and id pattern.

---

## 13. Decisions confirmed after the Phase 1 review

1. Import slots are chosen per semester by the student, with suggestions from names and from the neighbouring semesters (see 12.5).
2. Unknown types stay `General` with a visible warning tag (12.5a).
3. A restore-from-backup button is wanted but later than v1 work in progress; the repository already keeps and can read the backups.
4. Honours bands (Phase 7) and exchange eligibility settings (Phase 6) are part of the first version, not deferred beyond it.
5. Retakes: stated by the user at the start of Phase 2 (see section 14).

---

## 14. Decisions made in Phase 2

**Retake rule (stated by the user).** A module is a retake when the same code (trimmed, case-insensitive) was taken in an earlier term. Only completed, graded modules count as attempts; planned modules never do. When a later attempt replaces an earlier one:
- earlier **F**: dropped from CGPA, and its AU is charged to the FGO allowance of its module type. The retake counts normally.
- earlier **MC**: not counted at all, no FGO charge. The retake counts normally.
- any other earlier grade (a passed module taken again, S, U, Pass...): counted exactly as before. The user has not specified this case, so nothing special happens and the UI says so. An earlier **U** is already an FGO use, so it is not charged twice.
- A CGPA is always as it stood at that time: a later retake does not rewrite an earlier term's cumulative CGPA.
This replaces the gpa mapper behaviour (tag only, both attempts counted) as the user asked. Code: `domain/gpa/retakes.ts`.

**Port fidelity.** `domain/gpa` reproduces the gpa mapper's arithmetic in the same order, so results are bit-identical. Golden tests (`tests/golden/`, generated by `scripts/gen-golden.mjs` from the old app, read-only) cover 90 datasets for CGPA, GPA, FGO usage, the optimizer's exact picks, retake tags and chart rounding; 80 estimator cases; 8 transcript texts; and PDF row reconstruction. Two deliberate differences: the retake rule above, and `completedAU` no longer counts an F's AU (the old app never displayed it).

**FGO allowances are data.** The two 12 AU allowances come from `Settings.fgo.allowances`; the optimizer handles any number of allowances and gives the same answer as the old two-bucket code for two.

**Transcript import.** The parser is a faithful port (pure, `app/import/transcriptParser.ts`). Each parsed block is sent to an existing term with the same label, or to a new term in a slot suggested by the same logic as the gpa mapper import (`slotSuggestion.ts`), and the student can change every choice. Rows with a missing code, AU or grade are skipped and listed. PDF reading uses pdf.js 3.11.174 (the same version as the old app) behind the `PdfTextExtractor` port; it loads only when a PDF is chosen and runs entirely in the browser.

**Export / import.** The export file is `{ app: 'sem-mapper', bundleVersion: 1, exportedAt, plan, settings }`; import validates the plan structurally before anything is written. gpa mapper exports are detected and routed to the migration with its slot picker.

**Chart.** Hand-drawn SVG, no chart library (user's choice). **Theme:** stored as `settings.theme`; `null` follows the system preference.

**Default type of imported modules (post-Phase-2 decision).** Order: the student's `Settings.typeOverrides` (code to type; ships with `SC1003: Core`, because the sheet files SC1003 under Professional Series but this student counts it as Core), then the catalogue's type, then the prefixes CC, ML and HW (ICC), then Core. The sheet data and its 65/16 AU bucket totals are not changed by an override. The transcript parser itself keeps the old app's simpler rule so the golden tests still hold; `app/import/rowTypes.ts` refines it.

---

## 15. Decisions made in Phase 3 (semester planner)

**Rules framework now exists.** `domain/rules/` has `Rule`, `RuleContext` (plan, programme, resolved catalogue, effective settings, memoised `derived` analysers), `RuleRegistry` (duplicate ids refused; results ordered fail, warn, pass) and `registrations.ts`. Two rules are registered: `term-au-load` and `offering-mismatch`. The UI never touches them: `PlannerService.report()` builds the context and returns `{ results, loads }`.

**AU load.** `domain/plan/load.ts`. A term's AU is the sum of all its modules, completed and planned, whatever the grade. The cap is `Settings.auCapPerTerm` (24) for regular terms and the new `Settings.auCapPerSpecialTerm` for special terms, which ships blank (`null`) because no figure was given; a blank cap means no warning. Overload: when a term is approved, its own `overloadCap` replaces the normal cap. Above the normal cap but within the approved cap is fine; above the approved cap warns; approved with no cap entered warns only if the total is above the normal cap ("enter the cap"). Everything is a warning; nothing blocks.

**Offering mismatch.** A planned module in a regular term is checked against its catalogue offering for that semester: not offered is a `fail`, TBC is a `warn`, unknown is ignored. Completed modules and special terms are not checked. Offerings are indicative, so the result never blocks.

**Editing.** `domain/plan/planEdit.ts` (pure: add/remove regular and special terms, rename, overload, add/update/remove/move modules, expected grade, manual catalogue entries), `moduleInput.ts` (form validation: code and AU above 0 as in the gpa mapper; a completed module needs a grade; Pass/Fail only for pass/fail modules; 0 AU only for a later part such as CSL part 2) and `template.ts` (the recommended schedule). Codes are stored upper-case. Moving a module is never refused on academic grounds. Removing a term re-anchors special terms that followed it; removing a module or term cleans its overrides.

**Manual entry.** A typed-in module is added to the term and also saved in `plan.manualModules` with its offering and prerequisite text (as written; parsed in Phase 4). The composed catalogue is `Composite[Manual, built-in]`, so typed-in entries appear in search, in the Catalogue tab and in the offering rule. A code that already exists in the built-in catalogue is refused; pick it from the catalogue instead.

**Recommended schedule.** "Fill empty semesters" adds the template as planned modules to semesters that have no modules, skips any module (same code and part) the plan already has, and turns elective places and CSL into empty placeholder slots (blank code) the student fills by editing. `Settings.typeOverrides` is applied (SC1003 is Core).

**What-if.** `domain/gpa/planned.ts`: a term's planned GPA from expected grades (same arithmetic as the gpa mapper sandbox) compared with the pace from the target-CGPA estimator (on track when planned is at least required). Shown per term in the planner.

**Saving.** Every edit saves immediately through `PlannerService` with the revision the screen was loaded at, so a stale tab gets a conflict instead of overwriting. The UI runs edits one at a time.

**Drag and drop** uses native HTML5 drag events (mouse). Touch and keyboard users move a module with the Semester selector in the edit dialog.

**Settings screen** exists now (semester load, FGO limits, editable type overrides); other sections arrive with the features that use them.

**Follow-ups confirmed by the student after review (Phase 3).** CSL is pass/fail (the schedule's CSL slots are created pass/fail). Special terms have no AU limit and the setting stays blank. `Settings.typeOverrides` is a table edited as a whole: a patch replaces it (`WHOLESALE_KEYS` in `domain/settings/resolve.ts`) so entries can be added and removed, including the shipped SC1003 default; the stored shape is unchanged. Each module row has a "Move..." selector next to the drag handle.

---

## 16. Decisions made in Phase 4 (prerequisite engine)

**Parse, never store.** `domain/prereq/parse.ts` turns the sheet's text into a typed tree (`tree.ts`): `module` (with `coreq`), `and`, `or`, `standing`, `semesters`, `pending`. `ModuleDef.prereq.raw` stays the only stored form, so no data format changed. Grammar: `or` binds looser than `and`; AND is "&", "," or the word "and"; brackets nest. Text that cannot be read becomes `unparseable` with a reason and is shown as written with a "check by hand" warning; the parser never throws. All 44 distinct strings in the CE sheet parse (a test guards this).

**Evaluation** (`evaluate.ts`, pure). For a module in a term, each node is `met`, `unknown` or `unmet`:
- A prerequisite module must be in a strictly earlier term (completed and passed, or planned). A co-requisite may be in the same term or earlier. F, U, Fail, MC and LOA do not count as having taken it; Exempted does.
- A code the programme does not know and the plan does not hold (e.g. MH2500) is `unknown`: it cannot be checked. Putting it in the plan as completed makes it count.
- "Year N Standing": the term's year of study (from its slot) is at least N. A special term counts as the year of the regular term before it. No AU thresholds are invented.
- "completed N semesters": regular semesters before this term (by slot position, so a missing term object does not change the count).
- "TBC (Pending Approval)" and unreadable text are `unknown`.
- AND: unmet beats unknown beats met. OR: met beats unknown beats unmet.

**Rule and badges.** `prereq-readiness` (group Prerequisites) warns for planned modules that are unmet or unchecked; prerequisites only ever warn. Its analyser `prereqReadiness` is shared with `PlannerService.report().readiness`, which drives the planner's per-module badge, so the two cannot disagree. Modules the catalogue does not know, and blank placeholder slots, are skipped.

**Explain and unlocks.** `PrereqService.explain(plan, code, moduleId?)` returns the tree with per-node status for a placement (or the bare structure when the module is not in the plan), module titles, and "what this unlocks": every catalogue module whose prerequisite mentions the code, flagged co-requisite and "one of several options", plus where the plan already has it and whether it is ready there. The dialog opens from a module's badge in the planner and from "Details" in the Catalogue.

**Confirmed by the student after Phase 4 review.**
- *Year standing* follows the previous semester: a special term after Y2S2 is still Year 2. No AU thresholds. (This is what the code does.)
- *Prerequisites stay warnings*, never failures, and never block. Warnings are advice shown while reviewing the plan or checking graduation requirements.
- *Placeholders:* modules the catalogue does not know, and empty placeholder slots, get no prerequisite badge. The user knows to fill them.
- *GPA tools* (optimizer, summary, estimator, what-if) work on whatever completed modules are present and never error on an empty plan, a plan with only planned modules, or placeholders (covered by `tests/optimizer-robustness.test.ts`).

**Rules for the degree audit and graduation check (Phases 5 to 7), from the student.**
- The programme bucket AUs are **minimums, not targets**. Going above a minimum never warns (for example 22 AU of BDE against 20 is fine, and a 138 AU total against 136 is fine). Only a shortfall below a minimum is a requirement failure.
- **ICC (Common Core, Professional Series, CSL) must be cleared no matter what**; a shortfall there is a hard failure, never a suggestion.
- Everything else beyond the minimums is a suggestion, shown only when looking at the audit or running the graduation check.
- **Exchange in Y4S2:** warn that it will delay graduation. Completion cannot be confirmed in time, because the confirmation comes after the year-end convocation in July. (Phase 6.)

**Correction (start of Phase 5): SC1003 is Professional Series.** The student had been following the older classification (SC1003 as Core); the sheet, updated Oct 2026, files it under Professional Series, and the sheet is authoritative. `Settings.typeOverrides` now ships empty (the earlier `SC1003: Core` default is removed; the table stays editable). The student's per-year requirement table (Y1 35, Y2 41, Y3 28, Y4 32 = 136; Core 65, MPE 18, Common Core 14, Professional Series 16, CSL 3, BDE 20) is checked against the recommended schedule in `tests/requirements-table.test.ts`.

---

## 17. Decisions made in Phase 5 (degree audit)

**Minimums, not targets.** Every bucket AU is a minimum. `domain/audit` reports a shortfall (a hard item) or nothing; being above a minimum (22 AU of BDE, 138 AU in total) is never reported. Each bucket and each ICC part is checked on its own, so surplus in one never covers a gap in another; an ICC shortfall (Common Core, Professional Series, CSL) is a hard failure like any other. The audit speaks for the whole plan: "planned" is completed plus planned AU, "earned" is completed and passed only.

**What counts** (`audit/courses.ts`). Completed modules count only if they earned AU (A+ to D, S, Pass; not F, U, Fail, MC, LOA, Exempted). Planned modules count. A code counts once (earned beats planned, earlier beats later) but the parts of a multi-part module (FYP) are separate. Blank-code placeholder slots count by their own type and AU.

**Bucket assignment** (`audit/assign.ts`). Order: the student's per-module bucket choice (`Plan.bucketOverrides`, leaf buckets only) wins; else by the module's category (Core, BDE, MPE, ICC with its part from the catalogue; an ICC module with a part number and no catalogue entry is CSL; ICC with no known part counts toward the ICC total only and is flagged; General counts nowhere).

**MPE rule.** Six slots from the programme data: MPE-1 and MPE-2 take level 3 or 4, MPE-3 to MPE-6 level 4 (so at least four are SC4xxx). Earned courses take slots before planned ones; level 3 courses take only the slots that accept them, so they never block a level 4 slot. A course whose level fits no slot is "unplaced". Empty MPE placeholders hold the leftover slots but do not count as the requirement being met. **Spill:** extra MPEs count as BDE only once all six slots are filled by real courses; before that they are unplaced, not BDE. The student can send any module to any bucket by hand.

**Specialisations** (`audit/specialisation.ts`). Exact search: every set of up to `maxAwarded` specialisations is tested with a dynamic programme over (courses, AU) per specialisation, so shared courses are never double counted and no greedy mistakes occur. The chosen set is the largest feasible one, then the one using most courses, then list order; all feasible sets of that size are shown as alternatives. Thresholds (5 courses, 15 AU, 2 awarded) are read from settings. A course counts when it is read as MPE or BDE (including a spilled MPE) and is on a list; FGO grades (S) count; placeholders and unplaced MPEs do not. A student pin (`Plan.specialisationOverrides`) restricts a course to one specialisation; a pin to a list the course is not on is ignored and reported. "Now" uses earned courses only; "when the plan is done" uses earned plus planned. The exchange rules (at most 2 pass/fail MPEs, at most 2 generic MPEs and 1 per specialisation) arrive with exchange mappings in Phase 6; the course list is the extension point.

**Rule scopes.** `Rule.scope` is `'planning'` (default: load, offering, prerequisites) or `'audit'`. The planner shows only planning results, so a half-built plan is not buried in shortfalls; the audit page, and later the graduation check, run the audit rules: `bucket-minimums` (fail), `mpe-slots` (fail), `audit-suggestions` (warn) and `specialisation-pins` (warn). `RuleRegistry.run(ctx, scope?)` filters.

**Where the numbers come from.** The CE requirement table the student supplied (per year and bucket, SC1003 in Professional Series) is checked against the recommended schedule, and the schedule against the audit: it meets every minimum exactly with six empty MPE places left as suggestions.

**Follow-ups confirmed by the student after the Phase 5 review.**
- *The student makes the final call on specialisations.* The audit only suggests the best set. The student ticks the specialisations to aim for (`Plan.targetSpecialisations`, an optional list added to the plan; plans without it are unchanged and valid). With a choice, only the chosen set is counted and judged (at most the allowed number can be awarded; the best feasible subset of an over-long choice is counted and flagged). Without a choice the suggestion is shown, labelled as a suggestion. A chosen specialisation the plan cannot award is flagged (rule `specialisation-targets`, a warning), never silently dropped or swapped for the suggestion.
- *General modules are unrestricted electives, counted as BDE* (they also share the BDE FGO allowance, as before).
- *Verdicts.* The audit judges the whole plan against the minimums (planned AU counts), and also shows what is earned. The GPA tools (CGPA, FGO, optimizer, estimator) use only modules whose grades are decided (completed); planned modules and expected grades never enter them. Expected grades feed only the planner's labelled what-if figures.


---

## 18. Decisions made in Phase 6 (internship, CSL, FYP and exchange)

**Semester type.** `Term.mode` (normal, internship, exchange) is now editable from each semester card. An internship semester is one marked so or holding SC3920; an exchange semester is one marked so or holding host modules.

**Rules** (`domain/rules/special.rules.ts`, all warnings, nothing blocks):
- `internship-term`: the internship semester holds only the internship (other modules or exchange modules there warn); a semester marked internship without SC3920 warns; the internship must be letter-graded (it counts in CGPA). It may sit in a regular or a special term and defaults to Y3S2.
- `csl-parts`: part 1 is 3 AU and part 2 is 0 AU (all 3 AU count in part 1); part 2 must be in the next regular semester after part 1, with special terms in between skipped; neither part may be in an internship or exchange semester, or in a special term. A CSL module is an ICC module with a part number that the catalogue does not list.
- `fyp-parts`: SC4079 has both parts, in the semesters and with the AU the programme data gives (Y4S1 and Y4S2, 4 AU each).
- `exchange-last-semester`: an exchange in Y4S2 warns that it delays graduation, because the result cannot be confirmed before the July year-end convocation.
- `exchange-eligibility`: minimum CGPA, year of study and AU completed are blank settings (never invented); each exchange semester is checked, with what the student has BEFORE it, against the thresholds that are set. A CGPA threshold with no graded modules yet says it cannot be checked.
- `exchange-limits` (audit scope): more generic MPEs than allowed, or too many pass/fail or generic exchange MPEs pinned to one specialisation.

**Exchange modules** (`Plan.exchangeMappings`; optional `grade` Pass/Fail added). They are pass/fail, count toward AU and the bucket they are mapped to, and NEVER reach the GPA tools (those read `plan.terms`, which never contains them). A mapping targets an NTU equivalent (it then counts as that module, with its category, level and specialisation lists; an equivalent the catalogue does not know counts as a General elective, which is BDE) or a bucket (Core, MPE, generic MPE, BDE, ICC). For the audit, `withExchangeModules` adds the counted mappings to their terms as synthetic pass/fail modules.
- *Only approved counts.* Pending and rejected modules (and failed ones) are listed in the audit with the reason but not counted, so the audit never relies on an approval that has not come.
- *Generic MPE.* An MPE with no specific NTU course has no level to check, so it fills any MPE slot still free after real courses have taken theirs. The plain "MPE" bucket target is treated the same way. Neither is on any specialisation list: it counts toward a specialisation only when the student pins it.
- *Specialisation limits* (from Settings): at most 2 pass/fail MPEs per specialisation, at most 2 generic MPEs in total and 1 per specialisation. The search tries the few exchange courses in every allowed combination (up to 8 of them) and settles the ordinary courses exactly.
- Bucket choices and specialisation pins can point at an exchange module (they share the id space).

**Settings** now also holds the exchange thresholds and the six specialisation numbers.

**Confirmed by the student after the Phase 6 review.**
- *Approved exchange equivalents count for prerequisites.* An approved exchange module mapped to an NTU module counts as having taken it (planned while it has no result, completed once Pass). Pending, rejected and failed ones do not, and the exchange host itself never gets a prerequisite badge. Applies to the prerequisite rule, the planner badges, the prerequisite dialog and "what it unlocks".
- *Exchange modules are not part of the AU load, and there is no cap on an exchange semester* (host universities have their own limits). Unchanged.
- *The MPE slot labels are a guide.* The requirement is six MPE courses (18 AU) with at least four at SC4xxx; MPE-1 and MPE-2 may be SC3xxx. The audit reports it as ONE item in those terms ("MPE: 4 of 6 MPE courses are planned, so 2 more are needed. At least 4 of the 6 must be SC4xxx (3 so far)"), not one item per slot label, and the Audit page calls the table a guide. The counts come from Settings (`mpe.count`, `mpe.minLevel4000`); the slot structure in the programme data produces the same verdicts (a level 3 course beyond the first two cannot count toward the SC4xxx minimum).


---

## 19. Decisions made in Phase 7 (Graduation Check and honours)

**Graduation Check.** `GraduationService.run(plan, settings)` runs EVERY registered rule (planning and audit scopes), groups the results by rule group in registration order, and returns counts, `ready` (nothing fails; warnings are advice) and how many rules ran. The Graduation tab has one button. Results are marked stale when the plan changes after a run. Rules registered now: term-au-load, offering-mismatch, prereq-readiness, bucket-minimums, mpe-slots, audit-suggestions, specialisation-pins, specialisation-targets, internship-term, csl-parts, fyp-parts, exchange-last-semester, exchange-eligibility, exchange-limits, honours-standing.

**Honours bands (confirmed by the student).** Highest Distinction 4.50, Distinction 4.00, Merit 3.50, Honours 3.00, Pass 2.00 (CGPA minimums), shipped as defaults in the programme data and editable in Settings (a list replaced as a whole). Highest Distinction also needs the FYP grade to reach `honours.highestDistinction.minFypGrade` (B+). (See the correction below: the CGPA is rounded to 2 decimals.) A student with the CGPA but no qualifying FYP falls to the next class; with the FYP undecided, Highest Distinction is "not decided".

**FYP grade (confirmed).** The AU-weighted average grade point of the parts (SC4079, two parts, equal AU, so a plain average), compared with B+ (4.00). A part counts with its actual grade when completed or its expected grade when planned; the figure is "complete" only when every part has a grade.

**Projected CGPA** (`domain/honours`). Current = completed modules with the retake rule (the Tracker figure). Projected = current plus planned letter-graded modules that have an expected grade. Best and worst bound the planned letter-graded modules WITHOUT an expected grade: all A (5.00) or all F (see the correction below: FGO takes over what it can). Expected grades are never varied. Pass/fail and exchange modules never count; an expected grade with no grade point (S, U) adds nothing; a code counts once.

**What it takes.** For each class, the average grade point needed on the remaining (planned, letter-graded) AU: `(target x (done + remaining) - points) / remaining`, the same formula as the target-CGPA estimator. "Reach" when the CGPA is below the class now, "keep" when at or above it. Secured when no passing average is needed; not reachable above 5.00; with nothing left to grade the CGPA is what it is.

**`honours-standing` rule** (audit scope) is advice only: warns when no bands are set or when the projected CGPA is below the lowest class. Classes never decide whether a plan can graduate.

**Confirmed by the student after the Phase 7 review.**
- *Not offered in that semester is a warning*, like TBC (it used to fail). Offerings in the sheet are indicative; nothing about offerings can stop a plan from being ready.
- *The worst case is F, with FGO taking over what it can.* Planned letter-graded modules without an expected grade all fail in the worst case. The FGO allowance still free (cap minus the AU already used by S/U grades and replaced failures) is used up first: it takes over as many failed modules as fit, choosing the combination that covers the most AU (an F turned into a U counts nowhere), per allowance by module category. Whatever does not fit stays as an F. The final year project is never given to FGO, so a failed FYP stays an F. Expected grades are never varied.
- *Classes use the CGPA rounded to 2 decimals*, as a transcript shows it (4.496 counts as 4.50). "What it takes" therefore aims at the lowest CGPA that still rounds to the class minimum (minimum - 0.005), and "keep" versus "reach" follow the rounded CGPA.


---

## 20. Decisions made in Phase 8 (scenarios, suggestions, print summary)

**Scenarios** (`ScenarioService`, `data/scenarios/<id>.json`). A scenario is a named copy of a plan (`Plan.basedOn` records where it came from). The student saves the working plan as a scenario, duplicates, renames and deletes scenarios, and compares any of them. A scenario is never edited in place: to change one, make it the working plan. "Make it the working plan" replaces the working plan (its previous version is kept as a backup either way) and offers to save the current working plan as a scenario first; it fails with a revision conflict if the working plan changed in another tab. A scenario file that cannot be read is left out of the list rather than breaking it. Ids use the `sc-` prefix.

**Comparison** (`ScenarioService.compare`). One column per plan: the graduation semester (the last semester holding anything; an exchange in Y4S2 is marked as delaying graduation), AU planned and earned, AU per bucket against the minimum, the number of hard requirements not met, CGPA now, with expected grades and best and worst case, the class and Highest Distinction, the specialisations counted (the student's choice, else the suggestion) and the Graduation Check verdict with its warning count. Every figure comes from the same services as the Audit and Graduation tabs. Cells that differ from the first column are highlighted.

**Suggestions** (`domain/suggest`, `SuggestService`). They only PROPOSE. `find` changes nothing; the student ticks suggestions and presses Add, and a stale plan is refused. Gaps covered: Core and Professional Series / Common Core modules missing from the plan, empty MPE places (a placeholder is filled in place, in its own semester), and BDE AU (filled with MPE-list modules, which also count toward specialisations). CSL has no catalogue modules, so it is reported, not suggested; BDE placeholders are free choices and are left alone. A module goes into a semester where it is not "not offered" (TBC is flagged), its prerequisites are not unmet (cannot-be-checked is flagged, approved exchange equivalents count), and the semester stays within its AU limit. Only semesters after the last one with completed modules are used; internship and exchange semesters are never touched. MPEs lean toward the specialisations the student chose (else the suggested ones; when neither exists the result says so) and toward SC4xxx until the minimum is reached. Suggestions are placed one after another, so each sees the load and prerequisites the earlier ones created.

**Print / PDF summary.** The Summary tab is a plain page (semester by semester, degree requirements, specialisations, CGPA and honours, and every warning and failure with its fix hint). The Print button calls the browser's print; choosing "Save as PDF" gives the file, so no PDF library is needed. A print stylesheet hides the header and buttons, forces a light theme and stops cards splitting across pages (guarded by a test; the print dialog itself is not exercised by the tests).

**Future extensions** (not built; where they plug in, as in section 8): the xlsx catalogue import is a new `CatalogueSource`, which the suggestion engine reads through the same catalogue; minors and second majors would add programme definitions and per-programme audits; timetable clashes, workload ratings and deadline reminders are new rules or analysers, and their warnings appear in the Graduation Check and Summary with no change to them.

**Confirmed by the student after the Phase 8 review.**
- *Suggestions show the next three*, with a button to show all of them (and one to collapse again). "Tick these" ticks what is shown.
- *Scenarios are named Plan 1, Plan 2, ...* automatically: saving and duplicating ask for no name, and the number is one more than the highest in use (a deleted number is not reused). A scenario can still be renamed afterwards; making one the working plan offers to keep the current plan as the next "Plan N".
- *Suggestions can use an exchange semester.* An elective (MPE or BDE) goes into an ordinary semester whenever one fits. Only when none does, and an exchange semester is still ahead, it is proposed as an EXCHANGE EQUIVALENT of that NTU module in that semester (the host university sets its own limits, so only the semester matters). Applying saves a pending exchange module with host code "TBD" for the student to fill in; it is not counted until approved. Empty placeholders are never filled this way, and ordinary modules are never placed in an exchange semester.
- *The PDF is checked by the student.* The deferred features (xlsx catalogue import, minors, timetable clashes, workload ratings, deadline reminders) are left for later; section 8 says where each plugs in.


---

## 21. Transcript import fixes (after Phase 8)

**Page furniture is not part of a module.** The parser used to let every line after a module row join that module's title until the next code or semester heading, so the last module of a page took the per-semester summary ("No. of Academic Units Earned ... Cumulative Grade Point Average"), the end-of-results notice, the page footer and the header repeated on the next page. Now the first such phrase on a line cuts the line there (what came before it stays), the module is closed, and lines are skipped until the next module row or a real semester heading, so page 2 carries on in the same semester and a header that mentions a "year" is never read as a semester. The phrases are in `BOILERPLATE_RES` in `app/import/transcriptParser.ts`; a transcript with none of them parses exactly as before (the golden tests are unchanged).

**A module is in a semester once.** Importing a row whose code is already in the target semester REPLACES that module (same id, so a bucket choice or specialisation pin stays; a planned module becomes completed) instead of adding a second one. Repeated rows in one block: the last wins. The same code in a DIFFERENT semester is a retake and is added as before, so a failed attempt and its retake both stay. A block is matched to an existing semester by its label, or when the label differs (renamed term, plan built from the schedule) by its modules: at least half of its codes already in that term. Re-uploading a whole transcript after deleting a semester therefore restores the deleted one and replaces, not doubles, the rest.

**The checker.** `checkRows` tells the review screen, per row and before anything is saved, whether it is new, replaces an existing module (planned or completed), is repeated within the upload, or is also completed in another semester (a retake). The review shows this in a Status column and a "Duplicate check" summary, and the result message says how many were replaced.

**Planner controls made visible (after Phase 8).** Adding a special term used to be a small "+ST" icon in each semester's header, and "Add module" sat at the bottom of each card. The planner now has "Add a module" and "Add a special term" buttons at the top (the special-term dialog asks which semester it comes after and takes an optional name), each semester's header has labelled Rename, "+ Special term" and Delete buttons, "Add module" also sits at the top of each semester, and the add-module dialog lets you pick the semester.

## 22. v2 status: what exists vs the v2 build prompt (checked 30 Nov 2026)

v2 (`../sem-mapper-build-prompt.md`) replaces the built-in CE AY2025 data with programmes each user uploads or builds. Against its phases:

| v2 phase | Status | What exists / what is missing |
| --- | --- | --- |
| 0 Plan and scaffold | Done (v1) | Node + Vite + React + TS, JSON repository, git. ARCHITECTURE needs the v2 interfaces (RequirementTemplate, import stages, layout profile, versions). |
| 1 Domain model | Partial | Plan, module, settings and prereq parser/evaluator exist. Missing: cohort + version history on Programme, slots as first-class, requirement templates and registry (rules currently read fixed CE parameters from `programmes/ce-ay2025/programme.json`). |
| 2 Port gpa mapper | Done (v1) | Golden tests against the old app; retakes follow the NTU rule (section 14). |
| 3 Import: Extract | Not started | Curriculum data came from a v1 dev-time script (removed in Phase 5c). No in-app xlsx reader, no position-based PDF table rebuild (pdf.js is used for transcripts only). |
| 4 Import: Classify/Map/Normalise/Validate | Not started | No layout profile, type-name table, alternative-path ("135 / 136") handling or total checks. |
| 5 Settings + import UI | Not started | 9 top-level tabs (Planner, Audit, Graduation, Scenarios, Summary, Tracker, Import, Catalogue, Settings), not grouped. No onboarding wizard, review screen, changes screen, versions, cohort check or setup export. |
| 6 Planner | Done (v2, §30) | Reads the active programme; empty places are filled from the catalogue with fit advice from the programme's own slots. |
| 7 Audit | Done (v2, §31) | On the requirement templates; programmes without MPE places; the final year project; choices between paths (CSC) shown and used for the minimums. |
| 8 Internship / CSL / exchange | Done (v2, §32) | CSL AU in Part 2 by default, a setting, with a one-click update of the plan; rules and screens read the programme (no fixed Year 4 Semester 2, no fixed limits in text). |
| 9 Graduation Check / honours | Done (v2, §33) | Classes and the distinction are requirement instances the student can add, change and remove, with the programme's own names on every screen. |
| 10 Scenarios / suggest / print | Done (v2, section 34) | Checked on hand-made, CE and CSC programmes; suggestions for an MPE requirement with no places; the exchange delay follows the programme's last semester. |

---

## 23. v2 Phase 1a: programme schema, requirement templates, programme store (not yet committed)

**Programme record** (`domain/model/programme.ts`). A stored programme is a `ProgrammeRecord` (`id`, `name`, `cohort`, `activeVersionId`, `versions[]`). Each `ProgrammeVersion` holds its `source` (file names, import date or null, the document's "Last updated" text or null), its `Programme` definition and its `modules`. Different cohorts are different records. `Programme` (schema 2) keeps every v1 field and adds `slots: SlotDef[]` (MPE, BDE and CSL places of the schedule, as data, with optional level and code-pattern limits) and `requirements: RequirementInstance[]`.

**Requirement templates** (`domain/requirements/`). `RequirementTemplate` (`id`, `label`, `describe`, `validate`, `evaluate`), `TemplateRegistry` (duplicate ids refused; an unknown template or bad parameters give a warning, never an exception; instances are evaluated in order so `spill` can read an earlier outcome) and `createDefaultTemplateRegistry()` in `registrations.ts`, the only list of templates. Ten are registered: `minAU`, `minCount`, `slotCount`, `pickNFrom`, `alternativePaths`, `spill`, `award`, `termConstraint` (exclusive-term, consecutive-parts, fixed-slots), `honoursBand`, `distinction`. A template reads only a `RequirementContext` (plain `CourseFact`s already placed in buckets, bucket-tree lookup, CGPA), so it knows nothing about programmes, plans or CE. Code patterns (`SC4*`, `SC4xxx`, `A/B` alternatives) are in `match.ts`. `award` reuses the exact specialisation search in `domain/audit`. The rule engine does NOT use templates yet (Phase 1b).

**v1 adapter** (`domain/programme/fromV1.ts`). `programmeFromV1` wraps the v1 CE files as a one-version record and writes the fixed v1 parameters (bucket minimums, MPE count and level, spill, specialisation limits, internship, CSL, FYP, honours bands, distinction) as requirement instances. CSL is written with the AU in part 1, as v1 counts it; the v2 default (part 2, a programme setting) arrives with 1b. This is temporary: the import pipeline replaces it in Phase 5.

**Programme store.** New repository collection `programmes` (one file per id, `data/programmes/<id>.json`, same atomic write, backups and revision checks as scenarios). `ProgrammeService` loads, saves and resolves the active programme: the saved plan's programme wins; with no plan, the only stored programme; with nothing stored, the built-in fallback; a plan whose programme is not available is reported (`plan-programme-missing`), never silently switched. The browser resolves it before the app is built (`ui/bootstrap.ts`, `ui/main.tsx` loads `App` afterwards) and shows `ProgrammeGate` when there is none, so planning is impossible without a programme. `?no-builtin` (development builds only) hides the built-in fallback to see that screen.

**Saved data.** Plan and settings files and their schema versions are unchanged. A copy of `data/` as it was before v2 is in `data/backups/pre-v2/` (git-ignored).

---

## 24. v2 Phase 1b: the rule engine reads requirement instances (not yet committed)

**One source for every number.** `domain/requirements/resolve.ts`: `effectiveRequirements(programme, settings)` lays the student's edits (`Settings.requirementOverrides`, by requirement id, top-level parameter keys replace) over the programme's instances, and `ruleParams(programme, settings)` reads the typed views the rules need (bucket minimums, the slotted bucket with its count, level rules and spill target, the award, honours bands and distinction, the internship, CSL and FYP constraints). They are found by template and by data, never by a CE code, id or number in rule code. `Settings.mpe`, `Settings.specialisation` and `Settings.honours` no longer exist; those numbers are the parameters of `slotCount`/`minCount`, `award`, and `honoursBand`/`distinction` instances. The Settings screen edits them as requirement overrides.

**What reads them.** The audit (`audit/audit.ts`, `assign.ts`): bucket minimums from `minAU`, the MPE count and level line from `slotCount`/`minCount`, slots from `programme.slots`, which bucket Core/BDE/ICC modules count in from the programme's type table (`bucketRoles`), and the spill target from the `spill` instance; messages show the code pattern the way sheets write it (`SC4*` as `SC4xxx`). Specialisations from the `award` instance (same exact search). Honours (`honours/honours.ts`): `honoursRules()`. Suggestions: the level rule and bucket roles. Internship, CSL and FYP rules are thin wrappers: they build requirement facts (`rules/facts.ts`: every module with the bucket the audit gives it, every semester with its mode and host codes) and run the `termConstraint` instance through the template registry, one rule result per issue. A new rule `requirement-checks` runs every instance no dedicated rule covers (`pickNFrom`, `alternativePaths`, an unknown template, which warns), so such a requirement reaches the Graduation Check with no new rule. `CourseFact.spilledFrom` lets `spill` report what the audit already moved. Rules registered: 16.

**CSL.** The `csl` instance's `countedInPart` (default 2) says which part carries the AU; the others are 0. The recommended schedule fills CSL AU from it, the rule checks against it, and Settings has "CSL AU counted in: Part 1 / Part 2". With the default, Y2S2 is 18 AU and Y3S1 is 21 AU, so Y2 totals 38 and Y3 31 (the sheet's 41 and 28 come back with Part 1).

**Parity gate** (`tests/requirements-parity.test.ts`): for seven plans, the audit's bucket verdicts and AU progress, MPE count/level verdict and spill AU equal what the template registry says about the same instances. Edits to a number, and a programme with different numbers, change the audit with no rule code change.

**Saved data.** Plan files are unchanged. `settings.json` gains an optional `requirementOverrides` key (additive). The three removed settings groups were never saved in your file; saved values of them, if any other install has them, are ignored.

**Not changed.** `Programme.special`, `Programme.mpe`, `Programme.buckets[].requiredAU` and `programmes/ce-ay2025/*` stay as v1 data until Phase 5 (the adapter reads them; no rule does).

---

## 25. v2 Phase 3: the import Extract stage (not yet committed)

**Contract.** `domain/import/grid.ts`: an extraction is a list of `CellGrid`s. A grid is dense (`cells[row][col]`, every position present, empty cells kept), and every `Cell` has its text exactly as stored, a kind (`empty | text | number | boolean | error`), a source (`xlsx`: file + sheet + address; `pdf`: file + page + bounding box), optional `span` (merged range or column span: the origin's value is copied across all its cells) and `formula` (the value was calculated by Excel and saved; never recomputed). `ExtractResult` adds warnings and the page headers/footers that were stripped. `ExtractError` has codes `unsupported-file`, `unsupported-format`, `scanned-pdf`, `corrupt-file`, `encrypted`, `too-large`.

**Plug-in points.** `app/import/extract/Extractor` (`accepts`, `extract`) and `ExtractService` (size limit 50 MB, picks the extractor, explains refusals). `infra/import/index.ts` lists the extractors; a new file format is one new class and one line. `PdfPageReader` is the port for the PDF library.

**xlsx** (`infra/import/xlsx`, no package): a small zip reader (central directory, stored or deflated entries through the platform `DecompressionStream`, a hard inflate limit, encrypted entries refused) and an XML reader that refuses DOCTYPE/ENTITY. It reads the workbook, relationships, shared strings (rich-text runs joined, phonetic guides left out, `_xHHHH_` escapes decoded), inline strings, booleans, errors and numbers, one grid per sheet (hidden ones flagged, chart sheets skipped with a warning). Cell (0,0) is A1, so grid positions equal sheet addresses. A formula with no saved value is an empty cell and a warning. Macros are never read.

**PDF** (`domain/import/pdfTable.ts` is pure; `infra/import/pdf` reads with pdf.js): one grid per page, built only from the x/y position of each piece of text, never from its order in the file. Pieces on one baseline that nearly touch form a fragment (one cell's text). Lines repeated in the top or bottom 10% of at least half the pages (digits ignored) are removed and listed. Consecutive lines with two or more fragments that are close together form a run (one table); a lone title or total is a run of its own. Columns come from laying all x-extents of a run over each other; the empty bands between them are the gutters, so a centred header over left-aligned cells lands in the right column. Runs that begin with the same header line share their columns, so every semester table in a document splits the same way. A group heading that lies over several cells of the table's fullest line is left out of that step and becomes a cell spanning those columns. A gutter may be narrow (a quarter of the text height), because it must be empty on every line of the table. A lone line that starts exactly under the last cell of the row above is that cell's wrapped text and stays in the table (`isWrappedLine`, joined back in Normalise). `PdfGridInfo` keeps each row's y, its run and each run's column intervals. A PDF with no text at all is refused ("Scanned PDF not supported"); pages with none among others give a warning.

**Decisions.** (1) Joining header cells that wrap onto two lines is left to the Map stage: in the real PDF the two header lines are 12.0 pt apart and body rows 11.3 pt, so geometry alone cannot tell them apart, while the Map stage knows the label text. The lines stay as two rows of one run, with their y. (2) Text is never trimmed or normalised here (a trailing space in "P-Series " is kept; "AY2026-2027" may contain U+2010). (3) Date serials are not interpreted: the real sheets store dates as text.

**Local tests** (`tests-local/`, git-ignored, skip when `fixtures-local/` is empty) run the five real files and write their grids to `tests-local/output/`.

---

## 26. v2 Phase 4: Classify, Map, Normalise, Validate (not yet committed)

**Layout profile** (`profiles/ntu-ccds.json`, type and compiler in `domain/import/profile.ts`, loaded by `infra/builtin/profiles.ts`). Everything that is about how a document is laid out is DATA: the header labels of each field (code, title, type, AU, prerequisite/remarks, offering, S1, S2), the block titles ("SUMMARY OF ACADEMIC UNIT REQUIREMENT", "YEAR n SEMESTER n", "Important Note", "MPE Structure"), the total labels, the bucket table (header text to bucket id and parent), the type table (Core, C-Core, P-Series = Professional Series, CSL, BDE, MPE, MPE-C, MPE-n to bucket and slot), placeholder code patterns, remark patterns ("Refer to...", "(Continue...", "For student..."), offering markers and the "(Only for X)" note. `compileProfile` checks every pattern and reference and reports all problems at once. A new faculty is a new JSON file. `programmeTitleMore` lists the lines under the title that belong to it ("WITH SECOND MAJOR IN ..."), so variants of one degree are different programmes.

**Stages** (all pure, in `domain/import/`, run by `pipeline.ts`: `importDrafts(extractResult, profile)`; one draft per visible sheet, one for a whole PDF):
- *Classify* (`classify.ts`): reads rows by their text, never by row or column number. Finds the title, cohort and "Last updated" line, the AU summary, each semester table with its TOTAL (a bare number under a PDF table is read as the unlabelled total), year totals, grand total, the MPE structure, lists of modules (a heading followed by a table header: specialisations) and notes. A list or note ends at a truly empty row; the blank filler rows inside a semester table are skipped.
- *Map* (`map.ts`): header band (one or two lines, merged or wrapped) to fields by label text. Header lines over a column are read joined first ("Common -" / "Core" is Common - Core) and then as group over sub-heading ("ICC" over "Common - Core"). A combined label ("Pre-requisite/Remark") matches by any of its parts. Data cells go to the column they start in, or the one they overlap most; a cell no column covers is flagged.
- *Normalise* (`normalise.ts`, `text.ts`): dashes, spaces and quotes tidied (case kept); `parseAu` gives number, alternatives ("35 / 36", never one number), dash, blank or text; type labels go through the profile to a type and bucket (unknown ones are errors for review); placeholder rows and BDE rows with no code become SLOTS (MPE-n, BDE-n, CSL-part) with their code patterns; a "-" AU is flagged with what it probably means; a conditional row ("For student failed QET") is marked and counts 0; CSL parts come from the title, else from "Continue in / from"; prerequisites are parsed by the existing parser (remarks and "Nil" kept apart, unreadable text raw and flagged, "(Only for CSC)" lifted out and recorded); offerings: a tick is one semester, "Not offered" is kept as a fact (and both semesters no), TBC is kept.
- *Validate* (`validate.ts`): every semester's modules against its TOTAL; a year's semesters against the year total; year totals against the grand total; summary columns against its TOTAL row and rows against Total AU; the schedule against the summary per year and bucket; the MPE structure against its Total and against the schedule's slots. Alternatives are summed along each alternative and a figure counted from the schedule must equal one of them. Every failure names what was found, expected and where.

**Output** (`draft.ts`): `ImportDraft` with the document facts (programme name and code, cohort and where it came from, "Last updated", Restricted), summary with the bucket tree and minimums, semesters, totals, MPE structure, lists, notes, `checks` and `flags` (info, warn, error), each value with its `Locator` (file, "U25_CE!B7" or "page 1, line 12", and the cell source). Nothing is saved; combining drafts into a programme version is the review and assembly in Phase 5.

**Decisions.** (1) Wrapped PDF header lines are joined here, in Map, where the labels are known (Phase 3 left them as two rows). (2) A TBC in one offering column with the other blank keeps both semesters TBC (flagged), since the document does not say the other is not offered. (3) The list ids are slugs of the headings ("artificial-intelligence"); v1's short ids ("ai") are a Phase 5 mapping. (4) Bucket labels are the sheet's own header text ("MPE", "Common - Core").

**Local tests** (`tests-local/import-real.test.ts`) run the real files and write a table of every row and module of each to `tests-local/output/<file>.draft.md`.

---

## 27. v2 Phase 5a: assembling programmes, versions, changes and setup sharing (not yet committed)

This is the domain and service half of Phase 5. The screens (grouped navigation, Settings sub-tabs, onboarding wizard, review, changes screen, requirements and catalogue editors) are Phase 5b; removing the built-in CE data is Phase 5c.

**Assembly** (`domain/import/assemble.ts`, `assembleProgramme`). Drafts to a `Programme` (id `<code>-<cohort>` such as `ce-ay2025`, buckets with minimums, type table, recommended schedule as `TermTemplate`s, first-class `SlotDef`s with the levels their code patterns allow and the prerequisite written on their row, specialisations, notes, defaults) plus `ModuleDef`s (schedule modules; MPE-list modules with offering, levels and specialisation membership). A module that is in the schedule and on a list is one module. Multi-part modules (the final year project) are one module with `parts`. Nothing is guessed: every judgement is a `ReviewItem` with a default and options (a "-" AU: conditional / 0 AU / ignore; an "(Only for X)" list entry: applies only when the programme code is X, else ignored, and an ignored entry still gives the schedule's own module its offering; an unknown type; which part of CSL carries the AU, default part 2 as your programme setting). `ReviewDecisions` carry the student's answers back in. The coverage check (`coverage.ts`, check kind `coverage`) asks whether every part a schedule document must have was read (each semester with its columns and total, a code, AU and known type on every row, the summary with a column for every type used); the totals checks only compare what was found, so without it an unread table would make checks vanish instead of fail. `ReviewDecisions` also carry a typed programme name and cohort, asked for only when the files give none. A module in several semesters with no part numbers is numbered in order and flagged (`numberParts`); an id cut to 64 characters ends in a short mark of the whole title.

**Requirements as suggestions** (`RequirementSuggestion`: instance, basis, why, the document's own sentences next to it). From the tables (basis `document`): the total and every bucket minimum (`minAU`; "35 / 36" becomes `alternativePaths`, one path each, with the lowest as the progress-bar figure), the MPE count (`slotCount`) and level rule (`minCount` from the places whose code patterns are a strict subset of the others), the final year project (`fixed-slots` from its schedule rows). From the student's own rules for this kind of programme (basis `profile`, set in `profiles/ntu-ccds.json`, to be confirmed): spill into BDE, the specialisation limits, the internship (found by its title), CSL, honours bands and distinction. Sentences in the notes are never parsed into requirements; they are shown next to the suggestion. Only accepted suggestions go into the programme.

**Versions and cohorts** (`domain/programme/versions.ts`). `relateToStored`: new, same cohort (same id, or the same name: a PDF has a title but no sheet code) or another cohort of the same programme. A same-cohort file is never written over the stored one: it becomes a new version (`addVersion`) holding only accepted changes; earlier versions are never touched; `restoreVersion` points at an earlier one and removes nothing. `newerOf` compares the "Last updated" dates and says "ask" when either is missing.

**Changes** (`domain/programme/diff.ts`). `diffVersions(base, next, planCodes, scope)` gives one item per module field, bucket minimum, schedule entry, slot, requirement, specialisation list and note line, each with before, after and "affects your plan". Meaning, not wording, is compared: types by type and bucket (not the label), prerequisites as parsed trees, text after tidying, so "P-Series" against "Professional Series" and "(co-req)" against "(co-requisite)" are no change. `scope` says what the new file covers: a schedule-only file does not make every MPE-list module "removed". `applyChanges` takes only accepted items from the new version; the base is never modified.

**Setup files** (`SetupBundle`): the programme record with its versions and requirements, never a plan or a grade (a file carrying plan fields is refused), with a Restricted warning when a source document was marked so; requirements are validated against their templates before anything is imported; a programme with the same code and cohort is never overwritten.

**Service** (`ProgrammeImportService`): `read` (files to drafts), `analyse` (assemble, relate, diff; saves nothing), `compareOnly`, `createProgramme`, `saveChanges`, `restore`, `exportSetup`, `readSetup`, `saveImportedSetup`. Only the last four write.

**Checked against the real files** (local tests): the CE programme built from `AY2025_CE.xlsx` and the specialisation sheet has the same 76 modules as v1 with the same fields, the same slots and recommended schedule, the same requirements (v2 default CSL part 2) and the same audit on the recommended schedule, an empty plan and a half-filled one. The older PDF against it gives the changes listed in the build prompt.

---

## 28. v2 Phase 5b: the screens for setting a programme up (not yet committed)

This is the UI half of Phase 5, plus the service and domain code for editing. Swapping the built-in CE data for the imported one is Phase 5c.

**Navigation.** Five main tabs: Planner, Audit, GPA, Scenarios, Settings. *Audit* holds three sections (Degree audit, Graduation check, Print summary: the existing pages). *GPA* is the Tracker. *Settings* has six sections: Programme, Requirements, Module catalogue, Rules & limits (the earlier settings page), Data (transcript import, JSON import, backups) and Appearance (System, Light, Dark). The tab and section are kept in `sessionStorage` for this browser tab only, so the reload after a save returns to the same place.

**Programme start-up.** `ui/bootstrap.ts` chooses the programme before the app is built; `ui/services.ts` is built once from it. Saving a programme, a version, an edit or a restore therefore ends in a page reload (`reloadAfterSetup`). `ui/setup.ts` holds the services that need no active programme (`programmeStore`, `importer`, `editor`), used by the onboarding and Settings.

**Onboarding** (`features/programme/Onboarding.tsx`, shown by `ProgrammeGate` when there is no programme). Three ways in: upload curriculum files (`ImportFlow`), use a shared setup file (`SetupFileImport`), or build by hand (`ManualForm`). A last step opens the planner (the recommended schedule is added through `PlannerService.applyTemplate` on the first load, unless the programme has no schedule) or opens Settings → Data to import a transcript or an old gpa mapper file first. A saved plan whose programme is not stored shows a notice; the plan is untouched.

**Import flow** (`ImportFlow.tsx`): choose files; what was found (file, programme, cohort, last updated, contents); the checks; the decisions with their suggested answers; the requirement suggestions with the document's own sentences, each tickable; then save. A new programme is created. A file for another cohort offers "create a new programme" or "compare only". A file for a stored cohort lists the changes by kind, each with its own tick box, asks which file is newer when the dates cannot say, and saves the ticked ones as a new version. Nothing is written until the button is pressed.

**Editing** (`ProgrammeEditService`, `domain/programme/manual.ts`). `saveEdit(recordId, { requirements?, modules? })` never edits in place: it validates (each requirement against its template, ids unique, codes unique and non-empty, AU a number) and saves a new version, and keeps each bucket's `requiredAU` and the programme total equal to the `minAU` requirements they come from. `createManual` builds a programme from a name, a cohort and a list of buckets with minimum AU. The Requirements section edits an instance's name, id and settings (JSON, checked live, with the template's own description), adds one from a template with an example, and deletes one. The Module catalogue section adds, changes and removes modules. Both save as a new version; an unstored (built-in) programme is shown read-only.

**Versions.** Settings → Programme lists every stored programme with its version history; "Restore" points back at an earlier version (nothing is removed, and the others stay listed). "Share this setup" downloads the programme only, with a Restricted warning when a source was marked so.

**Wording.** The changes screen words a changed requirement with its template's description ("At least 65 AU in core" to "At least 68 AU in core"), not as raw settings.

**Not in 5b** (listed in the report): no builder for a recommended schedule or slots by hand (a hand-made programme has none), restoring a backup from the Data section, and choosing which stored programme the plan uses (the plan's programme wins).

---

## 29. v2 Phase 5c: no programme ships with the app (not yet committed)

**The built-in CE AY2025 data is gone.** `programmes/ce-ay2025/` is deleted from the repository and git-ignored (a local copy is kept in the git-ignored `fixtures-local/ce-ay2025/` for the local tests), and `infra/builtin/ce2025.ts` is removed. The app has no programme until the student imports one (§25, §27, §28): `ProgrammeService.resolveActive` returns "none", or "plan-programme-missing" when a saved plan belongs to a programme that is not stored (the plan is untouched). `bootstrapProgramme()` no longer takes a fallback, the development-only `?no-builtin` switch is gone, and `ActiveProgramme.revision` is always a number. The server's backup count is a constant (10).

**A saved v1 plan picks up where it left off.** The plan's `programmeId` is `ce-ay2025`; importing the same curriculum files makes the programme with that id, so the plan resolves to it with no change to the saved data.

**Tests use a synthetic programme.** `tests/helpers/syntheticProgramme.ts` (data in `src/ui/demo/data/`, which the demo also uses) is the same structure a real programme has (buckets, recommended schedule, MPE places, five specialisation lists, internship, a two-part final project, CSL) with invented codes (prefixes `QA`, `QB`, `QC`), titles, specialisation names and notes. The prefixes `CC`, `ML` and `HW` are kept because the transcript importer treats them as ICC (`ICC_PREFIXES`); their digits are invented. `tests/synthetic-programme.test.ts` checks the synthetic data is itself consistent. The real programme's checks (the totals, the student's requirement table, parity with v1, the older PDF's changes) live in the git-ignored `tests-local/`, which reads `fixtures-local/`. The golden files were regenerated from `scripts/gen-golden.mjs` (which reads, never changes, the old gpa mapper) after its inputs were rewritten to the synthetic codes.

**Seed script.** `scripts/seed-audit-demo.ts` now stores the synthetic programme and a plan on it, for looking at the Audit page.

---

## 30. v2 Phase 6: the planner on the active programme (not yet committed)

The planner already worked on whatever programme was active (§29). This phase checked it against programmes that are not CE and fixed what still assumed one.

**Filling an empty place.** The recommended schedule puts empty places in a plan (an MPE place, a BDE place, a part of the multi-part community module). Before, editing one opened a plain form with no catalogue search. Now `domain/plan/slotFit.ts` (pure, reads only the programme) says what each kind of place takes: `placeholderKind` reads the kind from the plan module alone (no code plus an MPE or BDE type, or an ICC type with a part number), `slotAccepts` checks one `SlotDef` (its `allowedLevels` and `codePatterns`), `slotFit` answers for a catalogue module (an MPE place takes a module on an MPE list or of type MPE whose level and code pattern one of the programme's MPE places accepts; a BDE place refuses Core and ICC modules; a CSL place takes a module counted in the programme's CSL bucket), and `suggestForPlaceholder` lists fitting modules not already in the plan. The module dialog shows the picker for an empty place with those suggestions; a search result that does not fit is tagged "does not fit" with the reason, and picking it shows a warning. Nothing is blocked (prerequisites and limits only warn), and the audit still has the final word on where a module counts. No saved data changed: a place is still an empty-code plan module.

**Names from the programme.** The community-module places made from the schedule are named after the programme's own bucket label and typed by its type table, not "Care, Serve, Learn (CSL)" and ICC fixed in code.

**Other.** With a programme that has no recommended schedule (one made by hand) the "start from" and "fill" buttons are not offered. The stale "full degree check arrives with the later phases" line now points to the Audit tab.

**Found for Phase 7 (not changed here).** A programme whose MPE requirement is only "N AU of electives", with no MPE places, sends every MPE-typed module to the spill bucket, because the assignment treats "all places filled" as true when there are none (`assignBuckets`). The audit's messages also say "level 3 or 4" in text. Both belong to the audit and need the MPE rule to read from the programme.

---

## 31. v2 Phase 7: the audit on any programme, and choices between paths (not yet committed)

The audit already read its minimums, the MPE rule and the specialisation limits from requirement instances (§24). This phase removed the assumptions left about how a programme is shaped, found by running a hand-made programme and the real CSC files through it.

**A programme with no MPE places.** `assignBuckets` treated "every place is filled" as true when there were no places, so every MPE-typed module spilled into BDE. When the programme has an MPE type but no MPE places, MPE modules now count in the MPE bucket directly (`how: 'type'`), nothing spills and no "MPE place" messages are made. The Audit page hides the MPE places and Specialisations sections when the programme has none.

**The final year project.** In CSC it is typed MPE (`MPE-C`) but is not one of the nine MPE courses. It took two places, leaving two empty places to spill into BDE (the recommended schedule showed 129 of 135 AU). The programme's own final year project (the `fixed-slots` requirement's code, `ruleParams().fyp`) now counts in its own bucket and takes no place. For CE, where it is Core, nothing changes.

**Count and level requirements the MPE rule does not cover.** `requirement-checks` skipped every `slotCount` and `minCount`, so such a requirement on any other bucket, or on an MPE bucket with no places, was never checked. It now skips only the instances the MPE places rule covers (`coveredElsewhere`: the places' count and level rule) and the templates with their own rules; everything else goes through the registry.

**Choices between paths.** An `alternativePaths` requirement (CSC: 135 or 136 AU in total, 35 or 36 AU of MPE) now:
- gives its bucket the LOWEST figure as the minimum (`RuleParams.minimumAU`) when every path sets an AU minimum for that bucket (an explicit `minAU` for the bucket wins), and keeps all the figures (`RuleParams.alternativeAU`). Before, the total and the bucket showed a minimum of 0. The bucket-shortfall hint says there is more than one way.
- reports each path's state in the outcome's `detail` (`ChoiceDetail`: for each path whether it is met, how many of its requirements are open, and each requirement's progress, plus the met path and the closest one).
- appears in `AuditReport.choices` and as "Choices in your degree" on the Audit page: each way with its progress, "met" or "closest".

**Wording.** The audit's sentence about ICC parts is built from the programme's own buckets instead of fixed text.

**Not changed.** The "level 3 or 4" text of the MPE messages (kept as it is). The spill requirement is still applied only to a bucket with MPE places. Which route is the final year project and which is the extra MPEs is not in the document, so the paths are labelled by their AU only.

---

## 32. v2 Phase 8: internship, CSL and exchange on any programme (not yet committed)

The rules for the internship, CSL and the final year project already ran as requirement instances (§24). This phase removed what the screens and one rule still assumed.

**CSL: which part carries the AU.** The setting (Settings, Rules & limits; saved as an edit laid over the programme's requirement, default part 2, flagged in the import review when the document differs) was already there. Changing it used to leave the plan's CSL parts wrong, with two warnings and no way to fix them but editing each part. `domain/audit/multiPart.ts` (`multiPartAUMismatches`) finds the parts of the plan that do not carry the AU the setting gives them, and `PlannerService.alignMultiPartAU` sets them. The Settings screen shows what differs and an "Update my plan" button; the warning's fix hint points to it. Parts already completed are never changed (their AU are what the school recorded). The label uses the programme's own name for the module.

**Last semester.** The exchange-in-the-last-semester warning used the fixed Year 4 Semester 2. `lastRegularSlot(programme)` is the last semester the recommended schedule uses (a three-year programme ends earlier), else Year 4 Semester 2.

**Internship semester.** The semester-type menu offers "Internship" only when the programme has an internship requirement (or the semester is already marked), named from the requirement ("holds only the internship").

**Exchange limits in words.** The exchange dialog quoted "at most 2 generic MPEs in total, 1 per specialisation" as fixed text. `exchangeLimitsText` builds it from the programme's own award requirement, so it follows the student's edits and says nothing when the programme sets none.

**What cannot be done on exchange.** A programme can say which modules cannot be done on exchange: a `termConstraint` of kind `no-exchange` with `buckets` (a bucket id covers the buckets under it) and `codes`. For NTU CCDS the profile (`requirementDefaults.noExchange`: the type ICC, which holds CSL and the internship, and the titles "Multidisciplinary Design Project" and "Capstone Project") makes the import propose it as one of the student's own rules to confirm. The `exchange-allowed` rule warns about a barred module planned in an exchange semester and about an exchange module mapped to a barred NTU module or to a barred kind of module (`domain/exchange/barred.ts`, `exchangeBlock`, judged by the bucket the type table gives that kind). The exchange dialog does not offer a barred kind as a target (ICC for CCDS) and flags a barred NTU equivalent, but never blocks saving. A programme that carries no such requirement is unaffected. Exchange modules that are taken can only be those mapped to an NTU module or to Core, MPE, generic MPE or BDE.

**Not changed.** Exchange modules map to one of five fixed targets (a module, Core, MPE, generic MPE, BDE; ICC stays in the saved format but is no longer offered where the programme bars it), not to a specific bucket of the programme: that would add a kind of target to the saved plan.

---

## 33. v2 Phase 9: honours classes and the distinction on any programme (not yet committed)

The Graduation Check already ran every registered rule and every requirement, and the honours maths (projected CGPA with best and worst case, "what it takes", the distinction's module grade) already read the programme's `honoursBand` and `distinction` requirements (§24). This phase fixed what happened when a programme has none of them, and the fixed wording.

**Editing the classes and the distinction.** The Honours card in Settings, Rules & limits laid the student's edit over the programme's requirement. For a programme without the requirement (any hand-made one) there was nothing to lay it over, so a saved class did nothing, while the Graduation Check said "enter the bands in Settings". `domain/honours/edit.ts` (`withHonours`, `honoursProblems`) sets them in the requirement list: an existing instance is changed in place (its id stays), a missing one is added (`honours-bands`, `distinction`), and `distinction: null` removes the rule. Where the programme has the requirement the student's numbers are still edits laid over it; where it has none, or for adding or removing the distinction, the change is made to the programme through `ProgrammeEditService.saveEdit`, as a new version (the earlier one can be restored), and the page reloads. The distinction has a name, a minimum CGPA, the module whose grade it needs (the module code is now editable, upper-cased) and the lowest grade in it. Nothing is invented: the classes start empty.

**The programme's own names.** `honoursRules().distinctionName` is the requirement's label (default "Highest distinction"). The Graduation page, the summary, the scenario comparison, the honours rule's message and Settings use it, and name the module by its code ("a grade of B+ or better in ZZ4000"), instead of "Highest Distinction" and "FYP" in fixed text.

**Unchanged.** The maths: classes by the CGPA to 2 decimals, the distinction tier needing the module grade (the AU-weighted average of its parts), best case an A and worst case an F with the free FGO allowance taking over what it can.

---

## 34. v2 Phase 10: scenarios, suggestions and the print summary on any programme (not yet committed)

Scenarios (saved copies of a plan, compared side by side), the suggestions (modules proposed for the gaps, nothing applied without the student's approval) and the print summary already read the audit, the requirement instances and the programme's data. This phase ran them on a programme made by hand, on the synthetic programme and on the real CE and CSC programmes, and fixed what assumed one shape.

**Suggestions for an MPE requirement with no places.** The suggestions treated a shortfall in the MPE bucket only through numbered MPE places, so a programme whose MPE requirement is a number of AU (§31) got nothing proposed and nothing reported for it. They now propose modules that count there (the type MPE or on an MPE list), ranked as for the places, until the minimum is covered, with an "unresolved" line when the catalogue has too few. BDE is unchanged: only leftover MPE-list modules are offered for it, and otherwise the page says any module counts as BDE. The note about choosing a specialisation is shown only when the programme has specialisations.

**The semester a plan finishes in.** `graduationTerm(plan, lastSlot)` flags an exchange in the programme's last regular semester as delaying graduation. Its default was the fixed Year 4 Semester 2 (the same assumption removed from the rule in section 32); `ScenarioService` now passes `lastRegularSlot(programme)`.

**Checked and unchanged.** The scenario comparison builds its bucket rows from the programme's own buckets, the choices (section 31) and the honours names (section 33); the print summary uses the same reports as the screens. Applying every suggestion on the real CE and CSC schedules fills the six and nine MPE places (at least four SC4xxx for CE), leaves no hard shortfall, and keeps CSC's 135 AU way met (local tests).

## Where the work stands (end of v2)

All ten phases are built. The repository holds no real curriculum (the tests use a synthetic programme); `docs/HISTORY-CLEANUP.md` lists what to remove from the history, and nothing in it has been run. The extension points for the deferred features are in section 7.

---

## 35. Resetting the FGO optimizer

Applying the FGO optimizer turns letter grades into S, and the old grade used to be lost. `PlanModule` now has an optional `fgoFrom` (the grade before the optimizer's S), set by `withFgoConversions` when "Apply" runs. The GPA tab's "Reset optimizer" button (`GpaService.resetOptimization`, `withoutFgoConversions`) puts those grades back and clears the field; it is disabled when nothing was changed and shows how many modules are affected. Editing a module in the planner drops `fgoFrom` (the module is rebuilt without it), and a module whose grade is no longer S is left as it is. Completed grades only ever change through "Apply" and "Reset". The field is optional and checked by `validatePlan`, so earlier saved plans, exports and backups stay valid and need no migration.

## 36. FGO rules from the NTU handbook

Source: Academic Handbook (Undergraduate Studies) AY2026-27, sections 3.4, 6.1.4 and 6.3. This replaces the two separate 12 AU allowances taken over from the gpa mapper app; the golden tests could not catch those, because they compare with that same app.

- *Limits.* `Settings.fgo.totalCapAU` (24) covers all types. The Core/MPE/ICC allowance (12) sits inside it, and BDE has no limit of its own beyond the total. `resolveSettings` brings a programme saved with exactly the old 12 + 12 default up to date when it is read; other figures are left alone and nothing is rewritten on disk.
- *Grades.* A to D becomes S (NTU's P) and keeps its AU. An F becomes U (NTU's NR), earns no AU and uses the quota. Before this, an F was turned into S and counted as earned.
- *Excluded.* The final year project and the internship (`fgoExcludedCodes`), in both the optimizer and the honours worst case.
- *Parts.* Different parts of one module in different terms are not retakes of each other.
- *Passed twice.* A passed module cannot be repeated, so one passed in two terms is probably entered twice. Both still count, but the GPA tab and the optimizer say so and show the CGPA with it counted once (`repeatedPasses`).
- *Not checked:* the minimum letter-graded AU (69 AU for a 4-year programme, plus a Core/MPE figure) and academic sanctions.
- *Differs from the handbook, by the student's earlier rule:* an F replaced by a retake is dropped from CGPA and charged to FGO automatically. The handbook does this only when FGO is declared on the failed attempt.

`tests/fgo-rules.test.ts` compares the optimizer with a search of every subset that shares no code with it.
