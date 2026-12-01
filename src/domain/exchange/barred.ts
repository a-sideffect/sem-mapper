import type { ExchangeTarget, ModuleDef, ModuleType, Programme } from '../model';
import { ruleParams } from '../requirements/resolve';
import { barredFromExchange } from '../requirements/templates/termConstraint';

export interface ExchangeBlock {
  blocked: boolean;
  /** One sentence for the student when it is blocked (empty otherwise). Advice only: nothing is stopped. */
  reason: string;
}

/** The kinds of "no specific NTU module" target an exchange module can be mapped to. */
export type ExchangeBucketTarget = Extract<ExchangeTarget, { kind: 'bucket' }>['bucket'];

const TYPE_OF: Record<ExchangeBucketTarget, ModuleType> = { core: 'Core', mpe: 'MPE', 'generic-mpe': 'MPE', bde: 'BDE', icc: 'ICC' };

/** The bucket the programme's type table puts a kind of module in. */
const bucketOfType = (programme: Programme, type: ModuleType): string | null => Object.values(programme.typeMap).find((t) => t.type === type)?.bucketId ?? null;

const leavesFor = (programme: Programme) => (id: string): readonly string[] => {
  const find = (bs: Programme['buckets']): Programme['buckets'][number] | undefined => {
    for (const b of bs) {
      if (b.id === id) return b;
      const hit = b.children ? find(b.children) : undefined;
      if (hit) return hit;
    }
    return undefined;
  };
  const leaves = (b: Programme['buckets'][number]): string[] => (b.children && b.children.length > 0 ? b.children.flatMap(leaves) : [b.id]);
  const b = find(programme.buckets);
  return b ? leaves(b) : [];
};

/**
 * Whether an exchange module mapped to this target is something the programme says cannot be done on exchange (its "no-exchange"
 * requirement: buckets and codes). A target with no specific NTU module is judged by the bucket the programme's type table gives
 * that kind of module. Not blocked when the programme names nothing.
 */
export function exchangeBlock(programme: Programme, settings: Parameters<typeof ruleParams>[1], target: ExchangeTarget, catalogue: ReadonlyMap<string, ModuleDef>): ExchangeBlock {
  const c = ruleParams(programme, settings).noExchange;
  const none: ExchangeBlock = { blocked: false, reason: '' };
  if (!c) return none;
  if (target.kind === 'equivalent') {
    const code = target.code.trim().toUpperCase();
    const def = catalogue.get(code);
    const bucketId = def?.bucketId ?? (def ? bucketOfType(programme, def.type) : null);
    return barredFromExchange(c, leavesFor(programme), { code, bucketId }) ? { blocked: true, reason: `${code} cannot be done on exchange.` } : none;
  }
  const bucketId = bucketOfType(programme, TYPE_OF[target.bucket]);
  return barredFromExchange(c, leavesFor(programme), { code: '', bucketId }) ? { blocked: true, reason: `${TYPE_OF[target.bucket]} modules cannot be done on exchange.` } : none;
}
