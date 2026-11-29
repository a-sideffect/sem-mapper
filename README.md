# Sem Mapper

A local web app for planning a degree semester by semester, built for **NTU Computer Engineering (AY2025 cohort)**. It checks
your plan against the programme's requirements, tracks your CGPA, and shows what it takes to graduate.

Everything runs on your own computer. There is no account, no server in the cloud and nothing is uploaded: your plan is saved as
JSON files in the `data/` folder.

> **Unofficial.** This is a planning aid, not an official NTU tool. The requirements, offerings and prerequisites come from the
> programme sheets and are marked "indicative" there. Always confirm important decisions with your school.

## What it does

| Tab | What you can do |
| --- | --- |
| **Planner** | Lay out Year 1 Semester 1 to Year 4 Semester 2, plus optional special terms. Add modules from the catalogue or type your own, drag them between semesters, mark them planned or completed with expected grades. Each semester shows its AU against the limit (with a per-semester overload approval). Every planned module shows a prerequisite check (✅ ⚠️ ❌), and you can mark a semester as internship or exchange and add exchange modules. |
| **Audit** | Progress against every bucket minimum (Core, MPE, ICC parts, BDE), the MPE rule, extra MPEs counting as BDE, and the best specialisations (each course counts toward at most one; you choose which to aim for). Suggestions fill the gaps, but nothing is added until you approve it. |
| **Graduation** | One button runs every rule and lists what passes, what to look at and what stops you graduating, each with a reason and a fix hint. Also: honours classes, Highest Distinction, projected CGPA with best and worst case, and the average you need to reach each class. |
| **Scenarios** | Save copies of your plan (Plan 1, Plan 2, ...) and compare them side by side. |
| **Summary** | A plain, printable summary of the plan and audit. Use Print and choose "Save as PDF". |
| **Tracker** | CGPA and GPA per semester with a chart, FGO usage, the FGO optimizer and a target-CGPA estimator. |
| **Import** | Import a transcript (paste text or upload the PDF; it is read in your browser), a Sem Mapper backup, or an export from the older gpa mapper app. Re-importing never double counts: a module already in a semester is replaced. |
| **Catalogue / Settings** | Browse every module with its offering and prerequisites, and edit the thresholds the rules use (AU limits, FGO limits, honours bands, specialisation rules, exchange eligibility). |

Prerequisites, offerings and AU limits only ever **warn**: you can always place a module anywhere.

## Getting started

You need [Node.js](https://nodejs.org/) (developed and tested on Node 24).

```bash
git clone https://github.com/a-sideffect/sem-mapper.git
cd sem-mapper
npm install
npm run build
npm start
```

Then open <http://localhost:5180>.

| Command | What it does |
| --- | --- |
| `npm start` | Serves the built app (run `npm run build` first). |
| `npm run dev` | Development server that reloads on save. |
| `npm run build` | Type-checks and builds the app into `dist/`. |
| `npm test` | Runs the test suite (700+ tests). |
| `npm run typecheck` | Type-checks without building. |

Two optional settings, as environment variables: `PORT` (default `5180`) and `SEM_MAPPER_DATA_DIR` (default `./data`).

## Your data

- Saved in `data/`: `plan.json`, `settings.json` and `scenarios/`. The folder is git-ignored, so your plan never ends up in the repository.
- Every save is written atomically and the previous version is kept as a backup (the newest 10 per file, in `data/backups/`).
- Use the **Export** button for a backup file you can keep elsewhere, and **Import** to restore it.
- The server only listens on `127.0.0.1` and rejects requests from other sites.

## Project map

```
sem-mapper/
├─ src/                          all the code
│   ├─ domain/                   pure TypeScript: no React, Node or storage imports
│   │   ├─ model/                the types: plan, term, module, programme, settings
│   │   ├─ gpa/                  grades, CGPA, retakes, FGO, optimizer, estimator
│   │   ├─ plan/                 editing a plan, AU load, offering, the recommended schedule
│   │   ├─ prereq/               prerequisite parser and evaluator
│   │   ├─ audit/                buckets, the MPE rule, specialisations
│   │   ├─ exchange/             exchange modules
│   │   ├─ honours/              classes, projected CGPA, what it takes
│   │   ├─ suggest/  scenario/   suggestions, graduation semester
│   │   └─ rules/                the rule engine and every rule, registered in one place
│   ├─ app/                      what the screens call: services, plus the storage and catalogue interfaces
│   │   ├─ services/  import/  ports/
│   ├─ infra/                    implementations: JSON files, HTTP, in-memory (tests), pdf.js, built-in data
│   ├─ server/                   the small local API that reads and writes the JSON files
│   └─ ui/                       the React app: one file per tab in features/, shared pieces in components/
├─ programmes/
│   └─ ce-ay2025/                everything about one cohort (a new cohort is a new folder)
│       ├─ programme.json        buckets, recommended schedule, rule parameters, default settings
│       ├─ catalogue.json        every module with its offering and prerequisites
│       └─ extracted-modules.md  the same modules as a table, for checking against the sheets
├─ tests/                        the test suite, including golden tests against the old gpa mapper
├─ scripts/                      helper tools (spreadsheet extractor, golden-fixture generator, demo plan seeder)
├─ docs/
│   └─ ARCHITECTURE.md           the full design and the decisions behind the rules
├─ data/                         YOUR saved plan, scenarios, settings and backups (git-ignored, never uploaded)
└─ package.json, tsconfig.json, vite.config.ts, index.html, LICENSE
```

Why the data files are not under `src/`: `src/` is only code that gets compiled. `programmes/` is content that a new cohort replaces,
and `data/` is your own saved work, which must never be mixed in with the code.

## How it is built

TypeScript throughout: a React 19 + Vite front end, and a small Node server (no framework) that stores the JSON files.

Rules are small objects registered in one place, so adding a rule means a new file and one line. The screens only call services, never the
rules or storage directly. The GPA, FGO and optimizer code is checked against the old gpa mapper app with "golden" tests. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design.

The programme and catalogue data were extracted from the two NTU spreadsheets with `scripts/extract-xlsx.py` (Python standard library only; you do not need
Python to run the app). Running it again regenerates `programmes/ce-ay2025/`.

## Not built yet

Importing the full BDE catalogue and class schedule from spreadsheets, minors and second majors, timetable clash checks, workload ratings, and reminders for
exchange and internship deadlines. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) says where each one plugs in.

## License

[MIT](LICENSE)
