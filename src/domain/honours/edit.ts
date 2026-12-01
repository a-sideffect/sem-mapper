import type { HonoursBand } from '../model';
import { createDefaultTemplateRegistry } from '../requirements/registrations';
import type { RequirementInstance } from '../requirements/types';

export const HONOURS_ID = 'honours-bands';
export const DISTINCTION_ID = 'distinction';

/** What the distinction form collects. */
export interface DistinctionInput {
  /** What the programme calls it ("Highest Distinction"). */
  label: string;
  minCGPA: number;
  /** The module whose grade it needs (the final year project). */
  moduleCode: string;
  minGrade: string;
}

export interface HonoursEdit {
  /** The classes, replacing the programme's. */
  bands?: HonoursBand[];
  /** The distinction rule: a rule replaces or adds it, null removes it. */
  distinction?: DistinctionInput | null;
}

const registry = createDefaultTemplateRegistry();

/** Problems with an edit, in words for the form. Empty when it can be saved. */
export function honoursProblems(edit: HonoursEdit): string[] {
  const out: string[] = [];
  if (edit.bands) {
    if (edit.bands.length === 0) out.push('Add at least one class.');
    const seen = new Set<string>();
    for (const b of edit.bands) {
      if (!b.label.trim()) out.push('Every class needs a name.');
      else if (seen.has(b.label.trim().toLowerCase())) out.push(`There are two classes called "${b.label.trim()}".`);
      seen.add(b.label.trim().toLowerCase());
      if (!Number.isFinite(b.minCGPA) || b.minCGPA < 0 || b.minCGPA > 5) out.push(`"${b.label.trim() || 'A class'}" needs a minimum CGPA between 0 and 5.`);
    }
  }
  const d = edit.distinction;
  if (d) {
    if (!d.label.trim()) out.push('Give the distinction a name.');
    if (!Number.isFinite(d.minCGPA) || d.minCGPA < 0 || d.minCGPA > 5) out.push('The distinction needs a minimum CGPA between 0 and 5.');
    if (!d.moduleCode.trim()) out.push('Name the module whose grade the distinction needs.');
    const p = registry.validate({ id: DISTINCTION_ID, template: 'distinction', params: { minCGPA: d.minCGPA, moduleCode: d.moduleCode.trim(), minGrade: d.minGrade } });
    if (p.some((m) => m.includes('minGrade'))) out.push('Choose a letter grade for the module.');
  }
  return out;
}

/**
 * The programme's requirements with the honours classes and the distinction rule set as asked. An existing instance is changed in
 * place (its id stays), a missing one is added, and `distinction: null` removes the rule. Nothing else is touched.
 */
export function withHonours(requirements: readonly RequirementInstance[], edit: HonoursEdit): RequirementInstance[] {
  let out = [...requirements];
  if (edit.bands) {
    const params = { bands: [...edit.bands].map((b) => ({ label: b.label.trim(), minCGPA: b.minCGPA })).sort((a, b) => b.minCGPA - a.minCGPA) };
    const at = out.findIndex((r) => r.template === 'honoursBand');
    if (at >= 0) out[at] = { ...(out[at] as RequirementInstance), params };
    else out.push({ id: HONOURS_ID, template: 'honoursBand', label: 'Honours classes', params });
  }
  if (edit.distinction !== undefined) {
    const d = edit.distinction;
    if (d === null) out = out.filter((r) => r.template !== 'distinction');
    else {
      const params = { minCGPA: d.minCGPA, moduleCode: d.moduleCode.trim().toUpperCase(), minGrade: d.minGrade };
      const at = out.findIndex((r) => r.template === 'distinction');
      if (at >= 0) out[at] = { ...(out[at] as RequirementInstance), label: d.label.trim(), params };
      else out.push({ id: DISTINCTION_ID, template: 'distinction', label: d.label.trim(), params });
    }
  }
  return out;
}
