/** Turns a PDF into plain text, one line per visual row (used for transcript import). */
export interface PdfTextExtractor {
  extract(pdf: ArrayBuffer): Promise<string>;
}
