import { isNum, isObj, isStr, inBucket, sumAU } from '../helpers';
import { isValidPattern, matchesPattern } from '../match';
import { outcome, type RequirementTemplate } from '../types';

/** minAU(bucket, n): at least n AU in a bucket ('*' = the whole programme). A shortfall fails; going over never warns. */
export interface MinAUParams {
  bucket: string;
  n: number;
}

export const minAUTemplate: RequirementTemplate<MinAUParams> = {
  id: 'minAU',
  label: 'Minimum AU in a bucket',
  describe: (p) => `At least ${p.n} AU in ${p.bucket === '*' ? 'the programme' : p.bucket}`,
  validate(p) {
    const out: string[] = [];
    if (!isObj(p)) return ['parameters are missing'];
    if (!isStr(p.bucket)) out.push('bucket is required');
    if (!isNum(p.n) || p.n < 0) out.push('n must be a number of AU, 0 or more');
    return out;
  },
  evaluate(ctx, p, env) {
    const cs = inBucket(ctx, p.bucket);
    const have = sumAU(cs);
    const where = env.instance.label ?? (p.bucket === '*' ? 'Total' : p.bucket);
    const progress = { have, need: p.n, unit: 'AU' as const };
    const courseIds = cs.map((c) => c.id);
    if (have >= p.n) return outcome(env, 'pass', `${where}: ${have} AU, at least ${p.n} needed.`, { progress, courseIds });
    return outcome(env, 'fail', `${where}: ${have} of ${p.n} AU, ${p.n - have} AU short.`, { progress, courseIds, fixHint: `Add ${p.n - have} more AU in ${where}.` });
  },
};

/** minCount(bucket, codePattern, n): at least n real courses in the bucket whose code matches the pattern, e.g. 4 of SC4*. */
export interface MinCountParams {
  bucket: string;
  codePattern: string;
  n: number;
}

export const minCountTemplate: RequirementTemplate<MinCountParams> = {
  id: 'minCount',
  label: 'Minimum number of matching courses',
  describe: (p) => `At least ${p.n} ${p.codePattern} courses in ${p.bucket}`,
  validate(p) {
    const out: string[] = [];
    if (!isObj(p)) return ['parameters are missing'];
    if (!isStr(p.bucket)) out.push('bucket is required');
    if (!isValidPattern(p.codePattern)) out.push('codePattern is required, e.g. SC4*');
    if (!isNum(p.n) || p.n < 0 || !Number.isInteger(p.n)) out.push('n must be a whole number');
    return out;
  },
  evaluate(ctx, p, env) {
    const cs = inBucket(ctx, p.bucket, { real: true }).filter((c) => matchesPattern(c.code, p.codePattern));
    const have = cs.length;
    const where = env.instance.label ?? `${p.bucket} ${p.codePattern}`;
    const progress = { have, need: p.n, unit: 'courses' as const };
    const courseIds = cs.map((c) => c.id);
    if (have >= p.n) return outcome(env, 'pass', `${where}: ${have} courses, at least ${p.n} needed.`, { progress, courseIds });
    return outcome(env, 'fail', `${where}: ${have} of ${p.n} ${p.codePattern} courses, ${p.n - have} more needed.`, { progress, courseIds, fixHint: `Add ${p.n - have} more ${p.codePattern} course${p.n - have === 1 ? '' : 's'}.` });
  },
};

/** slotCount(bucket, n): the bucket needs n real courses. Empty placeholder slots are reported but do not count. */
export interface SlotCountParams {
  bucket: string;
  n: number;
}

export const slotCountTemplate: RequirementTemplate<SlotCountParams> = {
  id: 'slotCount',
  label: 'Number of courses in a bucket',
  describe: (p) => `${p.n} courses in ${p.bucket}`,
  validate(p) {
    const out: string[] = [];
    if (!isObj(p)) return ['parameters are missing'];
    if (!isStr(p.bucket)) out.push('bucket is required');
    if (!isNum(p.n) || p.n < 0 || !Number.isInteger(p.n)) out.push('n must be a whole number');
    return out;
  },
  evaluate(ctx, p, env) {
    const all = inBucket(ctx, p.bucket);
    const real = all.filter((c) => c.code.trim() !== '');
    const held = all.length - real.length;
    const have = real.length;
    const where = env.instance.label ?? p.bucket;
    const progress = { have, need: p.n, unit: 'courses' as const };
    const courseIds = real.map((c) => c.id);
    if (have >= p.n) return outcome(env, 'pass', `${where}: ${have} courses, ${p.n} needed.`, { progress, courseIds });
    const heldNote = held > 0 ? ` (${held} place${held === 1 ? ' is' : 's are'} still empty placeholders)` : '';
    return outcome(env, 'fail', `${where}: ${have} of ${p.n} courses are chosen, ${p.n - have} more needed${heldNote}.`, { progress, courseIds, fixHint: `Choose ${p.n - have} more course${p.n - have === 1 ? '' : 's'} for ${where}.` });
  },
};
