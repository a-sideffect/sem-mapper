import { ExtractError, type ExtractResult } from '../../../domain/import/grid';
import type { ExtractInput, Extractor } from './Extractor';

/** Largest file the importer will open. Curriculum files are well under 1 MB; this only stops a wrong file from hanging the app. */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/** Stage 1 of the import pipeline: picks the extractor for a file and runs it. */
export class ExtractService {
  constructor(
    private readonly extractors: readonly Extractor[],
    private readonly maxBytes: number = MAX_IMPORT_BYTES,
  ) {}

  async extract(input: ExtractInput): Promise<ExtractResult> {
    if (input.bytes.length === 0) throw new ExtractError('corrupt-file', `${input.fileName} is empty.`);
    if (input.bytes.length > this.maxBytes) throw new ExtractError('too-large', `${input.fileName} is larger than ${Math.round(this.maxBytes / 1024 / 1024)} MB, which is too big for a curriculum file.`);
    const extractor = this.extractors.find((e) => e.accepts(input));
    if (!extractor) {
      const lower = input.fileName.toLowerCase();
      if (lower.endsWith('.xls')) throw new ExtractError('unsupported-format', `${input.fileName} is an old .xls file. Save it as .xlsx in Excel and import that.`);
      throw new ExtractError('unsupported-file', `${input.fileName} is not a file this importer reads. Use an .xlsx workbook or a PDF with a text layer.`);
    }
    return extractor.extract(input);
  }
}
