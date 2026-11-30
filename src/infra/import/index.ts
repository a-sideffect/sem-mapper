import { ExtractService } from '../../app/import/extract/ExtractService';
import { PdfExtractor } from './pdf/PdfExtractor';
import { browserPdfJs, PdfJsPageReader, type PdfJsLike } from './pdf/PdfJsPageReader';
import { XlsxExtractor } from './xlsx/XlsxExtractor';

/** The Extract stage as the app uses it. A new file format is a new Extractor added to this list. */
export function createExtractService(loadPdfJs: () => Promise<PdfJsLike> = browserPdfJs): ExtractService {
  return new ExtractService([new XlsxExtractor(), new PdfExtractor(new PdfJsPageReader(loadPdfJs))]);
}
