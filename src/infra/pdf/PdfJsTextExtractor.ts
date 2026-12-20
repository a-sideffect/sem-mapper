import type { PdfTextExtractor } from '../../app/ports/PdfTextExtractor';
import { pdfPagesToText } from '../../app/import/transcriptParser';
import { MAX_PDF_PAGES, PdfJsPageReader, browserPdfJs, type PdfJsLike } from '../import/pdf/PdfJsPageReader';

/**
 * Reads a PDF in the browser with pdf.js (loaded on first use, so it costs nothing until a PDF is chosen).
 * Delegates page reading to PdfJsPageReader so text and table importers share the same pdf.js safeguards.
 */
export class PdfJsTextExtractor implements PdfTextExtractor {
  private readonly reader: PdfJsPageReader;

  constructor(load: () => Promise<PdfJsLike> = browserPdfJs) {
    this.reader = new PdfJsPageReader(load);
  }

  async extract(pdf: ArrayBuffer): Promise<string> {
    let pages;
    try {
      pages = await this.reader.read(new Uint8Array(pdf));
    } catch (e) {
      const name = (e as { name?: string })?.name ?? '';
      const msg = e instanceof Error ? e.message : String(e);
      if (name === 'PasswordException' || /password/i.test(msg)) {
        throw new Error('This PDF is password protected. Unlock it first, or paste the transcript text instead.');
      }
      if (name === 'InvalidPDFException' || /invalid pdf/i.test(msg)) {
        throw new Error('This file does not look like a valid PDF. Check the file or paste the transcript text instead.');
      }
      throw e;
    }
    if (pages.length > MAX_PDF_PAGES) {
      throw new Error(`This PDF has ${pages.length} pages, which is more than a transcript should have.`);
    }
    const text = pdfPagesToText(
      pages.map((p) => p.items.map((it) => ({ str: it.str, transform: [1, 0, 0, 1, it.x, it.y] }))),
    );
    if (!text.trim()) {
      throw new Error('No text could be read from this PDF (it may be a scanned image). Try pasting the transcript text instead.');
    }
    return text;
  }
}
