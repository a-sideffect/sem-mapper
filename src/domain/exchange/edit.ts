import type { ExchangeMapping, ExchangeStatus, ExchangeTarget, Plan, TermMode } from '../model';
import { PlanEditError, type NextId } from '../plan/planEdit';

/** What the exchange-module form collects. */
export interface ExchangeInput {
  termId: string;
  hostCode: string;
  hostTitle: string;
  /** AU credited at NTU for the module. */
  hostAU: number;
  target: ExchangeTarget;
  status: ExchangeStatus;
  /** '' = not done yet. */
  grade?: 'Pass' | 'Fail' | '';
}

export const EXCHANGE_BUCKETS = ['core', 'mpe', 'generic-mpe', 'bde', 'icc'] as const;
export const EXCHANGE_BUCKET_LABELS: Record<(typeof EXCHANGE_BUCKETS)[number], string> = {
  core: 'Core',
  mpe: 'MPE',
  'generic-mpe': 'Generic MPE',
  bde: 'BDE',
  icc: 'ICC',
};

/**
 * The limits on exchange modules counting toward a specialisation, in words, from the programme's own award requirement (never fixed
 * numbers). Empty when the programme sets none.
 */
export function exchangeLimitsText(award: { maxGenericTotal?: number; maxGenericPerList?: number; maxPassFailPerList?: number } | null): string {
  if (!award) return '';
  const parts: string[] = [];
  if (award.maxGenericTotal !== undefined) parts.push(`at most ${award.maxGenericTotal} generic MPE${award.maxGenericTotal === 1 ? '' : 's'} in total`);
  if (award.maxGenericPerList !== undefined) parts.push(`${award.maxGenericPerList} per specialisation`);
  if (award.maxPassFailPerList !== undefined) parts.push(`at most ${award.maxPassFailPerList} pass/fail MPE${award.maxPassFailPerList === 1 ? '' : 's'} per specialisation`);
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

export function validateExchangeInput(input: ExchangeInput): string[] {
  const problems: string[] = [];
  if (!input.hostCode.trim()) problems.push('Enter the host module code.');
  if (!Number.isFinite(input.hostAU) || input.hostAU <= 0) problems.push('Enter the AU credited, above 0.');
  if (input.target.kind === 'equivalent' && !input.target.code.trim()) problems.push('Enter the NTU module it is equivalent to.');
  if (input.target.kind === 'bucket' && !(EXCHANGE_BUCKETS as readonly string[]).includes(input.target.bucket)) problems.push('Choose where it counts.');
  if (!['approved', 'pending', 'rejected'].includes(input.status)) problems.push('Choose a status.');
  return problems;
}

function build(id: string, input: ExchangeInput): ExchangeMapping {
  const m: ExchangeMapping = {
    id,
    termId: input.termId,
    hostCode: input.hostCode.trim().toUpperCase(),
    hostTitle: input.hostTitle.trim(),
    hostAU: input.hostAU,
    target: input.target.kind === 'equivalent' ? { kind: 'equivalent', code: input.target.code.trim().toUpperCase() } : input.target,
    status: input.status,
  };
  if (input.grade === 'Pass' || input.grade === 'Fail') m.grade = input.grade;
  return m;
}

function checkTerm(plan: Plan, termId: string): void {
  if (!plan.terms.some((t) => t.id === termId)) throw new PlanEditError('That term no longer exists.');
}

/** Adds a host module (exchange modules are pass/fail: they never touch CGPA). */
export function addExchangeMapping(plan: Plan, input: ExchangeInput, nextId: NextId): Plan {
  const problems = validateExchangeInput(input);
  if (problems.length > 0) throw new PlanEditError(problems.join(' '));
  checkTerm(plan, input.termId);
  return { ...plan, exchangeMappings: [...plan.exchangeMappings, build(nextId('ex'), input)] };
}

export function updateExchangeMapping(plan: Plan, id: string, input: ExchangeInput): Plan {
  if (!plan.exchangeMappings.some((m) => m.id === id)) throw new PlanEditError('That exchange module no longer exists.');
  const problems = validateExchangeInput(input);
  if (problems.length > 0) throw new PlanEditError(problems.join(' '));
  checkTerm(plan, input.termId);
  return { ...plan, exchangeMappings: plan.exchangeMappings.map((m) => (m.id === id ? build(id, input) : m)) };
}

export function removeExchangeMapping(plan: Plan, id: string): Plan {
  if (!plan.exchangeMappings.some((m) => m.id === id)) throw new PlanEditError('That exchange module no longer exists.');
  const without = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== id));
  return {
    ...plan,
    exchangeMappings: plan.exchangeMappings.filter((m) => m.id !== id),
    bucketOverrides: without(plan.bucketOverrides),
    specialisationOverrides: without(plan.specialisationOverrides),
  };
}

/** Marks a term as a normal, internship or exchange semester. */
export function setTermMode(plan: Plan, termId: string, mode: TermMode): Plan {
  checkTerm(plan, termId);
  if (!['normal', 'internship', 'exchange'].includes(mode)) throw new PlanEditError('Choose normal, internship or exchange.');
  return { ...plan, terms: plan.terms.map((t) => (t.id === termId ? { ...t, mode } : t)) };
}
