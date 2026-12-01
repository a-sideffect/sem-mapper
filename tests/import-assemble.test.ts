import { describe, expect, it } from 'vitest';
import { assembleProgramme, type Assembled, type ImportDraft, type ReviewDecisions } from '../src/domain/import';
import { buildDegreeAudit } from '../src/domain/audit';
import { emptyPlan } from '../src/domain/plan/edit';
import { fillFromTemplate } from '../src/domain/plan/template';
import { orderTerms } from '../src/domain/plan/termOrder';
import { createDefaultTemplateRegistry, ruleParams } from '../src/domain/requirements';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';
import { CounterIdGenerator } from '../src/infra/system/system';
import { listDrafts, scheduleDrafts } from './helpers/draftsOf';

// Made-up programme "Test Engineering" AY2030 (see helpers/curriculumSheet.ts). No real file is used here.

const assemble = (drafts: ImportDraft[], decisions?: ReviewDecisions, accepted?: ReadonlySet<string> | null): Assembled =>
  assembleProgramme({ drafts, profile: ntuCcdsProfile, ...(decisions ? { decisions } : {}), ...(accepted !== undefined ? { accepted } : {}) });
const full = async (decisions?: ReviewDecisions) => assemble([...(await scheduleDrafts()), ...(await listDrafts())], decisions);
const reqs = (a: Assembled) => new Map((a.programme?.requirements ?? []).map((r) => [r.id, r.params as Record<string, unknown>]));

describe('assembling a programme from drafts', () => {
  it('names it from its code and cohort and records where it came from', async () => {
    const a = await full();
    expect(a.problems).toEqual([]);
    expect(a.programme).toMatchObject({ id: 'te-ay2030', name: 'Test Engineering', cohort: 'AY2030', catalogueId: 'te-ay2030', totalAU: 37, schemaVersion: 2 });
    expect(a.programme?.source).toEqual({ files: ['schedule.xlsx', 'lists.xlsx'], lastUpdated: '05 Oct 2026' });
  });

  it('builds the bucket tree with the minimums from the summary', async () => {
    const a = await full();
    expect(a.programme?.buckets).toEqual([
      { id: 'core', label: 'Core', requiredAU: 17 },
      { id: 'mpe', label: 'MPE', requiredAU: 6 },
      { id: 'icc', label: 'ICC', requiredAU: 8, children: [{ id: 'icc.common', label: 'Common - Core', requiredAU: 2 }, { id: 'icc.professional', label: 'Professional Series', requiredAU: 3 }, { id: 'icc.csl', label: 'Care, Serve, Learn', requiredAU: 3 }] },
      { id: 'bde', label: 'BDE', requiredAU: 6 },
    ]);
  });

  it('builds the recommended schedule, with slots in place of placeholder rows, and leaves conditional rows out', async () => {
    const a = await full();
    const t = (slot: string) => a.programme?.template.find((x) => x.slot === slot)?.items;
    expect(t('Y1S1')).toEqual([
      { kind: 'module', code: 'AA1001', au: 4 },
      { kind: 'module', code: 'AA1002', au: 3 },
      { kind: 'module', code: 'ZZ0001', au: 2 },
      { kind: 'module', code: 'ZZ0002', au: 3 },
    ]); // HW9901 is conditional: not in the schedule
    expect(t('Y1S2')?.slice(2)).toEqual([{ kind: 'bde-slot', au: 3 }, { kind: 'csl', part: 1, au: 3 }]);
    expect(t('Y2S1')).toEqual([{ kind: 'module', code: 'AA2001', au: 4 }, { kind: 'mpe-slot', slotId: 'MPE-1', au: 3 }, { kind: 'csl', part: 2, au: 0 }]);
    expect(a.programme?.template.map((x) => x.slot)).toEqual(['Y1S1', 'Y1S2', 'Y2S1', 'Y2S2']);
  });

  it('defines slots as data, with the levels their code patterns allow', async () => {
    const slots = (await full()).programme?.slots ?? [];
    expect(slots.find((s) => s.id === 'MPE-1')).toMatchObject({ kind: 'mpe', bucketId: 'mpe', au: 3, termSlot: 'Y2S1', allowedLevels: [3, 4], codePatterns: ['XX3xxx', 'XX4xxx'], remark: 'Refer to MPE listing' });
    expect(slots.find((s) => s.id === 'MPE-2')).toMatchObject({ allowedLevels: [4], codePatterns: ['XX4xxx'] });
    expect(slots.filter((s) => s.kind === 'bde').map((s) => s.id)).toEqual(['BDE-1', 'BDE-2']);
    expect(slots.filter((s) => s.kind === 'csl').map((s) => [s.id, s.part, s.au, s.bucketId])).toEqual([['CSL-1', 1, 3, 'icc.csl'], ['CSL-2', 2, 0, 'icc.csl']]);
  });

  it('makes a catalogue of the schedule modules and the list modules, with offerings, levels and prerequisites', async () => {
    const a = await full();
    const by = (c: string) => a.modules.find((m) => m.code === c);
    expect(by('AA1001')).toMatchObject({ title: 'Intro to Testing', au: 4, type: 'Core', bucketId: 'core', sheetType: 'Core', level: 1, source: 'schedule', prereq: { raw: '' }, mpeList: false, offering: { s1: 'unknown', s2: 'unknown' } });
    expect(by('AA1003')?.prereq.raw).toBe('AA1001 & AA1002');
    expect(by('AA3000')).toMatchObject({ type: 'MPE', bucketId: 'mpe', level: 3, source: 'mpe-list', mpeList: true, specialisations: ['alpha-systems'], offering: { s1: 'yes', s2: 'yes' } });
    expect(by('AA4002')?.offering).toEqual({ s1: 'no', s2: 'yes' });
    expect(by('AA4004')?.offering).toEqual({ s1: 'tbc', s2: 'tbc' });
    expect(by('BB3000')).toMatchObject({ specialisations: [], mpeList: true }); // "Other MPEs" is a list, not a specialisation
    expect(a.modules.some((m) => m.code === 'HW9901')).toBe(false);
  });

  it('the type table names every label seen, including slot labels', async () => {
    const m = (await full()).programme?.typeMap ?? {};
    expect(m.Core).toEqual({ type: 'Core', bucketId: 'core' });
    expect(m['C-Core']).toEqual({ type: 'ICC', bucketId: 'icc.common' });
    expect(m['P-Series']).toEqual({ type: 'ICC', bucketId: 'icc.professional' });
    expect(m['MPE-1']).toEqual({ type: 'MPE', bucketId: 'mpe' });
    expect(m.CSL).toEqual({ type: 'ICC', bucketId: 'icc.csl' });
  });

  it('lists the specialisations, but not the plain MPE list', async () => {
    const a = await full();
    expect(a.programme?.specialisations).toEqual([{ id: 'alpha-systems', name: 'Alpha Systems', moduleCodes: ['AA3000', 'AA4001', 'AA4002', 'AA4004', 'AA4005'] }]); // AA4003 is "only for TST": ignored here
  });
});

describe('requirements are suggestions with a reason', () => {
  it('reads minimums, MPE counts, level rule and CSL, internship and project from the tables', async () => {
    const a = await full();
    const r = reqs(a);
    expect(r.get('total')).toEqual({ bucket: '*', n: 37 });
    expect(r.get('bucket-core')).toEqual({ bucket: 'core', n: 17 });
    expect(r.get('bucket-icc.csl')).toEqual({ bucket: 'icc.csl', n: 3 });
    expect(r.get('mpe-count')).toEqual({ bucket: 'mpe', n: 2 });
    expect(r.get('mpe-level-xx4xxx')).toEqual({ bucket: 'mpe', codePattern: 'XX4xxx', n: 1 }); // 1 of the 2 places takes XX4xxx only
    expect(r.get('mpe-spill')).toEqual({ fromBucket: 'mpe', toBucket: 'bde', whenSatisfied: 'mpe-count' });
    expect(r.get('csl')).toMatchObject({ kind: 'consecutive-parts', bucket: 'icc.csl', partCount: 2, totalAU: 3, countedInPart: 2 });
    expect(r.has('internship')).toBe(false); // no module is titled as an internship in this sheet
  });

  it('finds the internship and the final project by title and gives their parts', async () => {
    const drafts = await scheduleDrafts({}, (c) => {
      c.C17 = 'Professional Internship (Graded)';
    });
    const a = assemble(drafts);
    expect(reqs(a).get('internship')).toMatchObject({ kind: 'exclusive-term', code: 'AA1001', requireLetterGrade: true });
  });

  it('says why each suggestion exists and which of your rules it comes from', async () => {
    const a = await full();
    const by = (id: string) => a.suggestions.find((s) => s.id === id);
    expect(by('bucket-core')).toMatchObject({ basis: 'document' });
    expect(by('specialisations')).toMatchObject({ basis: 'profile' });
    expect(by('specialisations')?.why).toContain('your rules');
    expect(by('specialisations')?.instance.params).toMatchObject({ minCourses: 5, minAU: 15, maxAwards: 2, noDoubleCount: true, countedBuckets: ['mpe', 'bde'] });
    expect(by('honours-bands')?.basis).toBe('profile');
    expect(by('mpe-spill')?.basis).toBe('profile');
  });

  it('only includes the suggestions that are accepted', async () => {
    const drafts = [...(await scheduleDrafts()), ...(await listDrafts())];
    const a = assemble(drafts, undefined, new Set(['total', 'bucket-core']));
    expect(a.programme?.requirements.map((r) => r.id)).toEqual(['total', 'bucket-core']);
    expect(a.suggestions.length).toBeGreaterThan(5); // all are still offered
  });

  it('every requirement is valid for its template', async () => {
    const reg = createDefaultTemplateRegistry();
    for (const r of (await full()).programme?.requirements ?? []) expect(reg.validate(r), r.id).toEqual([]);
  });

  it('turns alternatives ("35 / 36") into an alternativePaths requirement, one path each', async () => {
    const drafts = await scheduleDrafts({}, (c, at) => {
      const row = Number(at.summaryY1Core.replace(/\D/g, ''));
      c[`D${row + 1}`] = '6 / 7';
      c[`D${row + 2}`] = '6 / 7';
    });
    const a = assemble(drafts);
    const r = a.programme?.requirements.find((x) => x.id === 'bucket-mpe');
    expect(r?.template).toBe('alternativePaths');
    expect((r?.params as { paths: { label: string; requirements: { params: unknown }[] }[] }).paths.map((p) => [p.label, p.requirements[0]?.params])).toEqual([['6 AU', { bucket: 'mpe', n: 6 }], ['7 AU', { bucket: 'mpe', n: 7 }]]);
    expect(a.programme?.buckets.find((b) => b.id === 'mpe')?.requiredAU).toBe(6); // the lowest, for the progress bar
  });

  describe('a choice that the final year project explains (CSC: 135 AU with the project, 136 AU with 3 extra MPEs)', () => {
    const asProject = (c: Record<string, unknown>) => { c.C17 = 'Final Year Project'; };
    const fypAU = (): Promise<number> => scheduleDrafts({}, asProject).then((d) => {
      const item = assemble(d).programme?.template.flatMap((t) => t.items).find((i) => i.kind === 'module' && i.code === 'AA1001');
      return (item as { au: number }).au;
    });
    const choice = async (hi: number) => assemble(await scheduleDrafts({}, (c, at) => {
      asProject(c);
      const row = Number(at.summaryY1Core.replace(/\D/g, ''));
      c[`D${row + 1}`] = `6 / ${hi}`;
      c[`D${row + 2}`] = `6 / ${hi}`;
    }));
    const labels = (a: Assembled) => (a.programme?.requirements.find((x) => x.id === 'bucket-mpe')?.params as { paths: { label: string }[] }).paths.map((p) => p.label);

    it('names the two ways when the difference is exactly some extra MPE places against the project', async () => {
      const project = await fypAU();
      expect(project).toBeLessThan(6);
      const a = await choice(6 + 6 - project); // two MPE places of 3 AU instead of the project
      expect(labels(a)).toEqual(['6 AU, with the final year project', `${12 - project} AU, with 2 extra MPEs instead`]);
      const why = a.suggestions.find((x) => x.id === 'bucket-mpe')?.why ?? '';
      expect(why).toContain(`final year project (${project} AU) against 2 extra MPEs (6 AU)`);
    });

    it('leaves the ways named by their AU when the numbers do not say what differs', async () => {
      const project = await fypAU();
      expect(labels(await choice(6 + 6 - project + 1))).toEqual(['6 AU', `${13 - project} AU`]);
      // and with no final year project in the schedule at all
      expect(labels(assemble(await scheduleDrafts({}, (c, at) => {
        const row = Number(at.summaryY1Core.replace(/\D/g, ''));
        c[`D${row + 1}`] = '6 / 7';
        c[`D${row + 2}`] = '6 / 7';
      })))).toEqual(['6 AU', '7 AU']);
    });

    it('does not propose moving extra MPEs to BDE when the MPE minimum is a choice, and does otherwise', async () => {
      const spill = (a: Assembled) => a.suggestions.some((x) => x.id === 'mpe-spill');
      expect(spill(await choice(12 - (await fypAU())))).toBe(false);
      expect(spill(assemble(await scheduleDrafts()))).toBe(true);
    });
  });
});

describe('what needs the student\'s decision', () => {
  it('asks about each "-" AU, with a default', async () => {
    const a = await full();
    const dash = a.items.filter((i) => i.kind === 'dash');
    expect(dash.map((i) => i.chosen)).toEqual(['conditional', 'zero']);
    expect(dash[0]?.at?.where).toMatch(/^U30_TE!B\d+$/);
    expect(dash[0]?.options.map((o) => o.value)).toEqual(['conditional', 'zero', 'skip']);
  });

  it('applies the student\'s choice for a "-" AU', async () => {
    const base = await full();
    const key = base.items.find((i) => i.kind === 'dash')?.at?.where as string;
    const zero = assemble([...(await scheduleDrafts()), ...(await listDrafts())], { dash: { [key]: 'zero' } });
    expect(zero.programme?.template[0]?.items).toContainEqual({ kind: 'module', code: 'HW9901', au: 0 });
    expect(zero.modules.find((m) => m.code === 'HW9901')?.au).toBe(0);
    const csl = base.items.filter((i) => i.kind === 'dash')[1]?.at?.where as string;
    const skip = assemble([...(await scheduleDrafts()), ...(await listDrafts())], { dash: { [csl]: 'skip' } });
    expect(skip.programme?.slots.some((s) => s.id === 'CSL-2')).toBe(false);
  });

  it('asks whether an "(Only for X)" list entry applies, and ignores it unless the programme is X', async () => {
    const a = await full();
    expect(a.items.find((i) => i.kind === 'restriction')).toMatchObject({ chosen: 'ignore' });
    expect(a.modules.some((m) => m.code === 'AA4003')).toBe(false);
    expect(a.programme?.specialisations[0]?.moduleCodes).not.toContain('AA4003');
    const applied = await full({ restriction: { AA4003: 'apply' } });
    expect(applied.modules.some((m) => m.code === 'AA4003')).toBe(true);
    // the restricted programme itself gets it by default
    const tst = await scheduleDrafts({ name: 'U30_TST' });
    const forTst = assemble([...tst, ...(await listDrafts())]);
    expect(forTst.items.find((i) => i.kind === 'restriction')?.chosen).toBe('apply');
    expect(forTst.modules.find((m) => m.code === 'AA4003')?.prereq.raw).toBe('AA3000'); // the note is lifted out of the prerequisite
  });

  it('an ignored list entry still gives the schedule\'s own module its offering', async () => {
    const drafts = await scheduleDrafts({}, (c) => {
      for (const k of Object.keys(c)) if (c[k] === 'AA1001') c[k] = 'AA4003'; // the schedule has the module the list marks "only for TST"
    });
    const a = assemble([...drafts, ...(await listDrafts())]);
    const m = a.modules.find((x) => x.code === 'AA4003');
    expect(m).toMatchObject({ source: 'schedule', mpeList: false, offering: { s1: 'no', s2: 'no' } });
  });

  it('asks which part of CSL carries the AU, and uses the programme setting (part 2) by default', async () => {
    const a = await full();
    expect(a.items.find((i) => i.kind === 'csl-part')).toMatchObject({ chosen: '2' });
    expect(a.items.find((i) => i.kind === 'csl-part')?.message).toContain('part 1');
    const one = await full({ cslCountedInPart: 1 });
    expect(reqs(one).get('csl')).toMatchObject({ countedInPart: 1 });
    expect(one.items.find((i) => i.kind === 'csl-part')?.message).toContain('as your programme setting does');
  });

  it('asks about a type the profile does not know, and uses the answer', async () => {
    const drafts = await scheduleDrafts({}, (c) => {
      const k = Object.keys(c).find((a) => c[a] === 'Core' && Number(a.replace(/\D/g, '')) > 16);
      if (k) c[k] = 'Mystery';
    });
    const a = assemble(drafts);
    expect(a.items.find((i) => i.kind === 'unknown-type')).toMatchObject({ id: 'unknown-type:Mystery', chosen: '' });
    expect(a.modules.find((m) => m.sheetType === 'Mystery')?.type).toBe('General');
    const decided = assemble(drafts, { types: { Mystery: { type: 'Core', bucketId: 'core' } } });
    expect(decided.modules.find((m) => m.sheetType === 'Mystery')).toMatchObject({ type: 'Core', bucketId: 'core' });
    expect(decided.programme?.typeMap.Mystery).toEqual({ type: 'Core', bucketId: 'core' });
  });
});

describe('when there is nothing to build from', () => {
  it('says so for a file with no schedule', async () => {
    const a = assemble(await listDrafts());
    expect(a.programme).toBeNull();
    expect(a.problems[0]).toContain('recommended schedule');
  });

  it('says so when the cohort or the name cannot be found', async () => {
    const noCohort = assemble(await scheduleDrafts({ cohort: 'NOTES', name: 'Plan' }));
    expect(noCohort.programme).toBeNull();
    expect(noCohort.problems.join(' ')).toContain('cohort');
  });
});

describe('the assembled programme runs the planner and the audit', () => {
  it('fills the recommended schedule and the audit finds every bucket minimum met', async () => {
    const a = await full();
    const programme = a.programme!;
    const catalogue = new Map(a.modules.map((m) => [m.code, m]));
    const ids = new CounterIdGenerator();
    const fill = fillFromTemplate(emptyPlan('main', programme.id), programme, catalogue, {}, (p) => ids.next(p));
    expect(fill.plan.terms.map((t) => t.slot)).toEqual(['Y1S1', 'Y1S2', 'Y2S1', 'Y2S2']);
    const audit = buildDegreeAudit({ plan: fill.plan, terms: orderTerms(fill.plan.terms), catalogue, programme, settings: programme.defaults });
    expect(audit.totalRequired).toBe(37);
    expect(audit.unmet.filter((u) => u.hard)).toEqual([]);
    expect(audit.buckets.map((b) => [b.id, b.required, b.planned])).toEqual([['core', 17, 17], ['mpe', 6, 6], ['icc', 8, 8], ['bde', 6, 6]]);
    expect(audit.rules.slotRule).toMatchObject({ bucketId: 'mpe', count: 2, levels: [{ pattern: 'XX4xxx', n: 1 }], spillTo: 'bde' });
    expect(ruleParams(programme, programme.defaults).csl).toMatchObject({ countedInPart: 2 });
    // CSL: the AU are in part 2 under the default setting
    expect(fill.plan.terms.flatMap((t) => t.modules).filter((m) => m.part !== undefined).map((m) => [m.part, m.au])).toEqual([[1, 0], [2, 3]]);
  });
});
