import { isGrade, isModuleType, type Plan, type PlanModule, type RegularSlot, type Term } from '../../domain/model';
import { orderTerms } from '../../domain/plan/termOrder';
import type { IdGenerator } from '../ports/IdGenerator';
import { suggestSlots, type SlotChoice } from './slotSuggestion';
import type { TranscriptGroup, TranscriptRow } from './transcriptParser';

/** Where one transcript group (a semester block) goes in the plan. */
export type TranscriptTarget =
  | { kind: 'term'; termId: string }
  | { kind: 'slot'; slot: RegularSlot; label: string }
  | { kind: 'special'; label: string };

export interface TranscriptEntry {
  rows: TranscriptRow[];
  target: TranscriptTarget;
}

export interface SkippedRow {
  code: string;
  reason: string;
}

export interface TranscriptApplyResult {
  plan: Plan;
  imported: number;
  skipped: SkippedRow[];
  createdTerms: number;
}

/** What is wrong with a review row, in words. Empty = importable. (Same conditions as the gpa mapper app.) */
export function rowProblems(row: Pick<TranscriptRow, 'code' | 'au' | 'grade'>): string[] {
  const problems: string[] = [];
  if (!row.code.trim()) problems.push('missing code');
  const au = parseFloat(row.au);
  if (Number.isNaN(au) || au <= 0) problems.push('AU is missing or not above 0');
  if (!isGrade(row.grade)) problems.push(row.grade ? `grade "${row.grade}" is not recognised` : 'grade is missing');
  return problems;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Default destination for each group: an existing term with the same label if there is one, otherwise a new
 * term in the slot suggested by the label (see slotSuggestion), avoiding slots the plan already uses.
 */
export function defaultTargets(plan: Plan | null, groups: readonly TranscriptGroup[]): TranscriptTarget[] {
  const terms = plan?.terms ?? [];
  const matches = groups.map((g) => terms.find((t) => same(t.label, g.label)) ?? null);
  // Blocks that match an existing term anchor the others (so "Sem 2" after a matched Y1S1 lands in Y1S2, and
  // academic years line up); slots of terms nothing matches stay reserved.
  const matchedSlots = new Set(matches.flatMap((t) => (t?.slot ? [t.slot] : [])));
  const reserved = terms.flatMap((t) => (t.slot && !matchedSlots.has(t.slot) ? [t.slot] : []));
  const assigned: Record<string, SlotChoice> = {};
  matches.forEach((t, i) => {
    if (t) assigned[String(i)] = t.slot ?? 'special';
  });
  const suggestions = suggestSlots(groups.map((g, i) => ({ id: String(i), name: g.label })), assigned, reserved);
  return groups.map((g, i): TranscriptTarget => {
    const existing = matches[i];
    if (existing) return { kind: 'term', termId: existing.id };
    const s = suggestions.get(String(i));
    return s && s.choice !== 'special' ? { kind: 'slot', slot: s.choice, label: g.label } : { kind: 'special', label: g.label };
  });
}

/**
 * Adds the included, valid rows of each entry to the plan as completed modules. Invalid rows are skipped and
 * reported, never silently dropped. Pure: returns a new plan.
 */
export function applyTranscript(plan: Plan, entries: readonly TranscriptEntry[], ids: IdGenerator): TranscriptApplyResult {
  let terms: Term[] = plan.terms.map((t) => ({ ...t, modules: [...t.modules] }));
  const skipped: SkippedRow[] = [];
  let imported = 0;
  let createdTerms = 0;

  const resolveTerm = (target: TranscriptTarget): Term | null => {
    if (target.kind === 'term') return terms.find((t) => t.id === target.termId) ?? null;
    if (target.kind === 'slot') {
      const existing = terms.find((t) => t.slot === target.slot);
      if (existing) return existing;
    }
    const last = terms[terms.length - 1];
    const term: Term = {
      id: ids.next('term'),
      kind: target.kind === 'slot' ? 'regular' : 'special',
      label: target.label.trim() || (target.kind === 'slot' ? target.slot : 'Special Term'),
      mode: 'normal',
      overloadApproved: false,
      overloadCap: null,
      modules: [],
    };
    if (target.kind === 'slot') term.slot = target.slot;
    else if (last) term.afterTermId = last.id;
    terms = [...terms, term];
    createdTerms++;
    return term;
  };

  for (const entry of entries) {
    const included = entry.rows.filter((r) => r.include);
    if (included.length === 0) continue;
    const term = resolveTerm(entry.target);
    if (!term) {
      for (const r of included) skipped.push({ code: r.code, reason: 'the chosen term no longer exists' });
      continue;
    }
    for (const r of included) {
      const problems = rowProblems(r);
      if (problems.length > 0 || !isGrade(r.grade)) {
        skipped.push({ code: r.code, reason: problems.join(', ') });
        continue;
      }
      const typeKnown = isModuleType(r.type);
      const mod: PlanModule = {
        id: ids.next('m'),
        code: r.code.trim(),
        title: r.name.trim(),
        au: parseFloat(r.au),
        type: typeKnown ? (r.type as PlanModule['type']) : 'General',
        gradingType: r.grade === 'Pass' || r.grade === 'Fail' ? 'pass-fail' : 'letter',
        status: 'completed',
        grade: r.grade,
      };
      if (!typeKnown) mod.typeAssumed = true;
      term.modules.push(mod);
      imported++;
    }
  }

  return { plan: { ...plan, terms: orderTerms(terms) }, imported, skipped, createdTerms };
}
