/** Time source, so code that stamps times can be tested with a fixed clock. */
export interface Clock {
  /** Current time as an ISO-8601 string. */
  now(): string;
}
