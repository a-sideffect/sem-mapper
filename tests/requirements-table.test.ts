import { describe, expect, it } from 'vitest';
import { builtInCatalogueSource, builtInProgramme } from '../src/infra/builtin/ce2025';
import { emptyPlan } from '../src/domain/plan/edit';
import { fillFromTemplate } from '../src/domain/plan/template';
import { CounterIdGenerator } from '../src/infra/system/system';
import type { ModuleDef } from '../src/domain/model';

/**
 * The CE requirement table supplied by the student (sheet updated Oct 2026): AU per year of study and bucket.
 * QA1003 is Professional Series in this classification. The recommended schedule must add up to exactly this.
 */
const TABLE = {
  Y1: { core: 26, mpe: 0, common: 6, professional: 3, csl: 0, bde: 0, total: 35 },
  Y2: { core: 27, mpe: 0, common: 8, professional: 0, csl: 3, bde: 3, total: 41 },
  Y3: { core: 4, mpe: 6, common: 0, professional: 12, csl: 0, bde: 6, total: 28 },
  Y4: { core: 8, mpe: 12, common: 0, professional: 1, csl: 0, bde: 11, total: 32 },
} as const;

/**
 * The sheet puts the 3 CSL AU in part 1 (Y2S2). In v2 the AU count in part 2 (Y3S1) by default, a programme setting, so the Y2 and Y3
 * totals move by 3 AU. Year 2 is 38 and Year 3 is 31 under the default; the sheet's own figures come back with "counted in part 1".
 */
const TABLE_PART2 = {
  ...TABLE,
  Y2: { ...TABLE.Y2, csl: 0, total: 38 },
  Y3: { ...TABLE.Y3, csl: 3, total: 31 },
} as const;

describe('the recommended schedule matches the CE requirement table', () => {
  it.each([
    ['the default (CSL AU counted in part 2)', undefined, TABLE_PART2],
    ["the sheet's own setting (CSL AU counted in part 1)", { requirementOverrides: { csl: { countedInPart: 1 } } }, TABLE],
  ] as const)('adds up per year of study and per bucket, and in total: %s', async (_name, settings, expected) => {
    const catalogue = new Map<string, ModuleDef>((await builtInCatalogueSource().load()).map((m) => [m.code.toUpperCase(), m]));
    const ids = new CounterIdGenerator();
    const fill = fillFromTemplate(emptyPlan('main', builtInProgramme.id), builtInProgramme, catalogue, builtInProgramme.defaults.typeOverrides, (p) => ids.next(p), settings ?? {});

    const got: Record<string, Record<string, number>> = {};
    const add = (year: string, bucket: string, au: number) => {
      got[year] ??= { core: 0, mpe: 0, common: 0, professional: 0, csl: 0, bde: 0, total: 0 };
      got[year]![bucket] = (got[year]![bucket] ?? 0) + au;
      got[year]!.total = (got[year]!.total ?? 0) + au;
    };
    for (const term of fill.plan.terms) {
      const year = `Y${term.slot?.[1]}`;
      for (const m of term.modules) {
        if (m.type === 'Core') add(year, 'core', m.au);
        else if (m.type === 'MPE') add(year, 'mpe', m.au);
        else if (m.type === 'BDE') add(year, 'bde', m.au);
        else {
          const b = catalogue.get(m.code)?.bucketId;
          if (b === 'icc.common') add(year, 'common', m.au);
          else if (b === 'icc.professional') add(year, 'professional', m.au);
          else if (m.part !== undefined && m.code === '') add(year, 'csl', m.au); // CSL placeholder
          else throw new Error(`unclassified ICC module ${m.code}`);
        }
      }
    }
    expect(got).toEqual(expected);

    const sum = (k: string) => Object.values(got).reduce((a, y) => a + (y[k] ?? 0), 0);
    expect({ core: sum('core'), mpe: sum('mpe'), common: sum('common'), professional: sum('professional'), csl: sum('csl'), bde: sum('bde'), total: sum('total') }).toEqual({
      core: 65, mpe: 18, common: 14, professional: 16, csl: 3, bde: 20, total: 136,
    });
  });

  it('the programme data states the same bucket minimums', () => {
    const find = (id: string): number => {
      const walk = (bs: typeof builtInProgramme.buckets): number | undefined => {
        for (const b of bs) {
          if (b.id === id) return b.requiredAU;
          const inner = b.children ? walk(b.children) : undefined;
          if (inner !== undefined) return inner;
        }
        return undefined;
      };
      return walk(builtInProgramme.buckets) as number;
    };
    expect([find('core'), find('mpe'), find('icc.common'), find('icc.professional'), find('icc.csl'), find('bde'), builtInProgramme.totalAU]).toEqual([65, 18, 14, 16, 3, 20, 136]);
  });
});
