import { ExtractError } from '../../../domain/import/grid';

/**
 * A minimal XML reader for the parts of a workbook. It builds a small tree (element name without its namespace prefix,
 * attributes by local name, children, text) and nothing more. It refuses DOCTYPE and entity declarations, so a hostile file
 * cannot define entities that expand into huge text.
 */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** The text directly inside this element, entities decoded, in document order. */
  text: string;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decodes &amp; &lt; &gt; &quot; &apos; and numeric references. Anything else is left as written. */
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9A-Fa-f]+|#\d+|[A-Za-z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x')) return safeCode(parseInt(body.slice(2), 16), whole);
    if (body.startsWith('#')) return safeCode(parseInt(body.slice(1), 10), whole);
    return NAMED[body] ?? whole;
  });
}

function safeCode(n: number, fallback: string): string {
  if (!Number.isFinite(n) || n < 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return fallback;
  return String.fromCodePoint(n);
}

/** Excel writes characters XML cannot hold as _xHHHH_ (for example a line break typed in a cell is stored as _x000D_ in some files). */
export function decodeOoxmlEscapes(s: string): string {
  return s.includes('_x') ? s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : s;
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);
const MAX_XML_DEPTH = 256;

export function parseXml(source: string): XmlNode {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new ExtractError('corrupt-file', 'This workbook contains XML declarations the importer does not accept.');
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const lt = source.indexOf('<', i);
    const top = stack[stack.length - 1] as XmlNode;
    if (lt < 0) {
      top.text += decodeEntities(source.slice(i));
      break;
    }
    if (lt > i) top.text += decodeEntities(source.slice(i, lt));
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      if (end < 0) throw new ExtractError('corrupt-file', 'An XML part of this workbook is cut off.');
      i = end + 3;
    } else if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      if (end < 0) throw new ExtractError('corrupt-file', 'An XML part of this workbook is cut off.');
      top.text += source.slice(lt + 9, end);
      i = end + 3;
    } else if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2);
      if (end < 0) throw new ExtractError('corrupt-file', 'An XML part of this workbook is cut off.');
      i = end + 2;
    } else if (source.startsWith('</', lt)) {
      const end = source.indexOf('>', lt + 2);
      if (end < 0 || stack.length < 2) throw new ExtractError('corrupt-file', 'An XML part of this workbook is damaged.');
      const closeName = local(source.slice(lt + 2, end).trim());
      if (closeName !== top.name) {
        throw new ExtractError('corrupt-file', 'An XML part of this workbook has mismatched tags.');
      }
      stack.pop();
      i = end + 1;
    } else {
      // an element start tag: find its closing ">" outside quotes
      let j = lt + 1;
      let quote = '';
      while (j < n) {
        const ch = source[j] as string;
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
        j++;
      }
      if (j >= n) throw new ExtractError('corrupt-file', 'An XML part of this workbook is cut off.');
      let tag = source.slice(lt + 1, j);
      const selfClosing = tag.endsWith('/');
      if (selfClosing) tag = tag.slice(0, -1);
      const space = tag.search(/\s/);
      const name = local(space < 0 ? tag : tag.slice(0, space));
      const attrs: Record<string, string> = {};
      if (space >= 0) {
        for (const m of tag.slice(space).matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
          const key = m[1] as string;
          if (key === 'xmlns' || key.startsWith('xmlns:')) continue;
          attrs[local(key)] = decodeEntities((m[2] ?? m[3]) as string);
        }
      }
      const node: XmlNode = { name, attrs, children: [], text: '' };
      top.children.push(node);
      if (!selfClosing) {
        if (stack.length >= MAX_XML_DEPTH) {
          throw new ExtractError('corrupt-file', 'An XML part of this workbook is nested too deeply.');
        }
        stack.push(node);
      }
      i = j + 1;
    }
  }
  if (stack.length !== 1) throw new ExtractError('corrupt-file', 'An XML part of this workbook is cut off.');
  const first = root.children[0];
  if (!first) throw new ExtractError('corrupt-file', 'An XML part of this workbook is empty.');
  return first;
}

export const child = (n: XmlNode, name: string): XmlNode | undefined => n.children.find((c) => c.name === name);
export const childrenNamed = (n: XmlNode, name: string): XmlNode[] => n.children.filter((c) => c.name === name);
