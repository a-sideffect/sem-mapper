import { describe, expect, it } from 'vitest';
import { builtInCatalogueFile as cat, builtInProgramme as prog } from '../src/infra/builtin/ce2025';
import { MODULE_TYPES, REGULAR_SLOTS, type BucketDef, type ModuleDef, type TemplateItem } from '../src/domain/model';
import { ruleParams } from '../src/domain/requirements';

// Expected values below are typed in by hand FROM THE SPREADSHEETS (AY2025_CE.xlsx summary table and TOTAL rows,
// AY25_CE_CSC_Specialisation.xlsx lists), independently of the extractor, so a wrong extraction fails here.

const byCode = new Map<string, ModuleDef>(cat.modules.map((m) => [m.code, m]));

function leafBuckets(buckets: BucketDef[]): BucketDef[] {
  return buckets.flatMap((b) => (b.children ? leafBuckets(b.children) : [b]));
}

function itemBucket(i: TemplateItem): string {
  if (i.kind === 'module') return (byCode.get(i.code) as ModuleDef).bucketId as string;
  if (i.kind === 'mpe-slot') return 'mpe';
  if (i.kind === 'bde-slot') return 'bde';
  return 'icc.csl';
}

describe('programme: bucket structure (sheet summary row TOTAL)', () => {
  it('has 136 AU: Core 65, MPE 18, ICC 33, BDE 20', () => {
    const req = Object.fromEntries(prog.buckets.map((b) => [b.id, b.requiredAU]));
    expect(req).toEqual({ core: 65, mpe: 18, icc: 33, bde: 20 });
    expect(prog.totalAU).toBe(136);
    expect(prog.buckets.reduce((s, b) => s + b.requiredAU, 0)).toBe(136);
  });

  it('splits ICC 33 into Common Core 14 + Professional Series 16 + CSL 3', () => {
    const icc = prog.buckets.find((b) => b.id === 'icc') as BucketDef;
    expect(Object.fromEntries((icc.children ?? []).map((c) => [c.id, c.requiredAU]))).toEqual({
      'icc.common': 14,
      'icc.professional': 16,
      'icc.csl': 3,
    });
  });

  it('maps every sheet type label to an existing leaf bucket and a valid module type', () => {
    const leaves = new Set(leafBuckets(prog.buckets).map((b) => b.id));
    for (const [label, m] of Object.entries(prog.typeMap)) {
      expect(leaves.has(m.bucketId), label).toBe(true);
      expect(MODULE_TYPES).toContain(m.type);
    }
    expect(Object.keys(prog.typeMap).sort()).toEqual(['BDE', 'CSL', 'C-Core', 'Core', 'MPE', 'P-Series'].sort());
  });
});

describe('programme: recommended schedule', () => {
  const termAU = (slot: string) =>
    prog.template.find((t) => t.slot === slot)?.items.reduce((s, i) => s + i.au, 0);

  it('lists the eight regular terms in order', () => {
    expect(prog.template.map((t) => t.slot)).toEqual([...REGULAR_SLOTS]);
  });

  it('matches the TOTAL row of every semester on the sheet', () => {
    expect(Object.fromEntries(REGULAR_SLOTS.map((s) => [s, termAU(s)]))).toEqual({
      Y1S1: 18, Y1S2: 17, Y2S1: 20, Y2S2: 21, Y3S1: 18, Y3S2: 10, Y4S1: 17, Y4S2: 15,
    });
  });

  it('matches the sheet summary table per year and bucket', () => {
    const expected: Record<number, Record<string, number>> = {
      1: { core: 26, mpe: 0, 'icc.common': 6, 'icc.professional': 3, 'icc.csl': 0, bde: 0 },
      2: { core: 27, mpe: 0, 'icc.common': 8, 'icc.professional': 0, 'icc.csl': 3, bde: 3 },
      3: { core: 4, mpe: 6, 'icc.common': 0, 'icc.professional': 12, 'icc.csl': 0, bde: 6 },
      4: { core: 8, mpe: 12, 'icc.common': 0, 'icc.professional': 1, 'icc.csl': 0, bde: 11 },
    };
    for (let y = 1; y <= 4; y++) {
      const got: Record<string, number> = { core: 0, mpe: 0, 'icc.common': 0, 'icc.professional': 0, 'icc.csl': 0, bde: 0 };
      for (const t of prog.template.filter((x) => x.slot.startsWith(`Y${y}`))) {
        for (const i of t.items) got[itemBucket(i)] = (got[itemBucket(i)] ?? 0) + i.au;
      }
      expect(got, `Year ${y}`).toEqual(expected[y]);
    }
  });

  it('sums to 136 AU and to each bucket requirement', () => {
    const totals: Record<string, number> = {};
    for (const t of prog.template) for (const i of t.items) totals[itemBucket(i)] = (totals[itemBucket(i)] ?? 0) + i.au;
    expect(totals).toEqual({ core: 65, mpe: 18, 'icc.common': 14, 'icc.professional': 16, 'icc.csl': 3, bde: 20 });
  });

  it('only references modules that exist, with matching AU (except multi-part modules)', () => {
    for (const t of prog.template) {
      for (const i of t.items) {
        if (i.kind !== 'module') continue;
        const m = byCode.get(i.code);
        expect(m, i.code).toBeDefined();
        if (!i.part) expect(m?.au, i.code).toBe(i.au);
      }
    }
  });

  it('has FYP in two 4-AU parts in Y4S1 and Y4S2 and the internship alone in Y3S2', () => {
    expect(byCode.get('QA4079')).toMatchObject({ au: 8, parts: 2 });
    expect(prog.special!.fyp.parts).toEqual([
      { slot: 'Y4S1', au: 4 },
      { slot: 'Y4S2', au: 4 },
    ]);
    expect(prog.special!.internship).toMatchObject({ code: 'QA3920', au: 10, graded: true, defaultSlot: 'Y3S2' });
    expect(prog.template.find((t) => t.slot === 'Y3S2')?.items).toEqual([{ kind: 'module', code: 'QA3920', au: 10 }]);
  });

  it('models CSL as 3 AU in part 1 and 0 AU in part 2', () => {
    expect(prog.special!.csl.parts).toEqual([{ part: 1, au: 3 }, { part: 2, au: 0 }]);
    const csl = prog.template.flatMap((t) => t.items.filter((i) => i.kind === 'csl').map((i) => [t.slot, i]));
    expect(csl).toEqual([
      ['Y2S2', { kind: 'csl', part: 1, au: 3 }],
      ['Y3S1', { kind: 'csl', part: 2, au: 0 }],
    ]);
  });
});

describe('programme: MPE rules data', () => {
  it('has six MPE slots: MPE-1/2 at level 3 or 4, MPE-3..6 at level 4', () => {
    expect(prog.mpe!.slots).toEqual([
      { id: 'MPE-1', allowedLevels: [3, 4] },
      { id: 'MPE-2', allowedLevels: [3, 4] },
      { id: 'MPE-3', allowedLevels: [4] },
      { id: 'MPE-4', allowedLevels: [4] },
      { id: 'MPE-5', allowedLevels: [4] },
      { id: 'MPE-6', allowedLevels: [4] },
    ]);
    const used = prog.template.flatMap((t) => t.items.flatMap((i) => (i.kind === 'mpe-slot' ? [i.slotId] : [])));
    expect(used.sort()).toEqual(prog.mpe!.slots.map((s) => s.id));
  });
});

describe('catalogue: modules', () => {
  it('has 30 curriculum modules and 46 MPE-list modules with unique codes', () => {
    expect(cat.modules.filter((m) => m.source === 'ce-curriculum')).toHaveLength(30);
    expect(cat.modules.filter((m) => m.source === 'mpe-list')).toHaveLength(46);
    expect(new Set(cat.modules.map((m) => m.code)).size).toBe(cat.modules.length);
  });

  it('gives every module well-formed fields', () => {
    for (const m of cat.modules) {
      expect(m.code, m.code).toMatch(/^[A-Z]{2}\d{4}$/);
      expect(m.title.trim(), m.code).toBe(m.title);
      expect(m.title.length, m.code).toBeGreaterThan(0);
      expect(m.au, m.code).toBeGreaterThan(0);
      expect(MODULE_TYPES).toContain(m.type);
      expect(m.level, m.code).toBe(Number(m.code[2]));
      for (const f of [m.offering.s1, m.offering.s2]) expect(['yes', 'no', 'tbc', 'unknown']).toContain(f);
      expect(m.prereq.raw, m.code).toBe(m.prereq.raw.replace(/\s+/g, ' ').trim());
    }
  });

  it('treats QA3102 as Core, not as an MPE (user decision)', () => {
    expect(byCode.get('QA3102')).toMatchObject({
      type: 'Core',
      bucketId: 'core',
      mpeList: false,
      specialisations: [],
      prereq: { raw: 'QA1004' },
      offering: { s1: 'yes', s2: 'yes' },
    });
  });

  it('does not model HW0901 / HW0902 (user decision)', () => {
    expect(byCode.has('HW0901')).toBe(false);
    expect(byCode.has('HW0902')).toBe(false);
  });

  it('marks exactly the five "Not offered" MPEs as offered in neither semester', () => {
    const none = cat.modules.filter((m) => m.offering.s1 === 'no' && m.offering.s2 === 'no').map((m) => m.code);
    expect(none.sort()).toEqual(['QA4014', 'QA4022', 'QA4054', 'QA4060', 'QA4242']);
  });

  it('records the offering of a few MPEs exactly as on the sheet', () => {
    expect(byCode.get('QA4002')?.offering).toEqual({ s1: 'yes', s2: 'no' });
    expect(byCode.get('QA4003')?.offering).toEqual({ s1: 'no', s2: 'yes' });
    expect(byCode.get('QA3000')?.offering).toEqual({ s1: 'yes', s2: 'yes' });
  });

  it('keeps prerequisite text verbatim (whitespace normalised only)', () => {
    expect(byCode.get('QA1004')?.prereq.raw).toBe('QA1003 (co-req)');
    expect(byCode.get('QA2002')?.prereq.raw).toBe('QA1003 OR QA1007');
    expect(byCode.get('QA3103')?.prereq.raw).toBe('TBC (Pending Approval)');
    expect(byCode.get('QA4000')?.prereq.raw).toBe('(QA1004 & QA1007 & QA2000) or (QA1007 & QB2500)');
    expect(byCode.get('QA3920')?.prereq.raw).toBe('Year 3 Standing & completed 4 semesters');
    expect(byCode.get('QA3271')?.prereq.raw).toBe(
      'QA2203 & QB1812 or QA2203 &QA1124 or QA1124 & QB4302 or QB1812 & QB4302',
    );
    expect(byCode.get('QA1003')?.prereq.raw).toBe('');
  });
});

describe('programme: specialisations', () => {
  const sizes = { ai: 8, security: 10, 'data-science': 10, hpc: 9, edge: 7 };

  it('has the five specialisations with the course counts on the sheet', () => {
    expect(Object.fromEntries(prog.specialisations.map((s) => [s.id, s.moduleCodes.length]))).toEqual(sizes);
  });

  it('agrees with the catalogue in both directions', () => {
    for (const s of prog.specialisations) {
      for (const code of s.moduleCodes) {
        expect(byCode.get(code)?.specialisations, `${code} in ${s.id}`).toContain(s.id);
      }
    }
    for (const m of cat.modules) {
      for (const sid of m.specialisations) {
        expect(prog.specialisations.find((s) => s.id === sid)?.moduleCodes, `${m.code} lists ${sid}`).toContain(m.code);
      }
    }
  });

  it('has the eight modules that appear in two lists', () => {
    const shared = cat.modules.filter((m) => m.specialisations.length > 1).map((m) => [m.code, [...m.specialisations].sort()]);
    expect(shared.sort()).toEqual(
      [
        ['QA3050', ['edge', 'hpc']],
        ['QA4000', ['ai', 'data-science']],
        ['QA4002', ['ai', 'data-science']],
        ['QA4015', ['edge', 'security']],
        ['QA4023', ['data-science', 'hpc']],
        ['QA4062', ['ai', 'hpc']],
        ['QA4064', ['edge', 'hpc']],
        ['QA4172', ['ai', 'edge']],
      ].sort(),
    );
  });

  it('has ten "Other MPEs" that belong to no specialisation', () => {
    const others = cat.modules.filter((m) => m.mpeList && m.specialisations.length === 0).map((m) => m.code);
    expect(others.sort()).toEqual(
      ['QA3030', 'QA3040', 'QA3060', 'QA3061', 'QA3270', 'QA3271', 'QA4040', 'QA4053', 'QA4060', 'QA4242'],
    );
  });
});

describe('programme: default settings', () => {
  const d = prog.defaults;
  it('carries the rule thresholds from the brief and the sheets', () => {
    expect(d.auCapPerTerm).toBe(24);
    expect(d.auCapPerSpecialTerm).toBeNull(); // blank on purpose: the student fills it in
    // MPE, specialisation and honours numbers are requirement parameters in v2, not settings
    const rp = ruleParams(prog, {});
    expect(rp.slotRule).toMatchObject({ bucketId: 'mpe', count: 6, levels: [{ pattern: 'QA4*', n: 4 }], spillTo: 'bde' });
    expect(rp.award).toMatchObject({ minCourses: 5, minAU: 15, maxAwards: 2, noDoubleCount: true, maxGenericTotal: 2, maxGenericPerList: 1, maxPassFailPerList: 2 });
    expect(d.fgo.allowances.map((a) => [a.id, a.types, a.capAU])).toEqual([
      ['fgo1', ['Core', 'MPE', 'ICC'], 12],
      ['fgo2', ['BDE', 'General'], 12],
    ]);
    expect(ruleParams(prog, {}).honours.distinction).toEqual({ minCGPA: 4.5, moduleCode: 'QA4079', minGrade: 'B+' });
    expect(d.backups.keep).toBe(10);
    expect(d.typeOverrides).toEqual({}); // the sheet (updated Oct 2026) is authoritative: QA1003 is Professional Series
  });

  it('leaves exchange eligibility blank (never invented)', () => {
    expect(d.exchange).toEqual({ minCGPA: null, minYearOfStudy: null, minAUCompleted: null });
    expect(d.theme).toBeNull();
  });

  it('ships the honours bands the student confirmed, highest first', () => {
    expect(ruleParams(prog, {}).honours.bands).toEqual([
      { label: 'Highest Distinction', minCGPA: 4.5 },
      { label: 'Distinction', minCGPA: 4.0 },
      { label: 'Merit', minCGPA: 3.5 },
      { label: 'Honours', minCGPA: 3.0 },
      { label: 'Pass', minCGPA: 2.0 },
    ]);
  });
});
