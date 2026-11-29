import type { ExchangeMapping, ModuleDef, ModuleType, Plan, PlanModule, Term } from '../model';

/** What the audit needs to know about a module that came from an exchange host module. */
export interface ExchangeInfo {
  mappingId: string;
  hostCode: string;
  /** Mapped to "generic MPE": subject to the limits on generic MPEs. */
  generic: boolean;
  /** An MPE with no specific NTU course (generic MPE, or the MPE bucket): its level cannot be checked, so it fills any MPE slot. */
  wildcardMpe: boolean;
  mapping: ExchangeMapping;
}

export interface ExcludedExchange {
  mapping: ExchangeMapping;
  reason: string;
}

export interface WithExchange {
  /** The terms with each counted host module added as a pass/fail module. */
  terms: Term[];
  info: Map<string, ExchangeInfo>;
  /** Host modules that do not count (pending, rejected, failed, or in a term that no longer exists). */
  excluded: ExcludedExchange[];
}

function asModule(m: ExchangeMapping, def: ModuleDef | undefined): { module: PlanModule; info: ExchangeInfo } {
  let type: ModuleType;
  let code = '';
  if (m.target.kind === 'equivalent') {
    code = m.target.code.toUpperCase();
    type = def?.type ?? 'General'; // an equivalent the catalogue does not know counts as an unrestricted elective
  } else {
    const b = m.target.bucket;
    type = b === 'core' ? 'Core' : b === 'bde' ? 'BDE' : b === 'icc' ? 'ICC' : 'MPE';
  }
  const done = m.grade !== undefined;
  const module: PlanModule = {
    id: m.id,
    code,
    title: `${m.hostCode} ${m.hostTitle}`.trim() + ' (exchange)',
    au: m.hostAU,
    type,
    gradingType: 'pass-fail',
    status: done ? 'completed' : 'planned',
    ...(m.grade ? { grade: m.grade } : {}),
  };
  const isMpeBucket = m.target.kind === 'bucket' && (m.target.bucket === 'mpe' || m.target.bucket === 'generic-mpe');
  return {
    module,
    info: { mappingId: m.id, hostCode: m.hostCode, generic: m.target.kind === 'bucket' && m.target.bucket === 'generic-mpe', wildcardMpe: isMpeBucket, mapping: m },
  };
}

/**
 * Adds the student's APPROVED exchange host modules to their terms as pass/fail modules, so the degree audit counts them in the
 * buckets they were mapped to. Pending and rejected modules are left out (and listed), so the audit never relies on an approval
 * that has not come. Pass/fail modules never reach the GPA tools, which read plan.terms directly.
 */
export function withExchangeModules(terms: readonly Term[], plan: Plan, catalogue: ReadonlyMap<string, ModuleDef>): WithExchange {
  const info = new Map<string, ExchangeInfo>();
  const excluded: ExcludedExchange[] = [];
  const extra = new Map<string, PlanModule[]>();
  for (const m of plan.exchangeMappings) {
    if (!terms.some((t) => t.id === m.termId)) {
      excluded.push({ mapping: m, reason: 'Its semester no longer exists.' });
    } else if (m.status !== 'approved') {
      excluded.push({ mapping: m, reason: m.status === 'pending' ? 'Not counted until it is approved.' : 'Rejected: it does not count.' });
    } else if (m.grade === 'Fail') {
      excluded.push({ mapping: m, reason: 'Failed: it earns no AU.' });
    } else {
      const { module, info: i } = asModule(m, m.target.kind === 'equivalent' ? catalogue.get(m.target.code.toUpperCase()) : undefined);
      info.set(m.id, i);
      extra.set(m.termId, [...(extra.get(m.termId) ?? []), module]);
    }
  }
  return { terms: terms.map((t) => (extra.has(t.id) ? { ...t, modules: [...t.modules, ...(extra.get(t.id) as PlanModule[])] } : t)), info, excluded };
}
