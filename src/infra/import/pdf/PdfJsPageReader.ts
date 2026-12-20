import type { PdfPageReader } from '../../../app/ports/PdfPageReader';
import type { PdfPageText, PdfTextBox } from '../../../domain/import/pdfTable';

/** The few parts of pdf.js the reader uses, so the library can be loaded the way each environment needs. */
export interface PdfJsLike {
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean }): {
    promise: Promise<PdfJsDocument>;
    destroy?(): Promise<void>;
  };
}
interface PdfJsDocument {
  numPages: number;
  destroy?(): Promise<void>;
  getPage(n: number): Promise<{
    getViewport(o: { scale: number }): { width: number; height: number };
    getTextContent(): Promise<{ items: unknown[] }>;
  }>;
}

/** Most pages read from a single PDF to avoid runaway memory/CPU on huge documents. */
export const MAX_PDF_PAGES = 200;

/**
 * Reads positioned text with pdf.js. `load` returns the library: in the browser it is the lazily loaded module with its worker
 * (see `browserPdfJs`), in tests and local checks it is the Node build. Everything stays on this device.
 */
export class PdfJsPageReader implements PdfPageReader {
  constructor(private readonly load: () => Promise<PdfJsLike>) {}

  async read(bytes: Uint8Array): Promise<PdfPageText[]> {
    const pdfjs = await this.load();
    // pdf.js takes ownership of the buffer it is given, so it gets a copy
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false });
    try {
      const doc = await task.promise;
      if (doc.numPages > MAX_PDF_PAGES) {
        throw new Error(`This PDF has ${doc.numPages} pages (maximum is ${MAX_PDF_PAGES}).`);
      }
      const pages: PdfPageText[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const vp = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items: PdfTextBox[] = [];
        for (const raw of content.items) {
          const it = raw as { str?: unknown; transform?: unknown; width?: unknown; height?: unknown };
          if (typeof it.str !== 'string' || !Array.isArray(it.transform)) continue;
          const t = it.transform as number[];
          items.push({ str: it.str, x: t[4] ?? 0, y: t[5] ?? 0, width: Number(it.width) || 0, height: Number(it.height) || Math.abs(t[3] ?? 0) });
        }
        pages.push({ number: n, width: vp.width, height: vp.height, items });
      }
      return pages;
    } finally {
      await task.destroy?.();
    }
  }
}

/** pdf.js in the browser, loaded on first use so it costs nothing until a PDF is chosen. */
export async function browserPdfJs(): Promise<PdfJsLike> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs as unknown as PdfJsLike;
}
