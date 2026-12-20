import type { BucketDef } from './programme';

/** Flattens a BucketDef tree into a single pre-order array (parents before children). */
export function flattenBuckets(buckets: readonly BucketDef[]): BucketDef[] {
  const out: BucketDef[] = [];
  const walk = (list: readonly BucketDef[]) => {
    for (const b of list) {
      out.push(b);
      if (b.children && b.children.length > 0) walk(b.children);
    }
  };
  walk(buckets);
  return out;
}

/** Finds a bucket by id anywhere in a BucketDef tree. */
export function findBucket(buckets: readonly BucketDef[], id: string): BucketDef | undefined {
  for (const b of buckets) {
    if (b.id === id) return b;
    if (b.children) {
      const hit = findBucket(b.children, id);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** Returns the ids of all leaf buckets (buckets with no children). */
export function leafBucketIds(buckets: readonly BucketDef[]): string[] {
  return buckets.flatMap((b) => (b.children && b.children.length > 0 ? leafBucketIds(b.children) : [b.id]));
}

/** Returns the leaf bucket ids under the given bucket id (or empty array if not found). */
export function leavesUnder(buckets: readonly BucketDef[], id: string): string[] {
  const hit = findBucket(buckets, id);
  return hit ? leafBucketIds([hit]) : [];
}
