import type { CourseFact, RequirementContext } from './types';

export const isPlaceholder = (c: CourseFact): boolean => c.code.trim() === '';

/**
 * Courses that count in a bucket ('*' = every bucket). A code counts once (earned before planned); the parts of a multi-part
 * module are separate. With `real`, empty placeholder slots are left out.
 */
export function inBucket(ctx: RequirementContext, bucketId: string, opts: { real?: boolean } = {}): CourseFact[] {
  const leaves = new Set(ctx.leavesOf(bucketId));
  const out: CourseFact[] = [];
  const seen = new Set<string>();
  const sorted = [...ctx.courses].sort((a, b) => (a.state === b.state ? 0 : a.state === 'earned' ? -1 : 1));
  for (const c of sorted) {
    if (c.bucketId === null || !leaves.has(c.bucketId)) continue;
    if (opts.real && isPlaceholder(c)) continue;
    const key = c.code.trim().toUpperCase();
    if (key !== '' && c.part === undefined) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(c);
  }
  return out;
}

export const sumAU = (cs: readonly CourseFact[]): number => cs.reduce((a, c) => a + c.au, 0);

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
