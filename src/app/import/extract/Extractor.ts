import type { ExtractResult } from '../../../domain/import/grid';

export interface ExtractInput {
  /** The file name as the student has it, kept in every cell's source location. */
  fileName: string;
  bytes: Uint8Array;
}

/**
 * One way to turn a file into cell grids. The Extract stage is a list of these: a new file format is a new Extractor and one
 * line where the list is built; nothing else changes.
 */
export interface Extractor {
  readonly id: string;
  /** Whether this extractor can read the file, judged from its name and its first bytes. */
  accepts(input: ExtractInput): boolean;
  /** Throws ExtractError for a file it cannot read (corrupt, scanned PDF, encrypted, too large). */
  extract(input: ExtractInput): Promise<ExtractResult>;
}
