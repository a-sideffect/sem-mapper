import { describe, expect, it } from 'vitest';
import { ExtractService } from '../src/app/import/extract/ExtractService';
import { addressOf, colToIndex, indexToCol, parseAddress, parseRange } from '../src/domain/import/address';
import { ExtractError } from '../src/domain/import/grid';
import { readZipDirectory, readZipEntry, readZipText } from '../src/infra/import/xlsx/zip';
import { decodeEntities, decodeOoxmlEscapes, parseXml } from '../src/infra/import/xlsx/xml';
import { createExtractService } from '../src/infra/import';
import { buildXlsx, buildZip } from './helpers/xlsxBuilder';
import { buildPdf } from './helpers/pdfBuilder';
import { nodePdfJs } from './helpers/pdfjsNode';

const enc = new TextEncoder();

describe('spreadsheet addresses', () => {
  it('converts column letters both ways', () => {
    expect([colToIndex('A'), colToIndex('Z'), colToIndex('AA'), colToIndex('AZ'), colToIndex('XFD')]).toEqual([0, 25, 26, 51, 16383]);
    expect([indexToCol(0), indexToCol(25), indexToCol(26), indexToCol(51), indexToCol(16383)]).toEqual(['A', 'Z', 'AA', 'AZ', 'XFD']);
    expect(colToIndex('a1')).toBe(-1);
    expect(colToIndex('')).toBe(-1);
  });
  it('parses addresses and ranges', () => {
    expect(parseAddress('B7')).toEqual({ row: 6, col: 1 });
    expect(parseAddress('$C$3')).toEqual({ row: 2, col: 2 });
    expect(parseAddress('7B')).toBeNull();
    expect(parseAddress('A0')).toBeNull();
    expect(addressOf(6, 1)).toBe('B7');
    expect(parseRange('B2:D4')).toEqual({ r0: 1, c0: 1, r1: 3, c1: 3 });
    expect(parseRange('D4:B2')).toEqual({ r0: 1, c0: 1, r1: 3, c1: 3 });
    expect(parseRange('C3')).toEqual({ r0: 2, c0: 2, r1: 2, c1: 2 });
    expect(parseRange('nope')).toBeNull();
  });
});

describe('xml reader', () => {
  it('builds a tree, strips namespace prefixes and decodes entities', () => {
    const root = parseXml('<?xml version="1.0"?><x:a xmlns:x="u" id="1"><x:b r:id="rId9" q="a &amp; b">t &lt; 1 &#65;&#x42;</x:b><c/><!-- note --></x:a>');
    expect(root.name).toBe('a');
    expect(root.attrs).toEqual({ id: '1' });
    const [b, c] = root.children;
    expect(b?.name).toBe('b');
    expect(b?.attrs).toEqual({ id: 'rId9', q: 'a & b' });
    expect(b?.text).toBe('t < 1 AB');
    expect(c?.name).toBe('c');
  });
  it('keeps CDATA and leaves unknown entities and bad numeric references as written', () => {
    expect(parseXml('<a><![CDATA[1 < 2 & 3]]></a>').text).toBe('1 < 2 & 3');
    expect(decodeEntities('&nbsp; &#xD800; &#99999999; &amp;')).toBe('&nbsp; &#xD800; &#99999999; &');
  });
  it('handles ">" inside an attribute value and single quotes', () => {
    expect(parseXml(`<a v='x>y' w="p'q"/>`).attrs).toEqual({ v: 'x>y', w: "p'q" });
  });
  it('refuses DOCTYPE and entity declarations (no expansion attacks)', () => {
    expect(() => parseXml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>')).toThrow(ExtractError);
  });
  it('rejects documents that are cut off or empty', () => {
    expect(() => parseXml('<a><b>')).toThrow(/cut off/);
    expect(() => parseXml('<a')).toThrow(/cut off/);
    expect(() => parseXml('')).toThrow(/empty/);
  });
  it('decodes Excel\'s _xHHHH_ escapes', () => {
    expect(decodeOoxmlEscapes('a_x000D_b_x0041_c')).toBe('a\rbAc');
    expect(decodeOoxmlEscapes('plain_x_text')).toBe('plain_x_text');
  });
});

describe('zip reader', () => {
  const parts = [
    { name: 'a.txt', data: enc.encode('hello zip'), method: 8 as const },
    { name: 'dir/b.txt', data: enc.encode('stored text'), method: 0 as const },
  ];
  const zip = buildZip(parts);

  it('lists entries and reads deflated and stored ones', async () => {
    const dir = readZipDirectory(zip);
    expect([...dir.keys()]).toEqual(['a.txt', 'dir/b.txt']);
    expect(await readZipText(zip, dir.get('a.txt')!)).toBe('hello zip');
    expect(await readZipText(zip, dir.get('dir/b.txt')!)).toBe('stored text');
  });

  it('says what is wrong with files that are not zips', () => {
    expect(() => readZipDirectory(enc.encode('too small'))).toThrow(/too small/);
    expect(() => readZipDirectory(new Uint8Array(100))).toThrow(/no zip directory/);
    expect(() => readZipDirectory(zip.subarray(0, zip.length - 30))).toThrow(ExtractError);
  });

  it('refuses an encrypted entry with a clear message', async () => {
    const enc1 = buildZip([{ name: 'x', data: enc.encode('secret'), method: 0, flags: 1 }]);
    const e = readZipDirectory(enc1).get('x')!;
    await expect(readZipEntry(enc1, e)).rejects.toMatchObject({ code: 'encrypted' });
  });

  it('stops inflating at a hard limit, whatever size the file claims', async () => {
    const big = buildZip([{ name: 'z', data: new Uint8Array(5_000_000), method: 8 }]);
    const e = readZipDirectory(big).get('z')!;
    expect(e.compressedSize).toBeLessThan(20_000); // a zip bomb in miniature: tiny file, large content
    await expect(readZipEntry(big, e, 1_000_000)).rejects.toMatchObject({ code: 'too-large' });
    expect((await readZipEntry(big, e, 6_000_000)).length).toBe(5_000_000);
  });

  it('reports a damaged entry instead of returning garbage', async () => {
    const bad = buildZip([{ name: 'a', data: enc.encode('hello hello hello hello'), method: 8 }]);
    const e = readZipDirectory(bad).get('a')!;
    const broken = new Uint8Array(bad);
    for (let i = e.offset + 31; i < e.offset + 31 + e.compressedSize; i++) broken[i] = 0xff;
    await expect(readZipEntry(broken, e)).rejects.toMatchObject({ code: 'corrupt-file' });
  });
});

describe('ExtractService', () => {
  const svc = createExtractService(nodePdfJs);
  const xlsx = buildXlsx([{ name: 'S', cells: { A1: 'x' } }]);

  it('sends a workbook and a PDF to the right extractor', async () => {
    expect((await svc.extract({ fileName: 'a.xlsx', bytes: xlsx })).kind).toBe('xlsx');
    const pdf = buildPdf([{ texts: [{ x: 50, y: 700, str: 'Hello' }] }]);
    expect((await svc.extract({ fileName: 'a.pdf', bytes: pdf })).kind).toBe('pdf');
  });

  it('refuses empty, oversized, old-format and unknown files with a reason', async () => {
    await expect(svc.extract({ fileName: 'e.xlsx', bytes: new Uint8Array(0) })).rejects.toMatchObject({ code: 'corrupt-file' });
    const small = new ExtractService([], 10);
    await expect(small.extract({ fileName: 'big.xlsx', bytes: new Uint8Array(11) })).rejects.toMatchObject({ code: 'too-large' });
    await expect(svc.extract({ fileName: 'old.xls', bytes: enc.encode('xxxxxxxx') })).rejects.toMatchObject({ code: 'unsupported-format' });
    await expect(svc.extract({ fileName: 'notes.txt', bytes: enc.encode('hello') })).rejects.toMatchObject({ code: 'unsupported-file' });
  });

  it('does not take a zip for a PDF, or a workbook with the wrong extension', async () => {
    await expect(svc.extract({ fileName: 'a.pdf', bytes: xlsx })).rejects.toMatchObject({ code: 'unsupported-file' });
    await expect(svc.extract({ fileName: 'a.docx', bytes: xlsx })).rejects.toMatchObject({ code: 'unsupported-file' });
  });
});
