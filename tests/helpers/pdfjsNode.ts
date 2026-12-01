import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { PdfJsLike } from '../../src/infra/import/pdf/PdfJsPageReader';

/** pdf.js for Node (the "legacy" build), for tests and local checks. It runs on the main thread: no worker is started. */
export async function nodePdfJs(): Promise<PdfJsLike> {
  const require = createRequire(import.meta.url);
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike & {
    GlobalWorkerOptions: { workerSrc: string };
  };
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
  return pdfjs;
}
