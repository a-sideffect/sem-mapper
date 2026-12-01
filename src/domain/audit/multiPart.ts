import { ruleParams } from '../requirements/resolve';
import { buildDegreeAudit, type AuditInput } from './audit';

/** A part of the multi-part community module whose AU differ from what the programme setting says (the counted part carries them all). */
export interface PartAUMismatch {
  moduleId: string;
  code: string;
  title: string;
  part: number;
  have: number;
  want: number;
}

/**
 * The parts of the multi-part module (CSL) in the plan that do not carry the AU the programme setting gives them. Parts already
 * completed are left alone: their AU are what the school recorded. Empty when the programme has no such module.
 */
export function multiPartAUMismatches(input: AuditInput): PartAUMismatch[] {
  const csl = ruleParams(input.programme, input.settings).csl;
  if (!csl) return [];
  const mods = new Map(input.plan.terms.flatMap((t) => t.modules).map((m) => [m.id, m] as const));
  const out: PartAUMismatch[] = [];
  for (const a of buildDegreeAudit(input).assignment.modules) {
    const m = mods.get(a.moduleId);
    if (a.bucketId !== csl.bucket || !m || m.part === undefined || m.status === 'completed') continue;
    const want = m.part === csl.countedInPart ? csl.totalAU : 0;
    if (m.au !== want) out.push({ moduleId: m.id, code: m.code, title: m.title, part: m.part, have: m.au, want });
  }
  return out.sort((x, y) => x.part - y.part);
}
