import { createRequire } from 'node:module';
import type { PdfJsLike } from '../../src/infra/import/pdf/PdfJsPageReader';

/** pdf.js for Node (the "legacy" build), for tests and local checks. It runs on the main thread: no worker is started. */
export async function nodePdfJs(): Promise<PdfJsLike> {
  const require = createRequire(import.meta.url);
  const pdfjs = require('pdfjs-dist/legacy/build/pdf.js') as PdfJsLike & { GlobalWorkerOptions: { workerSrc: string } };
  pdfjs.GlobalWorkerOptions.workerSrc = require.resolve('pdfjs-dist/legacy/build/pdf.worker.js');
  return pdfjs;
}
