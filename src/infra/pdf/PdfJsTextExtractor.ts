import type { PdfTextExtractor } from '../../app/ports/PdfTextExtractor';
import { pdfPagesToText, type PdfTextItem } from '../../app/import/transcriptParser';
import { browserPdfJs } from '../import/pdf/PdfJsPageReader';

/**
 * Reads a PDF in the browser with pdf.js (loaded on first use, so it costs nothing until a PDF is chosen).
 * Everything stays on this device; the file is never uploaded.
 */
export class PdfJsTextExtractor implements PdfTextExtractor {
  async extract(pdf: ArrayBuffer): Promise<string> {
    const pdfjs = await browserPdfJs();
    const task = pdfjs.getDocument({ data: new Uint8Array(pdf), isEvalSupported: false });
    try {
      const doc = await task.promise;
      const pages: PdfTextItem[][] = [];
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        pages.push(
          content.items.flatMap((raw) => {
            const item = raw as { str?: unknown; transform?: unknown };
            return typeof item.str === 'string' && Array.isArray(item.transform)
              ? [{ str: item.str, transform: item.transform as number[] }]
              : [];
          }),
        );
      }
      return pdfPagesToText(pages);
    } finally {
      await task.destroy?.();
    }
  }
}
