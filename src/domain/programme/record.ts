import type { ProgrammeRecord, ProgrammeVersion } from '../model';

/** The version a record points at, or the newest one when the pointer is stale. */
export function activeVersion(record: ProgrammeRecord): ProgrammeVersion | null {
  return record.versions.find((v) => v.id === record.activeVersionId) ?? record.versions[record.versions.length - 1] ?? null;
}

/** Problems that make a record unusable, empty when it is fine. Cheap structural checks only. */
export function recordProblems(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return ['not an object'];
  const r = value as Partial<ProgrammeRecord>;
  const out: string[] = [];
  if (typeof r.id !== 'string' || r.id === '') out.push('id is missing');
  if (typeof r.cohort !== 'string' || r.cohort === '') out.push('cohort is missing');
  if (!Array.isArray(r.versions) || r.versions.length === 0) out.push('has no versions');
  else if (!r.versions.some((v) => v?.id === r.activeVersionId)) out.push('activeVersionId does not match a version');
  else {
    for (const v of r.versions) {
      const p = v?.programme as Partial<NonNullable<ProgrammeVersion['programme']>> | undefined;
      if (
        !p ||
        typeof p.name !== 'string' ||
        p.name.trim() === '' ||
        !Array.isArray(p.buckets) ||
        !p.typeMap ||
        typeof p.typeMap !== 'object' ||
        Array.isArray(p.typeMap) ||
        !p.template ||
        typeof p.template !== 'object' ||
        !p.defaults ||
        typeof p.defaults !== 'object' ||
        !Array.isArray(p.requirements) ||
        !Array.isArray(p.slots) ||
        !Array.isArray(v?.modules)
      ) {
        out.push(`version ${String(v?.id)} is incomplete`);
      }
    }
  }
  return out;
}
