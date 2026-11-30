import type { ExtractInput, Extractor } from '../../../app/import/extract/Extractor';
import type { PdfPageReader } from '../../../app/ports/PdfPageReader';
import { ExtractError, type ExtractResult } from '../../../domain/import/grid';
import { rebuildPdfGrids, type PdfTableOptions } from '../../../domain/import/pdfTable';

/**
 * Reads a text PDF into one grid per page. A PDF with no text layer is refused ("scanned PDF not supported"): there is no OCR.
 * The table structure comes from the position of each piece of text, never from the order of text inside the file.
 */
export class PdfExtractor implements Extractor {
  readonly id = 'pdf';

  constructor(
    private readonly reader: PdfPageReader,
    private readonly options: Omit<PdfTableOptions, 'file'> = {},
  ) {}

  accepts(input: ExtractInput): boolean {
    const b = input.bytes;
    // "%PDF-" may be preceded by a few bytes of junk, as the PDF specification allows
    const head = new TextDecoder('latin1').decode(b.subarray(0, 1024));
    return head.includes('%PDF-') && /\.pdf$/i.test(input.fileName);
  }

  async extract(input: ExtractInput): Promise<ExtractResult> {
    let pages;
    try {
      pages = await this.reader.read(input.bytes);
    } catch (e) {
      if (e instanceof ExtractError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      if (/password/i.test(msg)) throw new ExtractError('encrypted', 'This PDF is password protected. Remove the password and import it again.');
      throw new ExtractError('corrupt-file', `${input.fileName} could not be read as a PDF (${msg}).`);
    }
    const hasText = pages.some((p) => p.items.some((i) => i.str.trim() !== ''));
    if (!hasText) throw new ExtractError('scanned-pdf', 'Scanned PDF not supported: this PDF has no text layer (it is a picture of a page). Import the .xlsx instead, or build the programme by hand.');
    const { grids, warnings, stripped } = rebuildPdfGrids(pages, { ...this.options, file: input.fileName });
    return { file: input.fileName, kind: 'pdf', grids, warnings, stripped };
  }
}
