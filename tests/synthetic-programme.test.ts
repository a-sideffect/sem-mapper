import { describe, expect, it } from 'vitest';
import { MODULE_TYPES, type BucketDef, type ModuleDef } from '../src/domain/model';
import { ruleParams } from '../src/domain/requirements';
import { syntheticCatalogueFile as cat, syntheticProgramme as prog } from './helpers/syntheticProgramme';

// The synthetic programme the other tests are built on must itself be consistent, or they would pass for the wrong reasons.
const byCode = new Map<string, ModuleDef>(cat.modules.map((m) => [m.code, m]));
const leaves = (bs: readonly BucketDef[]): BucketDef[] => bs.flatMap((b) => (b.children ? leaves(b.children) : [b]));
const leafIds = new Set(leaves(prog.buckets).map((b) => b.id));

describe('the synthetic programme used by the tests', () => {
  it('has only invented module codes, each once', () => {
    expect(byCode.size).toBe(cat.modules.length);
    for (const m of cat.modules) expect(m.code).toMatch(/^[A-Z]{2}\d{4}[A-Z]?$/);
    expect(prog.name).toBe('Synthetic Engineering');
  });

  it('puts every module in an existing leaf bucket with a valid type', () => {
    for (const m of cat.modules) {
      expect(MODULE_TYPES).toContain(m.type);
      if (m.bucketId !== null) expect(leafIds, m.code).toContain(m.bucketId);
    }
    for (const t of Object.values(prog.typeMap)) {
      expect(MODULE_TYPES).toContain(t.type);
      expect(leafIds).toContain(t.bucketId);
    }
  });

  it('has a recommended schedule of catalogue modules that adds up to the programme total', () => {
    let sum = 0;
    for (const t of prog.template) {
      for (const i of t.items) {
        sum += i.au;
        if (i.kind === 'module') expect(byCode.has(i.code), i.code).toBe(true);
      }
    }
    expect(sum).toBe(prog.totalAU);
  });

  it('has bucket minimums that add up to the total, and a requirement for each', () => {
    expect(prog.buckets.reduce((s, b) => s + b.requiredAU, 0)).toBe(prog.totalAU);
    const ids = new Set(prog.requirements.map((r) => r.id));
    for (const id of ['total', 'bucket-core', 'bucket-mpe', 'bucket-bde', 'internship', 'fyp', 'honours-bands']) expect(ids.has(id), id).toBe(true);
    expect(ruleParams(prog, prog.defaults).award).toBeDefined();
  });

  it('lists specialisation modules that exist and are on the MPE list', () => {
    expect(prog.specialisations.length).toBe(5);
    for (const s of prog.specialisations) {
      expect(s.name).toMatch(/^Specialisation /);
      for (const c of s.moduleCodes) {
        const m = byCode.get(c);
        expect(m, c).toBeDefined();
        expect(m?.mpeList).toBe(true);
        expect(m?.specialisations).toContain(s.id);
      }
    }
  });
});
