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

## How it is built

TypeScript throughout: a React 19 + Vite front end, and a small Node server (no framework) that stores the JSON files.

- `src/domain/` is pure TypeScript with no React, Node or storage imports: grades and CGPA, the rule engine and every rule, the prerequisite parser, the degree audit, honours and suggestions.
- `src/app/` holds the services the screens call, and the storage and catalogue interfaces.
- `src/infra/` has the implementations (JSON files, HTTP, in-memory for tests, pdf.js).
- `src/ui/` is the React app. `src/server/` is the local API.
- `programmes/` and `catalogue/` are data files: a new cohort or programme is a new data file, not new code.

Rules are small objects registered in one place, so adding a rule means a new file and one line. The GPA, FGO and optimizer code is checked against
the old gpa mapper app with "golden" tests. See [ARCHITECTURE.md](ARCHITECTURE.md) for the full design and the decisions behind the rules.

The programme and catalogue data were extracted from the two NTU spreadsheets with `scripts/extract-xlsx.py` (Python standard library only; you do not need
Python to run the app).

## Not built yet

Importing the full BDE catalogue and class schedule from spreadsheets, minors and second majors, timetable clash checks, workload ratings, and reminders for
exchange and internship deadlines. ARCHITECTURE.md says where each one plugs in.

## License

[MIT](LICENSE)
