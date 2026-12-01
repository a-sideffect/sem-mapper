import { describe, expect, it } from 'vitest';
import type { BucketDef, ModuleDef, Programme } from '../src/domain/model';
import { emptyPlan } from '../src/domain/plan/edit';
import { placeholderKind, slotAccepts, slotFit, suggestForPlaceholder } from '../src/domain/plan/slotFit';
import { fillFromTemplate } from '../src/domain/plan/template';
import { syntheticCatalogueFile, syntheticProgramme as prog } from './helpers/syntheticProgramme';

const def = (code: string, over: Partial<ModuleDef> = {}): ModuleDef => ({
  code, title: `Module ${code}`, au: 3, type: 'MPE', bucketId: null, sheetType: null, level: Number(code[2]), offering: { s1: 'yes', s2: 'yes' }, prereq: { raw: '' }, mpeList: true, specialisations: [], source: 'mpe-list', ...over,
});
const withSlots = (slots: Programme['slots']): Programme => ({ ...prog, slots });
const flat = (bs: readonly BucketDef[]): BucketDef[] => bs.flatMap((b) => [b, ...flat(b.children ?? [])]);

describe('what kind of empty place a plan module is', () => {
  it('reads it from the plan alone: no code, then the type and the part', () => {
    expect(placeholderKind({ code: '', type: 'MPE' })).toBe('mpe');
    expect(placeholderKind({ code: ' ', type: 'BDE' })).toBe('bde');
    expect(placeholderKind({ code: '', type: 'ICC', part: 2 })).toBe('csl');
    expect(placeholderKind({ code: '', type: 'ICC' })).toBeNull(); // an ICC with no part is not a known place
    expect(placeholderKind({ code: '', type: 'Core' })).toBeNull();
    expect(placeholderKind({ code: 'QA4000', type: 'MPE' })).toBeNull(); // filled
  });
});

describe('does a module fit an empty place (from the programme\'s own places)', () => {
  it('an MPE place takes an MPE-list module whose level one of the places accepts', () => {
    expect(prog.slots.filter((s) => s.kind === 'mpe').length).toBeGreaterThan(0);
    expect(slotFit(prog, 'mpe', def('QA3500'))).toEqual({ fits: true, reason: '' });
    expect(slotFit(prog, 'mpe', def('QA4500'))).toEqual({ fits: true, reason: '' });
    const low = slotFit(prog, 'mpe', def('QA2500'));
    expect(low.fits).toBe(false);
    expect(low.reason).toBe('Its level (2) does not fit any MPE place (they take level 3 or 4).');
  });

  it('a module that is not an MPE does not fit an MPE place', () => {
    const core = slotFit(prog, 'mpe', def('QA4600', { type: 'Core', mpeList: false }));
    expect(core).toEqual({ fits: false, reason: 'It is not an MPE (it is not on an MPE list).' });
    // a hand-typed MPE that is not on a list still counts as an MPE by its type
    expect(slotFit(prog, 'mpe', def('QA4601', { mpeList: false })).fits).toBe(true);
  });

  it('follows code patterns the places carry (any programme can set them)', () => {
    const p = withSlots([{ id: 'E-1', kind: 'mpe', bucketId: 'mpe', au: 3, termSlot: 'Y3S1', codePatterns: ['ZZ4xxx'] }]);
    expect(slotFit(p, 'mpe', def('ZZ4001')).fits).toBe(true);
    const no = slotFit(p, 'mpe', def('ZZ3001'));
    expect(no).toEqual({ fits: false, reason: 'It does not match what the MPE places take (ZZ4xxx).' });
    expect(slotAccepts(p.slots[0]!, def('ZZ3001'))).toBe(false);
  });

  it('a programme with no MPE places takes any MPE; a place with no limits takes anything', () => {
    expect(slotFit(withSlots([]), 'mpe', def('QA1001')).fits).toBe(true);
    expect(slotAccepts({ id: 'x', kind: 'mpe', bucketId: 'mpe', au: 3, termSlot: 'Y1S1' }, def('QA1001'))).toBe(true);
  });

  it('a BDE place refuses Core and ICC modules and takes the rest', () => {
    expect(slotFit(prog, 'bde', def('QA1001', { type: 'Core', mpeList: false })).fits).toBe(false);
    expect(slotFit(prog, 'bde', def('QB1001', { type: 'ICC', mpeList: false })).reason).toContain('ICC module');
    expect(slotFit(prog, 'bde', def('QC1001', { type: 'BDE', mpeList: false })).fits).toBe(true);
    expect(slotFit(prog, 'bde', def('QC1002', { type: 'General', mpeList: false })).fits).toBe(true);
  });

  it('a CSL place takes only a module counted in the programme\'s CSL part', () => {
    const cslBucket = flat(prog.buckets).find((b) => /serve/i.test(b.label))?.id as string;
    expect(cslBucket).toBeDefined();
    expect(slotFit(prog, 'csl', def('QD0001', { type: 'ICC', mpeList: false, bucketId: cslBucket })).fits).toBe(true);
    expect(slotFit(prog, 'csl', def('QD0002', { type: 'ICC', mpeList: false, bucketId: 'core' })).fits).toBe(false);
    const none = { ...prog, requirements: prog.requirements.filter((r) => r.template !== 'termConstraint') };
    expect(slotFit(none, 'csl', def('QD0003')).reason).toBe('The programme has no such module to pick.');
  });
});

describe('suggestions for an empty place', () => {
  const cat = syntheticCatalogueFile.modules;
  it('lists modules that fit, not already in the plan, in code order, up to the limit', () => {
    const all = suggestForPlaceholder(prog, 'mpe', cat, new Set(), 100);
    expect(all.length).toBeGreaterThan(3);
    expect(all.every((m) => slotFit(prog, 'mpe', m).fits)).toBe(true);
    expect(all.map((m) => m.code)).toEqual([...all.map((m) => m.code)].sort());
    const first = all[0]!.code;
    expect(suggestForPlaceholder(prog, 'mpe', cat, new Set([first]), 100).map((m) => m.code)).not.toContain(first);
    expect(suggestForPlaceholder(prog, 'mpe', cat, new Set(), 2)).toHaveLength(2);
  });

  it('is empty when nothing fits (a BDE place in a catalogue that has none)', () => {
    expect(suggestForPlaceholder(prog, 'bde', cat.filter((m) => m.type === 'Core'), new Set(), 8)).toEqual([]);
  });
});

describe('empty places made from the schedule take their names from the programme', () => {
  const nextId = (() => { let n = 0; return (p: string) => `${p}-${++n}`; })();
  const cat = new Map(syntheticCatalogueFile.modules.map((m) => [m.code, m] as const));
  const relabel = (bs: BucketDef[], id: string, label: string): BucketDef[] => bs.map((b) => (b.id === id ? { ...b, label } : { ...b, ...(b.children ? { children: relabel(b.children, id, label) } : {}) }));

  it('the community-module places are named after the programme\'s own bucket, and typed by its type table', () => {
    const cslId = (prog.requirements.find((r) => r.template === 'termConstraint' && (r.params as { kind?: string }).kind === 'consecutive-parts')?.params as { bucket: string }).bucket;
    const renamed: Programme = { ...prog, buckets: relabel(prog.buckets, cslId, 'Service Learning') };
    const csl = fillFromTemplate(emptyPlan('main', renamed.id), renamed, cat, {}, nextId).plan.terms.flatMap((t) => t.modules).filter((m) => m.part !== undefined && m.code === '');
    expect(csl.length).toBe(2);
    expect(csl.map((m) => m.title)).toEqual(['Service Learning, part 1', 'Service Learning, part 2']);
    expect(csl.every((m) => m.gradingType === 'pass-fail' && m.type === 'ICC')).toBe(true);
    expect(csl.map((m) => placeholderKind(m))).toEqual(['csl', 'csl']);
  });

  it('MPE and BDE places are recognised as empty places', () => {
    const mods = fillFromTemplate(emptyPlan('main', prog.id), prog, cat, {}, nextId).plan.terms.flatMap((t) => t.modules).filter((m) => m.code === '');
    const kinds = mods.map((m) => placeholderKind(m));
    expect(kinds.filter((k) => k === 'mpe').length).toBe(prog.slots.filter((s) => s.kind === 'mpe').length);
    expect(kinds.filter((k) => k === 'bde').length).toBe(prog.slots.filter((s) => s.kind === 'bde').length);
    expect(kinds.every((k) => k !== null)).toBe(true);
  });
});
