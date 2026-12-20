import { describe, expect, it } from 'vitest';
import { parseXml } from '../src/infra/import/xlsx/xml';
import { XlsxExtractor } from '../src/infra/import/xlsx/XlsxExtractor';
import { PdfJsTextExtractor } from '../src/infra/pdf/PdfJsTextExtractor';
import { buildZip } from './helpers/xlsxBuilder';
import type { PdfJsLike } from '../src/infra/import/pdf/PdfJsPageReader';

const enc = (s: string) => new TextEncoder().encode(s);
const extractor = new XlsxExtractor();

describe('xlsx, xml and pdf extractor hardening', () => {
  it('rejects mismatched XML closing tags and excessive nesting depth', () => {
    expect(() => parseXml('<a><b></a></b>')).toThrow(/mismatched tags/i);
    const deep = '<a>'.repeat(260) + '</a>'.repeat(260);
    expect(() => parseXml(deep)).toThrow(/nested too deeply/i);
  });

  it('rejects overlapping merged ranges even when origins differ', async () => {
    const bytes = buildZip([
      {
        name: 'xl/workbook.xml',
        data: enc('<workbook><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: enc('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: enc('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Hello</t></is></c></row></sheetData><mergeCells><mergeCell ref="B1:B3"/><mergeCell ref="A2:C2"/></mergeCells></worksheet>'),
      },
    ]);
    const res = await extractor.extract({ fileName: 'overlap.xlsx', bytes });
    expect(res.warnings.some((w) => w.code === 'merge-overlap')).toBe(true);
  });

  it('does not map empty shared-string <v/> to shared[0] and resolves case-insensitive zip paths', async () => {
    const bytes = buildZip([
      {
        name: 'xl/workbook.xml',
        data: enc('<workbook><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: enc('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets\\Sheet1.xml"/></Relationships>'),
      },
      {
        name: 'xl/SharedStrings.xml',
        data: enc('<sst><si><t>FIRST</t></si></sst>'),
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: enc('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v></v></c></row></sheetData></worksheet>'),
      },
    ]);
    const res = await extractor.extract({ fileName: 'edge.xlsx', bytes });
    expect(res.grids[0]?.cells[0]?.[0]?.text).toBe('');
    expect(res.warnings.some((w) => w.code === 'bad-shared-string')).toBe(true);
  });

  it('PdfJsTextExtractor maps password, corrupt, and scanned (empty text) PDFs to friendly errors', async () => {
    const makeErr = (name: string, message: string): (() => Promise<PdfJsLike>) => async () => ({
      getDocument: () => ({ promise: Promise.reject(Object.assign(new Error(message), { name })) }),
    });
    const pw = new PdfJsTextExtractor(makeErr('PasswordException', 'No password given'));
    await expect(pw.extract(new ArrayBuffer(8))).rejects.toThrow(/password protected/i);

    const bad = new PdfJsTextExtractor(makeErr('InvalidPDFException', 'Invalid PDF structure'));
    await expect(bad.extract(new ArrayBuffer(8))).rejects.toThrow(/not look like a valid PDF/i);

    const scanned = new PdfJsTextExtractor(async () => ({
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: async () => ({
            getViewport: () => ({ width: 600, height: 800 }),
            getTextContent: async () => ({ items: [] }),
          }),
        }),
      }),
    }));
    await expect(scanned.extract(new ArrayBuffer(8))).rejects.toThrow(/scanned image/i);
  });
});
