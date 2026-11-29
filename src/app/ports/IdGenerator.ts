/** Source of new ids, so code that creates records stays deterministic in tests. */
export interface IdGenerator {
  /** A new id that has never been returned before, starting with `prefix`. */
  next(prefix: string): string;
}
