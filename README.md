# Sem Mapper

A local web app for planning a degree semester by semester, built for NTU students. You give it your programme (upload your school's curriculum
spreadsheets or PDFs, or build it by hand) and it checks your plan against that programme's requirements, tracks your CGPA, and shows what it takes to graduate.

Everything runs on your own computer. There is no account, no server in the cloud and nothing is uploaded: your plan is saved as
JSON files in the `data/` folder.

> **Unofficial.** This is a planning aid, not an official NTU tool. The requirements, offerings and prerequisites come from the
> curriculum files you import and are marked "indicative" there. Always confirm important decisions with your school.

## What it does

| Tab | What you can do |
| --- | --- |
| **Planner** | Lay out Year 1 Semester 1 to Year 4 Semester 2, plus optional special terms. Add modules from the catalogue or type your own, drag them between semesters, mark them planned or completed with expected grades. Each semester shows its AU against the limit (with a per-semester overload approval). Every planned module shows a prerequisite check (✅ ⚠️ ❌), and you can mark a semester as internship or exchange and add exchange modules. |
| **Audit** | *Degree audit*: progress against every bucket minimum, the MPE rule, extra MPEs counting as BDE, and the best specialisations (you choose which to aim for); suggestions fill the gaps, but nothing is added until you approve it. *Graduation check*: one button runs every rule and lists what passes, what to look at and what stops you graduating, each with a reason and a fix hint, plus honours classes, Highest Distinction and projected CGPA. *Print summary*: a plain copy of the plan and audit (Print, then "Save as PDF"). |
| **GPA** | CGPA and GPA per semester with a chart, FGO usage, the FGO optimizer and a target-CGPA estimator. |
| **Scenarios** | Save copies of your plan (Plan 1, Plan 2, ...) and compare them side by side. |
| **Settings** | *Programme*: your programmes and their version history, importing curriculum files (a file for a cohort you already have shows what changed, item by item, and nothing is overwritten), sharing a setup file, building a programme by hand. *Requirements*: edit what the plan is checked against. *Module catalogue*: browse, edit and add modules. *Rules & limits*: AU limits, FGO limits, honours bands, specialisation rules, exchange eligibility. *Data*: import a transcript, a Sem Mapper backup or an export from the older gpa mapper app (re-importing never double counts). *Appearance*: light, dark or system. |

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

Then open <http://localhost:5180>. The first time, the app asks for your programme: upload your curriculum files (Excel or PDF), use a setup
file someone shared, or build it by hand. Nothing is uploaded anywhere; the files are read in your browser.

| Command | What it does |
| --- | --- |
| `npm start` | Serves the built app (run `npm run build` first). |
| `npm run dev` | Development server that reloads on save. |
| `npm run build` | Type-checks and builds the app into `dist/`. |
| `npm test` | Runs the test suite. |
| `npm run typecheck` | Type-checks without building. |

Two optional settings, as environment variables: `PORT` (default `5180`) and `SEM_MAPPER_DATA_DIR` (default `./data`).

## Your data

- Saved in `data/`: `plan.json`, `settings.json`, `scenarios/` and `programmes/` (your programmes and their versions). The folder is git-ignored, so your plan never ends up in the repository.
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
│   ├─ infra/                    implementations: JSON files, HTTP, in-memory (tests), the spreadsheet and PDF readers, the layout profile
│   ├─ server/                   the small local API that reads and writes the JSON files
│   └─ ui/                       the React app: one file per tab in features/, shared pieces in components/
├─ profiles/                     the layout profile: how a school's curriculum files are laid out (data, not code)
├─ tests/                        the test suite, built on a synthetic programme with made-up modules, plus golden tests against the old gpa mapper
├─ scripts/                      helper tools (golden-fixture generator, demo plan seeder)
├─ docs/
│   └─ ARCHITECTURE.md           the full design and the decisions behind the rules
├─ data/                         YOUR saved plan, scenarios, settings and backups (git-ignored, never uploaded)
└─ package.json, tsconfig.json, vite.config.ts, index.html, LICENSE
```

Why the data is not under `src/`: `src/` is only code that gets compiled. A programme is content you import, and `data/` is your own
saved work, so neither is mixed in with the code. The repository holds no real curriculum: the tests use an invented programme.

## How it is built

TypeScript throughout: a React 19 + Vite front end, and a small Node server (no framework) that stores the JSON files.

Rules are small objects registered in one place, so adding a rule means a new file and one line. The screens only call services, never the
rules or storage directly. The GPA, FGO and optimizer code is checked against the old gpa mapper app with "golden" tests. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design.

Programmes are not shipped with the app: they are read from your own curriculum files (`src/domain/import/`, using the layout profile in
`profiles/`), checked against the totals in the files, reviewed by you, and stored in `data/programmes/`.

## Not built yet

Importing the full BDE catalogue and class schedule from spreadsheets, minors and second majors, timetable clash checks, workload ratings, and reminders for
exchange and internship deadlines. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) says where each one plugs in.

## License

[MIT](LICENSE)
