import { describe, expect, it } from 'vitest';
import { composeServices } from '../src/app/services/compose';
import { ProgrammeEditService } from '../src/app/services/ProgrammeEditService';
import { ProgrammeService } from '../src/app/services/ProgrammeService';
import { StaticCatalogueSource } from '../src/app/ports/CatalogueSource';
import { classify, honoursProblems, honoursRules, withHonours } from '../src/domain/honours';
import type { Programme, Settings } from '../src/domain/model';
import { activeContent, manualProgramme } from '../src/domain/programme';
import { createDefaultTemplateRegistry, type RequirementInstance } from '../src/domain/requirements';
import { ntuCcdsProfile } from '../src/infra/builtin/profiles';
import { MemoryRepository } from '../src/infra/memory/MemoryRepository';
import { CounterIdGenerator } from '../src/infra/system/system';
import { syntheticProgramme } from './helpers/syntheticProgramme';

const clock = { now: () => '2026-12-01T00:00:00.000Z' };
const defaults = { ...(ntuCcdsProfile.data.settingsDefaults as object), requirementOverrides: {} } as Settings;
const handMade = () => manualProgramme({ name: 'Made Up', cohort: 'AY2031', buckets: [{ label: 'Core', requiredAU: 6, kind: 'Core' }] }, defaults);
const registry = createDefaultTemplateRegistry();
const classes = [{ label: 'Second', minCGPA: 3 }, { label: 'First', minCGPA: 4 }, { label: 'Pass', minCGPA: 2 }];
const dist = { label: 'Top class', minCGPA: 4.5, moduleCode: 'zz4000', minGrade: 'B+' };

describe('setting the honours classes and the distinction in a programme\'s requirements', () => {
  it('adds the classes (highest first) to a programme that has none, and nothing else changes', () => {
    const base = handMade().requirements;
    const out = withHonours(base, { bands: classes });
    expect(out.slice(0, base.length)).toEqual(base);
    expect(out).toHaveLength(base.length + 1);
    const added = out[out.length - 1] as RequirementInstance;
    expect(added).toMatchObject({ id: 'honours-bands', template: 'honoursBand', label: 'Honours classes' });
    expect((added.params as { bands: unknown[] }).bands).toEqual([{ label: 'First', minCGPA: 4 }, { label: 'Second', minCGPA: 3 }, { label: 'Pass', minCGPA: 2 }]);
    expect(registry.validate(added)).toEqual([]);
  });

  it('changes an existing set of classes in place, keeping its id', () => {
    const base = syntheticProgramme.requirements;
    const id = base.find((r) => r.template === 'honoursBand')!.id;
    const out = withHonours(base, { bands: [{ label: 'Only', minCGPA: 1 }] });
    expect(out).toHaveLength(base.length);
    expect(out.find((r) => r.id === id)?.params).toEqual({ bands: [{ label: 'Only', minCGPA: 1 }] });
  });

  it('adds, changes and removes the distinction rule', () => {
    const base = handMade().requirements;
    const added = withHonours(base, { distinction: dist }).find((r) => r.template === 'distinction')!;
    expect(added).toMatchObject({ id: 'distinction', label: 'Top class', params: { minCGPA: 4.5, moduleCode: 'ZZ4000', minGrade: 'B+' } }); // the code is upper-cased
    expect(registry.validate(added)).toEqual([]);
    const withDist = syntheticProgramme.requirements;
    const changed = withHonours(withDist, { distinction: { ...dist, label: 'Renamed' } });
    expect(changed.filter((r) => r.template === 'distinction')).toHaveLength(1);
    expect(changed.find((r) => r.template === 'distinction')?.label).toBe('Renamed');
    const removed = withHonours(withDist, { distinction: null });
    expect(removed.some((r) => r.template === 'distinction')).toBe(false);
    expect(removed).toHaveLength(withDist.length - 1);
    // leaving the distinction out of the edit leaves it alone
    expect(withHonours(withDist, { bands: classes }).find((r) => r.template === 'distinction')).toEqual(withDist.find((r) => r.template === 'distinction'));
  });

  it('checks the form in words', () => {
    expect(honoursProblems({ bands: classes, distinction: dist })).toEqual([]);
    expect(honoursProblems({ bands: [] })).toEqual(['Add at least one class.']);
    expect(honoursProblems({ bands: [{ label: ' ', minCGPA: 3 }, { label: 'A', minCGPA: 9 }, { label: 'a', minCGPA: 1 }] })).toEqual([
      'Every class needs a name.',
      '"A" needs a minimum CGPA between 0 and 5.',
      'There are two classes called "a".',
    ]);
    expect(honoursProblems({ distinction: { label: '', minCGPA: Number.NaN, moduleCode: ' ', minGrade: 'Z' } })).toEqual([
      'Give the distinction a name.',
      'The distinction needs a minimum CGPA between 0 and 5.',
      'Name the module whose grade the distinction needs.',
      'Choose a letter grade for the module.',
    ]);
  });
});

describe('a hand-made programme gets classes and a distinction through the editor', () => {
  it('saves them as a new version that the honours rules and the classification read', async () => {
    const programmes = new ProgrammeService(new MemoryRepository(clock));
    const editor = new ProgrammeEditService(programmes, clock);
    const record = await editor.createManual({ name: 'Made Up', cohort: 'AY2031', buckets: [{ label: 'Core', requiredAU: 6, kind: 'Core' }] }, defaults);
    const before = activeContent(record)!.programme;
    expect(honoursRules(before, {})).toMatchObject({ bands: [], highestDistinction: null, distinctionName: 'Highest distinction' });

    const saved = await editor.saveEdit(record.id, { requirements: withHonours(before.requirements, { bands: classes, distinction: dist }) });
    expect(saved.versions).toHaveLength(2);
    const after = activeContent(saved)!.programme;
    const rules = honoursRules(after, {});
    expect(rules.bands.map((b) => b.label)).toEqual(['First', 'Second', 'Pass']);
    expect(rules).toMatchObject({ distinctionName: 'Top class', fypCode: 'ZZ4000', highestDistinction: { minCGPA: 4.5, minFypGrade: 'B+' } });
    // a CGPA of 4.2 is First; the top class needs 4.5 and the module grade
    expect(classify(4.2, rules.bands, rules.highestDistinction, null).band?.label).toBe('First');
    // the earlier version is still there to go back to
    expect(saved.versions.find((v) => v.number === 1)).toBeDefined();
  });

  it('the honours rule says what is missing before and after', async () => {
    const programme: Programme = handMade();
    const services = (p: Programme) => composeServices({ repo: new MemoryRepository(clock), catalogue: new StaticCatalogueSource('x', []), programme: p, clock, ids: new CounterIdGenerator() });
    const standing = async (p: Programme) => {
      const s = services(p);
      const cur = await s.planner.addTerm(null, 'Y1S1');
      const r = await s.audit.audit(cur.plan, (await s.settings.load()).effective);
      return r.results.find((x) => x.ruleId === 'honours-standing')!;
    };
    const none = await standing(programme);
    expect(none.severity).toBe('warn');
    expect(none.message).toBe('No honours bands are set, so no classification can be shown.');
    const set = await standing({ ...programme, requirements: withHonours(programme.requirements, { bands: classes }) });
    expect(set.severity).toBe('pass');
  });
});
