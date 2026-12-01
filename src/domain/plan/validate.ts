import { MODULE_TYPES, REGULAR_SLOTS, isGrade, type Plan } from '../model';

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Structural check of a plan read from a file. Returns a list of problems (empty = valid).
 * Deliberately strict about the fields the app relies on, silent about extras.
 */
export function validatePlan(value: unknown): string[] {
  const errors: string[] = [];
  if (!isRec(value)) return ['The plan is not an object.'];
  const need = (cond: boolean, msg: string) => {
    if (!cond) errors.push(msg);
  };
  need(typeof value.id === 'string' && value.id !== '', 'plan.id must be a non-empty string');
  need(typeof value.name === 'string', 'plan.name must be a string');
  need(typeof value.programmeId === 'string', 'plan.programmeId must be a string');
  need(isRec(value.gpa), 'plan.gpa must be an object');
  if (isRec(value.gpa)) {
    for (const k of ['targetCGPA', 'remainingAU'] as const) {
      const v = value.gpa[k];
      need(v === null || (typeof v === 'number' && Number.isFinite(v)), `plan.gpa.${k} must be a number or null`);
    }
  }
  for (const k of ['manualModules', 'exchangeMappings'] as const) need(Array.isArray(value[k]), `plan.${k} must be a list`);
  if (value.targetSpecialisations !== undefined) need(Array.isArray(value.targetSpecialisations) && value.targetSpecialisations.every((s) => typeof s === 'string'), 'plan.targetSpecialisations must be a list of ids');
  for (const k of ['bucketOverrides', 'specialisationOverrides'] as const) need(isRec(value[k]), `plan.${k} must be an object`);

  if (!Array.isArray(value.terms)) {
    errors.push('plan.terms must be a list');
    return errors;
  }
  const termIds = new Set<string>();
  const moduleIds = new Set<string>();
  value.terms.forEach((t: unknown, i: number) => {
    const at = `terms[${i}]`;
    if (!isRec(t)) {
      errors.push(`${at} is not an object`);
      return;
    }
    need(typeof t.id === 'string' && t.id !== '', `${at}.id must be a non-empty string`);
    if (typeof t.id === 'string') {
      need(!termIds.has(t.id), `${at}.id "${t.id}" is used twice`);
      termIds.add(t.id);
    }
    need(t.kind === 'regular' || t.kind === 'special', `${at}.kind must be 'regular' or 'special'`);
    if (t.kind === 'regular') need((REGULAR_SLOTS as readonly unknown[]).includes(t.slot), `${at}.slot must be one of Y1S1..Y4S2`);
    need(typeof t.label === 'string', `${at}.label must be a string`);
    need(t.mode === 'normal' || t.mode === 'internship' || t.mode === 'exchange', `${at}.mode is not valid`);
    need(typeof t.overloadApproved === 'boolean', `${at}.overloadApproved must be true or false`);
    need(t.overloadCap === null || typeof t.overloadCap === 'number', `${at}.overloadCap must be a number or null`);
    if (!Array.isArray(t.modules)) {
      errors.push(`${at}.modules must be a list`);
      return;
    }
    t.modules.forEach((m: unknown, j: number) => {
      const mt = `${at}.modules[${j}]`;
      if (!isRec(m)) {
        errors.push(`${mt} is not an object`);
        return;
      }
      need(typeof m.id === 'string' && m.id !== '', `${mt}.id must be a non-empty string`);
      if (typeof m.id === 'string') {
        need(!moduleIds.has(m.id), `${mt}.id "${m.id}" is used twice`);
        moduleIds.add(m.id);
      }
      need(typeof m.code === 'string', `${mt}.code must be a string`);
      need(typeof m.title === 'string', `${mt}.title must be a string`);
      need(typeof m.au === 'number' && Number.isFinite(m.au) && m.au >= 0, `${mt}.au must be a number >= 0`);
      need((MODULE_TYPES as readonly unknown[]).includes(m.type), `${mt}.type is not a valid type`);
      need(m.gradingType === 'letter' || m.gradingType === 'pass-fail', `${mt}.gradingType is not valid`);
      need(m.status === 'completed' || m.status === 'planned', `${mt}.status must be 'completed' or 'planned'`);
      if (m.grade !== undefined) need(isGrade(m.grade), `${mt}.grade is not a recognised grade`);
      if (m.expectedGrade !== undefined) need(isGrade(m.expectedGrade), `${mt}.expectedGrade is not a recognised grade`);
      if (m.fgoFrom !== undefined) need(isGrade(m.fgoFrom), `${mt}.fgoFrom is not a recognised grade`);
    });
  });
  return errors;
}

export function isValidPlan(value: unknown): value is Plan {
  return validatePlan(value).length === 0;
}
