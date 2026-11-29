import type { ExchangeInfo } from '../exchange/effective';
import type { BucketDef, ModuleDef, Programme, Term } from '../model';
import { levelOfCode } from '../plan/moduleInput';
import { selectCountable, type CountState, type IgnoredModule } from './courses';

/** How a module came to be in its bucket. */
export type AssignHow =
  | 'override' // the student chose it
  | 'type' // from the module's own category
  | 'catalogue' // ICC sub-bucket from the catalogue
  | 'mpe-slot' // fills an MPE slot
  | 'mpe-spill' // an extra MPE counted as BDE because all MPE slots are filled
  | 'unplaced-mpe' // an MPE that cannot fill any slot yet
  | 'icc-unspecified' // ICC with no known sub-bucket
  | 'general'; // category General: an unrestricted elective, counted as BDE

export interface AssignedModule {
  moduleId: string;
  code: string;
  title: string;
  au: number;
  termId: string;
  termLabel: string;
  state: CountState;
  /** A leaf bucket id, 'icc' when the ICC sub-bucket is unknown, or null when the module counts toward no bucket (an MPE that cannot fill a slot yet). */
  bucketId: string | null;
  how: AssignHow;
  /** One line explaining the placement. */
  note: string;
  overridden: boolean;
  /** MPE slot it fills, if any. */
  mpeSlot: string | null;
  level: number | null;
  /** Specialisations whose list includes this module (from the catalogue). */
  specialisations: string[];
  /** True for an empty placeholder slot (blank code). */
  placeholder: boolean;
  /** The module's own category, as chosen. */
  type: string;
  /** Set when the module is an approved exchange host module. */
  exchange?: { mappingId: string; generic: boolean; wildcard: boolean };
}

export interface MpeSlotState {
  slotId: string;
  allowedLevels: number[];
  occupant: { moduleId: string; code: string; title: string; au: number; state: CountState; placeholder: boolean } | null;
}

export interface Assignment {
  modules: AssignedModule[];
  ignored: IgnoredModule[];
  mpeSlots: MpeSlotState[];
  /** All MPE slots are filled by real courses (placeholders do not count). Extras may then count as BDE. */
  mpeMet: boolean;
}

export interface AssignInput {
  /** Terms in schedule order. */
  terms: readonly Term[];
  catalogue: ReadonlyMap<string, ModuleDef>;
  programme: Programme;
  /** planModuleId to leaf bucket id, chosen by the student. */
  bucketOverrides: Readonly<Record<string, string>>;
  /** Approved exchange host modules among `terms`, by module id (see withExchangeModules). */
  exchange?: ReadonlyMap<string, ExchangeInfo>;
}

/** Leaf bucket ids of the programme (buckets with no children). */
export function leafBucketIds(buckets: readonly BucketDef[]): string[] {
  return buckets.flatMap((b) => (b.children && b.children.length > 0 ? leafBucketIds(b.children) : [b.id]));
}

const levelOf = (code: string, def: ModuleDef | undefined): number | null => def?.level ?? levelOfCode(code);

/**
 * Puts every counted module in a bucket.
 *  1. A bucket the student chose for a module always wins.
 *  2. Otherwise by the module's own category: Core, BDE, MPE, ICC (sub-bucket from the catalogue; a module with a part number and no
 *     catalogue entry is CSL), General (an unrestricted elective) is BDE.
 *  3. MPEs fill the programme's MPE slots (MPE-1 and MPE-2 take level 3 or 4, the rest level 4). Earned courses take slots before
 *     planned ones, then term order. Empty MPE placeholders fill whatever slots are left.
 *  4. Extra MPEs spill into BDE, but only once every slot is filled by a real course. Until then they are "unplaced".
 */
export function assignBuckets(input: AssignInput): Assignment {
  const { terms, catalogue, programme } = input;
  const leaves = new Set(leafBucketIds(programme.buckets));
  const { counted, ignored } = selectCountable(terms);
  const slots: MpeSlotState[] = programme.mpe.slots.map((s) => ({ slotId: s.id, allowedLevels: s.allowedLevels, occupant: null }));

  const out: AssignedModule[] = [];
  const mpePool: { a: AssignedModule; level: number | null }[] = [];

  for (const c of counted) {
    const m = c.module;
    const code = m.code.trim().toUpperCase();
    const def = code ? catalogue.get(code) : undefined;
    const base: AssignedModule = {
      moduleId: m.id,
      code: m.code,
      title: m.title,
      au: m.au,
      termId: c.term.id,
      termLabel: c.term.label,
      state: c.state,
      bucketId: null,
      how: 'type',
      note: '',
      overridden: false,
      mpeSlot: null,
      level: levelOf(code, def),
      specialisations: def?.specialisations ?? [],
      placeholder: code === '' && !input.exchange?.has(m.id),
      type: m.type,
    };
    const ex = input.exchange?.get(m.id);
    if (ex) base.exchange = { mappingId: ex.mappingId, generic: ex.generic, wildcard: ex.wildcardMpe && code === '' };
    const forced = input.bucketOverrides[m.id];
    if (forced !== undefined && leaves.has(forced)) {
      base.overridden = true;
      base.how = 'override';
      if (forced === 'mpe') {
        base.note = 'You chose MPE for this module.';
        mpePool.push({ a: base, level: base.level });
      } else {
        base.bucketId = forced;
        base.note = `You chose ${forced} for this module.`;
      }
      out.push(base);
      continue;
    }
    switch (m.type) {
      case 'Core':
        base.bucketId = 'core';
        base.note = 'Core module.';
        break;
      case 'BDE':
        base.bucketId = 'bde';
        base.note = 'Broadening and deepening elective.';
        break;
      case 'MPE':
        mpePool.push({ a: base, level: base.level });
        break;
      case 'ICC': {
        const b = def?.bucketId;
        if (b && b.startsWith('icc.') && leaves.has(b)) {
          base.bucketId = b;
          base.how = 'catalogue';
          base.note = `Interdisciplinary Collaborative Core, ${b === 'icc.common' ? 'Common Core' : b === 'icc.professional' ? 'Professional Series' : 'Care, Serve, Learn'}.`;
        } else if (m.part !== undefined && !def) {
          base.bucketId = 'icc.csl';
          base.note = 'Care, Serve, Learn (a multi-part ICC module that is not in the catalogue).';
        } else {
          base.bucketId = 'icc';
          base.how = 'icc-unspecified';
          base.note = 'ICC, but it is not known whether it is Common Core, Professional Series or CSL. Choose one to count it there.';
        }
        break;
      }
      default:
        // General modules are unrestricted electives, which are BDE.
        base.bucketId = 'bde';
        base.how = 'general';
        base.note = 'General (an unrestricted elective): counts as BDE.';
    }
    out.push(base);
  }

  // ---- MPE slots ---------------------------------------------------------------------------------------
  const rank = (x: { a: AssignedModule }) => (x.a.state === 'earned' ? 0 : 1);
  const ordered = [...mpePool].sort((p, q) => rank(p) - rank(q) || terms.findIndex((t) => t.id === p.a.termId) - terms.findIndex((t) => t.id === q.a.termId));
  const real = ordered.filter((p) => !p.a.placeholder);
  const holders = ordered.filter((p) => p.a.placeholder);
  const fill = (p: { a: AssignedModule }, slot: MpeSlotState, placeholder: boolean) => {
    slot.occupant = { moduleId: p.a.moduleId, code: p.a.code, title: p.a.title, au: p.a.au, state: p.a.state, placeholder };
    p.a.bucketId = 'mpe';
    p.a.how = 'mpe-slot';
    p.a.mpeSlot = slot.slotId;
    p.a.note = placeholder ? `Empty slot, held for ${slot.slotId}.` : p.a.exchange ? `Exchange module: fills ${slot.slotId}.` : `Fills ${slot.slotId}.`;
  };
  const placed = new Set<string>();
  // Level 3 first (only the slots that accept it), then level 4 into whatever is left, so level 3 courses never block a level 4 slot.
  for (const level of [3, 4]) {
    for (const p of real) {
      if (p.level !== level || placed.has(p.a.moduleId)) continue;
      const slot = slots.find((s) => s.occupant === null && s.allowedLevels.includes(level));
      if (slot) {
        fill(p, slot, false);
        placed.add(p.a.moduleId);
      }
    }
  }
  // An exchange MPE with no specific NTU course has no level to check, so it fills any slot still free.
  for (const p of real) {
    if (!p.a.exchange?.wildcard || placed.has(p.a.moduleId)) continue;
    const slot = slots.find((s) => s.occupant === null);
    if (slot) {
      fill(p, slot, false);
      placed.add(p.a.moduleId);
    }
  }
  const mpeMet = slots.every((s) => s.occupant !== null);
  for (const p of holders) {
    const slot = slots.find((s) => s.occupant === null);
    if (slot) {
      fill(p, slot, true);
      placed.add(p.a.moduleId);
    }
  }
  for (const p of ordered) {
    if (placed.has(p.a.moduleId)) continue;
    if (mpeMet) {
      p.a.bucketId = 'bde';
      p.a.how = 'mpe-spill';
      p.a.note = 'An extra MPE: all MPE slots are filled, so it counts as BDE.';
    } else {
      p.a.bucketId = null;
      p.a.how = 'unplaced-mpe';
      p.a.note = p.a.placeholder
        ? 'An empty MPE slot with no place to go yet.'
        : p.level === 3
          ? 'Level 3: the level 3 MPE slots are taken, and the rest need level 4 (SC4xxx). Extras count as BDE only once every MPE slot is filled.'
          : p.level === 4
            ? 'Cannot fill a slot yet.'
            : 'Its level does not fit any MPE slot (they take level 3 or 4).';
    }
  }
  return { modules: out, ignored, mpeSlots: slots, mpeMet };
}
