import { importDrafts, type ImportDraft } from '../../src/domain/import';
import { ntuCcdsProfile } from '../../src/infra/builtin/profiles';
import { XlsxExtractor } from '../../src/infra/import/xlsx/XlsxExtractor';
import { curriculumSheet, listSheet, type Anchors, type SheetOptions } from './curriculumSheet';
import { buildXlsx, type CellSpec, type SheetSpec } from './xlsxBuilder';

const x = new XlsxExtractor();

/** Drafts of a workbook built from made-up sheets. */
export async function draftsOfSheets(sheets: SheetSpec[], file = 'test.xlsx'): Promise<ImportDraft[]> {
  return importDrafts(await x.extract({ fileName: file, bytes: buildXlsx(sheets) }), ntuCcdsProfile);
}

/** The made-up schedule sheet, optionally changed cell by cell, as drafts. */
export async function scheduleDrafts(o: SheetOptions = {}, tamper: (cells: Record<string, CellSpec>, at: Anchors) => void = () => {}, file = 'schedule.xlsx'): Promise<ImportDraft[]> {
  const { sheet, at } = curriculumSheet(o);
  tamper(sheet.cells, at);
  return draftsOfSheets([sheet], file);
}

export const listDrafts = (file = 'lists.xlsx') => draftsOfSheets([listSheet()], file);
