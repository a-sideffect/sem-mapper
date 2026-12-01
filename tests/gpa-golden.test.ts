import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { migrateGpaMapperExport } from '../src/app/import/gpaMapperMigration';
import { parseTranscriptText, pdfPagesToText } from '../src/app/import/transcriptParser';
import {
  analyseRetakes,
  classifyEstimate,
  cumulativeCGPA,
  fgoUsage,
  gpaSeries,
  optimizeFgo,
  overallStats,
  requiredAverage,
  statsForTerms,
  termGPA,
} from '../src/domain/gpa';
import { syntheticProgramme } from './helpers/syntheticProgramme';
import type { Plan } from '../src/domain/model';

/**
 * GOLDEN TESTS. The expected values in tests/golden/*.json were produced by running the OLD gpa mapper code
 * (scripts/gen-golden.mjs). The new code must give the same results for the same input. Numbers are compared
 * exactly (toBe), not approximately.
 *
 * Deliberate differences (covered by their own tests): retake handling of an earlier F or MC attempt, and the
 * completedAU figure for an F (never displayed by the old app). Golden datasets avoid both.
 */

const read = (f: string) => JSON.parse(fs.readFileSync(path.join(__dirname, 'golden', f), 'utf8')) as { cases: any[] };

interface OldModule { id: string; code: string; name: string; au: number; type: string; grade: string; isPlanned: boolean }
interface OldInput { semesters: { id: string; name: string; modules: OldModule[] }[]; targetCGPA: string; remainingAU: string }

function toPlan(input: OldInput): Plan {
  // Name semesters so each lands in its own slot in order; order is preserved.
  const semesters = input.semesters.map((s, i) => ({ ...s, name: `Year ${1 + Math.floor(i / 2)} Semester ${1 + (i % 2)}` }));
  const r = migrateGpaMapperExport({ ...input, semesters }, { planId: 'main', programmeId: 'sample-ay2025' });
  expect(r.warnings.filter((w) => w.code !== 'bad-estimator-value')).toEqual([]);
  expect(r.plan.terms.map((t) => t.id)).toEqual(input.semesters.map((s) => s.id));
  return r.plan;
}

const allowances = syntheticProgramme.defaults.fgo.allowances;

describe('golden: CGPA / GPA / FGO / optimizer match the old gpa mapper app', () => {
  const { cases } = read('gpa-golden.json');
  expect(cases.length).toBeGreaterThanOrEqual(90);

  for (const c of cases) {
    it(c.name, () => {
      const plan = toPlan(c.input);
      const terms = plan.terms;
      const exp = c.expected;

      // overall
      const overall = overallStats(terms);
      expect(overall.points).toBe(exp.overall.points);
      expect(overall.au).toBe(exp.overall.au);

      // per term: GPA, CGPA at that point, stats, retake tags
      const retakeIds = analyseRetakes(terms).retakeIds;
      terms.forEach((t, i) => {
        const et = exp.terms[i];
        expect(termGPA(t)).toBe(et.gpa);
        expect(cumulativeCGPA(terms, i)).toBe(et.cgpa);
        const s = statsForTerms([t]);
        expect(s.points).toBe(et.stats.points);
        expect(s.au).toBe(et.stats.au);
        expect(t.modules.map((m) => retakeIds.has(m.id))).toEqual(et.retakeFlags);
      });

      // chart series: old chart rounded to 2 decimals
      const series = gpaSeries(terms);
      series.forEach((p, i) => {
        const et = exp.terms[i];
        expect(p.gpa).toBe(et.gpa === null ? null : Number(et.gpa.toFixed(2)));
        expect(p.cgpa).toBe(et.cgpa === null ? null : Number(et.cgpa.toFixed(2)));
      });

      // FGO usage per allowance
      const usage = fgoUsage(terms, allowances);
      expect(usage.map((u) => u.usedAU)).toEqual([exp.fgo.b1, exp.fgo.b2]);

      // target estimator
      const required = requiredAverage(overall, plan.gpa.targetCGPA, plan.gpa.remainingAU);
      expect(required).toBe(exp.required);

      // optimizer: same CGPAs, same modules chosen, in the same order
      const opt = optimizeFgo(terms, allowances);
      expect(opt.currentCGPA).toBe(exp.optimizer.currentCGPA);
      expect(opt.optimizedCGPA).toBe(exp.optimizer.optimizedCGPA);
      const shape = (list: { moduleId: string; code: string; title: string; au: number; grade: string; type: string; termLabel: string }[]) =>
        list.map((x) => [x.moduleId, x.code, x.au, x.grade, x.type]);
      // (the migration trims whitespace around codes; the old app kept it)
      const oldShape = (list: any[]) => list.map((x) => [x.modId, x.code.trim(), x.au, x.grade, x.type]);
      expect(shape(opt.allowances[0]!.suggestions)).toEqual(oldShape(exp.optimizer.bucket1));
      expect(shape(opt.allowances[1]!.suggestions)).toEqual(oldShape(exp.optimizer.bucket2));
      expect(opt.allowances[0]!.usedAU).toBe(exp.optimizer.bucket1Used);
      expect(opt.allowances[1]!.usedAU).toBe(exp.optimizer.bucket2Used);
      // the semester each suggestion came from is reported with the term's label
      const labelById = new Map(terms.map((t) => [t.id, t.label]));
      for (const s of opt.suggestions) expect(s.termLabel).toBe(labelById.get(s.termId));
    });
  }
});

describe('golden: the fixtures exercise the interesting behaviour (guard against a vacuous pass)', () => {
  const { cases } = read('gpa-golden.json');
  const count = (f: (c: any) => boolean) => cases.filter(f).length;
  it('has optimizer suggestions in both allowances, FGO usage, retake tags and estimates', () => {
    expect(count((c) => c.expected.optimizer.bucket1.length > 0)).toBeGreaterThanOrEqual(15);
    expect(count((c) => c.expected.optimizer.bucket2.length > 0)).toBeGreaterThanOrEqual(10);
    expect(count((c) => c.expected.fgo.b1 > 0)).toBeGreaterThanOrEqual(10);
    expect(count((c) => c.expected.fgo.b2 > 0)).toBeGreaterThanOrEqual(10);
    expect(count((c) => c.expected.terms.some((t: any) => t.retakeFlags.some(Boolean)))).toBeGreaterThanOrEqual(5);
    expect(count((c) => c.expected.required !== null)).toBeGreaterThanOrEqual(20);
    expect(count((c) => c.expected.terms.some((t: any) => t.gpa === null))).toBeGreaterThanOrEqual(5);
    expect(count((c) => c.expected.fgo.b1 > 12 || c.expected.fgo.b2 > 12)).toBeGreaterThanOrEqual(1);
  });
});

describe('golden: target CGPA estimator', () => {
  const { cases } = read('estimator-golden.json');
  for (const c of cases) {
    it(c.name, () => {
      const plan = toPlan(c.input);
      const required = requiredAverage(overallStats(plan.terms), plan.gpa.targetCGPA, plan.gpa.remainingAU);
      expect(required).toBe(c.required);
      // The verdict shown to the student follows the old thresholds.
      const outcome = classifyEstimate(required);
      if (required === null) expect(outcome.kind).toBe('incomplete');
      else if (required > 5) expect(outcome.kind).toBe('impossible');
      else if (required <= 0) expect(outcome.kind).toBe('secured');
      else expect(outcome.kind).toBe('needed');
    });
  }
});

describe('golden: transcript parser', () => {
  const { cases } = read('transcript-golden.json');
  for (const c of cases) {
    it(c.name, () => {
      const groups = parseTranscriptText(c.text).map((g) => ({ label: g.label, rows: g.rows.map(({ id: _id, ...rest }) => rest) }));
      expect(groups).toEqual(c.expected);
    });
  }
});

describe('golden: PDF text reconstruction', () => {
  const { cases } = read('pdf-text-golden.json');
  for (const c of cases) {
    it(c.name, () => {
      expect(pdfPagesToText(c.pages)).toBe(c.expected);
    });
  }
});
