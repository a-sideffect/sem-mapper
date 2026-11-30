import type { PdfPageText } from '../../domain/import/pdfTable';

/** Reads a PDF into positioned text, page by page. The only thing that knows about a PDF library. */
export interface PdfPageReader {
  read(bytes: Uint8Array): Promise<PdfPageText[]>;
}
