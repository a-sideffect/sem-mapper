import zlib from 'node:zlib';

/**
 * Builds small .xlsx files for tests, from made-up content. A workbook is a zip of XML parts; this writes exactly the parts the
 * importer reads (workbook, relationships, shared strings, sheets), plus whatever extra parts a test adds.
 */

export type CellSpec =
  | string
  | number
  | boolean
  | null
  | { formula: string; value?: string | number }
  | { inline: string }
  | { rich: string[] }
  | { error: string }
  | { empty: true };

export interface SheetSpec {
  name: string;
  /** Cells by address ("B2"). Rows and cells are written in order. */
  cells: Record<string, CellSpec>;
  merges?: string[];
  hidden?: boolean;
  /** Written as the sheet's <dimension>, to include empty styled cells beyond the last value. */
  dimension?: string;
}

export interface ZipPart {
  name: string;
  data: Uint8Array;
  /** 0 = stored, 8 = deflated. */
  method?: 0 | 8;
  /** General-purpose flag bits (bit 0 = encrypted). */
  flags?: number;
}

const enc = new TextEncoder();
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function crc32(data: Uint8Array): number {
  return (zlib as unknown as { crc32: (d: Uint8Array) => number }).crc32(data);
}

/** A zip file from parts. Offsets and sizes are computed, so the result is a valid archive. */
export function buildZip(parts: ZipPart[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255]);
  const u32 = (n: number) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
  const cat = (...xs: Uint8Array[]) => {
    const out = new Uint8Array(xs.reduce((a, x) => a + x.length, 0));
    let at = 0;
    for (const x of xs) {
      out.set(x, at);
      at += x.length;
    }
    return out;
  };
  for (const p of parts) {
    const method = p.method ?? 8;
    const body = method === 8 ? new Uint8Array(zlib.deflateRawSync(p.data)) : p.data;
    const name = enc.encode(p.name);
    const crc = crc32(p.data);
    const flags = p.flags ?? 0;
    const local = cat(u32(0x04034b50), u16(20), u16(flags), u16(method), u16(0), u16(0), u32(crc), u32(body.length), u32(p.data.length), u16(name.length), u16(0), name, body);
    central.push(cat(u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u16(0), u16(0), u32(crc), u32(body.length), u32(p.data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name));
    chunks.push(local);
    offset += local.length;
  }
  const dir = cat(...central);
  return cat(...chunks, dir, u32(0x06054b50), u16(0), u16(0), u16(parts.length), u16(parts.length), u32(dir.length), u32(offset), u16(0));
}

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const splitAddr = (a: string): { col: string; row: number } => {
  const m = /^([A-Z]+)(\d+)$/.exec(a) as RegExpExecArray;
  return { col: m[1] as string, row: Number(m[2]) };
};

export interface XlsxOptions {
  /** Deflate the parts (default) or store them. */
  compress?: boolean;
  /** Extra parts, e.g. a macro project or a calcChain. */
  extraParts?: ZipPart[];
  /** Replace the workbook relationships' sheet type (to simulate a chart sheet). */
  sheetRelType?: string;
  /** Write a DOCTYPE into the shared strings part. */
  doctype?: boolean;
}

export function buildXlsx(sheets: SheetSpec[], options: XlsxOptions = {}): Uint8Array {
  const method: 0 | 8 = options.compress === false ? 0 : 8;
  const strings: string[] = [];
  const sstItems: string[] = [];
  const sst = (xml: string) => {
    const i = sstItems.indexOf(xml);
    if (i >= 0) return i;
    sstItems.push(xml);
    strings.push(xml);
    return sstItems.length - 1;
  };

  const sheetXml = sheets.map((s) => {
    const rows = new Map<number, [number, string][]>();
    for (const [addr, spec] of Object.entries(s.cells)) {
      const { col, row } = splitAddr(addr);
      let xml: string;
      if (spec === null) xml = `<c r="${addr}" s="1"/>`;
      else if (typeof spec === 'string') xml = `<c r="${addr}" t="s"><v>${sst(`<t xml:space="preserve">${esc(spec)}</t>`)}</v></c>`;
      else if (typeof spec === 'number') xml = `<c r="${addr}"><v>${spec}</v></c>`;
      else if (typeof spec === 'boolean') xml = `<c r="${addr}" t="b"><v>${spec ? 1 : 0}</v></c>`;
      else if ('formula' in spec) {
        const v = spec.value;
        xml = v === undefined ? `<c r="${addr}"><f>${esc(spec.formula)}</f></c>` : typeof v === 'number' ? `<c r="${addr}"><f>${esc(spec.formula)}</f><v>${v}</v></c>` : `<c r="${addr}" t="str"><f>${esc(spec.formula)}</f><v>${esc(v)}</v></c>`;
      } else if ('inline' in spec) xml = `<c r="${addr}" t="inlineStr"><is><t>${esc(spec.inline)}</t></is></c>`;
      else if ('rich' in spec) xml = `<c r="${addr}" t="s"><v>${sst(spec.rich.map((r, i) => `<r><rPr><b/></rPr><t xml:space="preserve">${esc(r)}</t></r>${i === 0 ? '<rPh sb="0" eb="1"><t>ignored</t></rPh>' : ''}`).join(''))}</v></c>`;
      else if ('error' in spec) xml = `<c r="${addr}" t="e"><v>${esc(spec.error)}</v></c>`;
      else xml = `<c r="${addr}" s="3"/>`;
      const list = rows.get(row) ?? [];
      list.push([colIndex(col), xml]);
      rows.set(row, list);
    }
    const body = [...rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([r, cs]) => `<row r="${r}">${cs.sort((a, b) => a[0] - b[0]).map(([, x]) => x).join('')}</row>`)
      .join('');
    const merges = s.merges?.length ? `<mergeCells count="${s.merges.length}">${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    const dim = s.dimension ? `<dimension ref="${s.dimension}"/>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${dim}<sheetData>${body}</sheetData>${merges}</worksheet>`;
  });

  const relType = options.sheetRelType ?? 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet';
  const parts: ZipPart[] = [
    { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'), method },
    {
      name: 'xl/workbook.xml',
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
          .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`)
          .join('')}</sheets></workbook>`,
      ),
      method,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: enc.encode(
        `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
          .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${relType}" Target="worksheets/sheet${i + 1}.xml"/>`)
          .join('')}</Relationships>`,
      ),
      method,
    },
    {
      name: 'xl/sharedStrings.xml',
      data: enc.encode(`<?xml version="1.0"?>${options.doctype ? '<!DOCTYPE sst [<!ENTITY a "aaaa">]>' : ''}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${sstItems.map((x) => `<si>${x}</si>`).join('')}</sst>`),
      method,
    },
    ...sheetXml.map((x, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(x), method })),
    ...(options.extraParts ?? []),
  ];
  return buildZip(parts);
}

/** A workbook with one sheet whose XML is written by hand, for cases the builder cannot express (missing addresses, bad indexes). */
export function buildRawSheetXlsx(sheetXml: string, sharedStringsXml?: string): Uint8Array {
  const e = new TextEncoder();
  return buildZip([
    { name: 'xl/workbook.xml', data: e.encode('<workbook xmlns:r="r"><sheets><sheet name="S1" r:id="rId1"/></sheets></workbook>') },
    { name: 'xl/_rels/workbook.xml.rels', data: e.encode('<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="/xl/worksheets/s.xml"/></Relationships>') },
    { name: 'xl/worksheets/s.xml', data: e.encode(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetXml}</sheetData></worksheet>`) },
    ...(sharedStringsXml ? [{ name: 'xl/sharedStrings.xml', data: e.encode(`<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sharedStringsXml}</sst>`) }] : []),
  ]);
}
