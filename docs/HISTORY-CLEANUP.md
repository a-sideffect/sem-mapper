# Removing the real curriculum from the git history

Nothing in this file has been run. Rewriting history is yours to do; the app and its tests do not depend on it.

## Where things stand

The current files no longer contain the real Computer Engineering curriculum:

- `programmes/ce-ay2025/` is deleted from the repository and listed in `.gitignore`. Your copy is in `fixtures-local/ce-ay2025/` (git-ignored), which the local tests read.
- `src/infra/builtin/ce2025.ts`, which loaded it, is deleted.
- The committed tests use a synthetic programme with invented codes and titles (now `src/ui/demo/data/`, which the demo also uses).
- `tests-local/` and `fixtures-local/` have never been committed.

The older commits still contain it. That is what this file removes. The repository is `origin` on GitHub (`a-sideffect/sem-mapper`). It is private (no forks, pull requests or issues when this was checked), and `master` there stops at the "Reorganise" commit, which already contains the data, so the old data is on GitHub until the remote history is replaced. The Phase 1 to 10 commits were never pushed.

## What is in the history

These paths hold the real data in at least one past commit. Remove all of them (step 2 does):

| Path | What it holds |
| --- | --- |
| `programmes/ce-ay2025/programme.json` | buckets, recommended schedule, rule parameters, notes copied from the sheets |
| `programmes/ce-ay2025/catalogue.json` | every module: code, title, AU, offering, prerequisite text |
| `programmes/ce-ay2025/extracted-modules.md` | the same modules as a table |
| `programmes/ce-ay2025.json` | the same programme in the earlier layout (5 commits) |
| `catalogue/ce-ay2025.catalogue.json` | the catalogue in the earlier layout |
| `docs/phase1-extracted-modules.md` | the module table from Phase 1 |
| `scripts/extract-xlsx.py` | the v1 extractor (6 commits): it names the CE specialisations and sheet layouts. Deleted from the working tree in Phase 5c; a copy is kept in `fixtures-local/` |

One more thing, which is not in the removal list below: older versions of the tests, `tests/golden/*.json` and `tests/fixtures/gpa-mapper-sample.json` contain real module codes and titles (from the sheets and from a transcript sample). Removing those paths would remove the tests themselves, so step 3 offers a text replacement instead.

## Step 1: back up

```powershell
cd "C:\Users\Siddharth\Desktop\claude projs"
git clone --mirror "sem mapper" "sem-mapper-backup.git"
```

Keep the mirror until you have checked the result. It still holds everything. Also make sure `sem mapper` has no uncommitted work (`git status`) and that `data/` is backed up (it is git-ignored, so the rewrite does not touch it).

## Step 2: remove the paths

`git filter-repo` is a separate tool (`pip install git-filter-repo`). Run it in a **fresh clone**, which it requires, not in your working copy:

```powershell
cd "C:\Users\Siddharth\Desktop\claude projs"
git clone "sem mapper" "sem-mapper-clean"
cd "sem-mapper-clean"
git filter-repo --invert-paths `
  --path programmes/ce-ay2025/ `
  --path programmes/ce-ay2025.json `
  --path catalogue/ce-ay2025.catalogue.json `
  --path docs/phase1-extracted-modules.md `
  --path scripts/extract-xlsx.py
```

Every commit gets a new id from the first affected commit on.

## Step 3 (optional): replace the real codes and titles in older tests

`--replace-text` rewrites matching text in every file of every commit. The rules below turn the real module codes into the synthetic ones the tests now use (`SC`→`QA`, `MH`→`QB`, `EG`→`QC`; for `CC`, `ML` and `HW` the second digit becomes 9). Save them as `expressions.txt` next to the clone:

```text
regex:\bSC(\d{4}[A-Z]?)\b==>QA\1
regex:\bMH(\d{4}[A-Z]?)\b==>QB\1
regex:\bEG(\d{4}[A-Z]?)\b==>QC\1
regex:\b(CC|ML|HW)(\d)\d(\d\d)\b==>\1\g<2>9\3
```

(`\g<2>` keeps the first digit, the 9 replaces the second, and `\3` keeps the last two. If your version of `git-filter-repo` reads the replacement differently, write the last rule as three rules, one per prefix.)

Real module titles do not follow a pattern, so make one literal rule per catalogue title from your local copy. The title rules must come **first**: each becomes `Module <real code>`, and the code rules above then turn that code into the synthetic one. Save the code rules above as `expressions.txt` next to the clone, then:

```powershell
$cat = Get-Content "..\sem mapper\fixtures-local\ce-ay2025\catalogue.json" -Raw | ConvertFrom-Json
$titles = $cat.modules | Sort-Object { $_.title.Length } -Descending | ForEach-Object { "literal:$($_.title)==>Module $($_.code)" }
$all = @($titles) + (Get-Content ..\expressions.txt)
[IO.File]::WriteAllLines("$PWD\..\all-expressions.txt", $all)
git filter-repo --replace-text ..\all-expressions.txt
```

Literal rules match the exact capitalisation, so a title printed in capitals in an old transcript sample is not covered; check with the `git grep` in step 5 and add rules for anything left. The tool that produced the synthetic data is not in the repository, so the titles in old tests may not match the synthetic ones exactly; that does not matter for history.

## Step 4: put it back on GitHub

`git filter-repo` removes the `origin` remote on purpose. Re-add it, check, then replace the remote history:

```powershell
git remote add origin https://github.com/a-sideffect/sem-mapper.git
git log --oneline | Measure-Object -Line        # the same number of commits as before (25 + the new ones)
git push origin --force --all
git push origin --force --tags
```

Do this only after step 5 passes on the clean clone. Then:

- Tell GitHub to drop its cached copies. Old commit ids stay reachable by their address and through pull request refs until GitHub garbage-collects; contact GitHub support (Settings does not do this) and ask for a cache purge, or, if the repository has no forks, stars or issues you want to keep, delete and recreate it and push the clean history.
- Anyone who cloned or forked earlier still has the old data. Nothing here can undo that.
- In your working copy `sem mapper`, afterwards: `git fetch origin` then `git reset --hard origin/master`. Your git-ignored folders (`data/`, `fixtures-local/`, `tests-local/`) are untouched by that. Or simply keep working in `sem-mapper-clean` and move the ignored folders into it.

## Step 5: verify (in the clean clone, before pushing)

```powershell
# nothing left under the removed paths, in any commit
git log --all --oneline -- programmes/ catalogue/ docs/phase1-extracted-modules.md

# no real code left anywhere in history (needs step 3; without it this will list old tests)
git grep -nE "\b(SC|MH|EG)[0-9]{4}\b" (git rev-list --all)

# the repository still builds and passes
npm install
npm test
npm run build

# size dropped
git count-objects -vH
git reflog expire --expire=now --all
git gc --prune=now --aggressive
```

`npm test` in the clean clone runs only the committed tests (the local ones are not there), which is what anyone cloning the repository gets. To run the local ones too, copy `fixtures-local/` and `tests-local/` from `sem mapper` into the clone.

## If something goes wrong

The mirror from step 1 is the original: `git clone sem-mapper-backup.git sem-mapper-restored` gives you back every commit, and `git push --mirror` from it restores the remote.
