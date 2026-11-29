import type { Clock } from '../../app/ports/Clock';
import type { IdGenerator } from '../../app/ports/IdGenerator';

export const systemClock: Clock = { now: () => new Date().toISOString() };

/** Random ids from the platform's crypto (available in browsers and Node). */
export class RandomIdGenerator implements IdGenerator {
  next(prefix: string): string {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
}

/** Predictable ids (m-1, m-2, ...) for tests. */
export class CounterIdGenerator implements IdGenerator {
  private n = 0;
  next(prefix: string): string {
    return `${prefix}-${++this.n}`;
  }
}
