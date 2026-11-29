import type { PdfTextExtractor } from '../../app/ports/PdfTextExtractor';
import { pdfPagesToText, type PdfTextItem } from '../../app/import/transcriptParser';

/**
 * Reads a PDF in the browser with pdf.js (loaded on first use, so it costs nothing until a PDF is chosen).
 * Everything stays on this device; the file is never uploaded.
 */
export class PdfJsTextExtractor implements PdfTextExtractor {
  async extract(pdf: ArrayBuffer): Promise<string> {
    const pdfjs = await import('pdfjs-dist');
    const worker = await import('pdfjs-dist/build/pdf.worker.min.js?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

    const doc = await pdfjs.getDocument({ data: pdf }).promise;
    const pages: PdfTextItem[][] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      pages.push(
        content.items.flatMap((item) =>
          'str' in item ? [{ str: item.str, transform: item.transform as number[] }] : [],
        ),
      );
    }
    return pdfPagesToText(pages);
  }
}
