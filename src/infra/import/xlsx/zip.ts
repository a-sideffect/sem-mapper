import { ExtractError } from '../../../domain/import/grid';

/**
 * A small, read-only zip reader for .xlsx files (an xlsx is a zip of XML). It reads the central directory and inflates single
 * entries on demand with the platform's DecompressionStream, so no package is needed. It never runs anything, never writes, and
 * never trusts the sizes a file declares: inflating stops at a hard limit.
 */

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  /** Offset of the entry's local header. */
  offset: number;
}

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
/** Most entries a workbook may list. A real one has a few dozen. */
const MAX_ENTRIES = 5000;
/** Most bytes one entry may inflate to. The largest part of a curriculum workbook is well under 1 MB. */
export const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

const corrupt = (why: string) => new ExtractError('corrupt-file', `This file is not a readable workbook (${why}).`);

export function readZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22) throw corrupt('too small to be a zip file');
  // the end-of-central-directory record is within the last 22 + 65535 bytes
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw corrupt('no zip directory found');
  const eocdCommentLen = view.getUint16(eocd + 20, true);
  if (eocd + 22 + eocdCommentLen > bytes.length) throw corrupt('the zip directory is cut off');
  const count = view.getUint16(eocd + 10, true);
  const dirSize = view.getUint32(eocd + 12, true);
  const dirOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) throw new ExtractError('unsupported-format', 'This workbook uses zip64, which the importer does not read.');
  if (count > MAX_ENTRIES) throw corrupt('too many entries');
  if (dirOffset + dirSize > bytes.length) throw corrupt('the zip directory is cut off');

  const entries = new Map<string, ZipEntry>();
  const decoder = new TextDecoder('utf-8');
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CEN_SIG) throw corrupt('the zip directory is damaged');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    if (compressedSize === 0xffffffff || size === 0xffffffff) {
      throw new ExtractError('unsupported-format', 'This workbook uses zip64, which the importer does not read.');
    }
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    if (p + 46 + nameLen > bytes.length) throw corrupt('the zip directory is damaged');
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { name, method, flags, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await reader.read();
    } catch {
      throw corrupt('a part of the file could not be unpacked');
    }
    if (step.done) break;
    total += step.value.length;
    if (total > limit) {
      await reader.cancel();
      throw new ExtractError('too-large', 'A part of this workbook unpacks to more data than a curriculum file should hold.');
    }
    chunks.push(step.value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The bytes of one entry. Stored and deflated entries are supported; encrypted ones are refused. */
export async function readZipEntry(bytes: Uint8Array, entry: ZipEntry, limit = MAX_ENTRY_BYTES): Promise<Uint8Array> {
  if ((entry.flags & 1) !== 0) throw new ExtractError('encrypted', 'This workbook is password protected. Remove the password in Excel and import the file again.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const o = entry.offset;
  if (o + 30 > bytes.length || view.getUint32(o, true) !== LOC_SIG) throw corrupt(`the part ${entry.name} is damaged`);
  const start = o + 30 + view.getUint16(o + 26, true) + view.getUint16(o + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.length) throw corrupt(`the part ${entry.name} is cut off`);
  const raw = bytes.subarray(start, end);
  if (entry.method === 0) {
    if (raw.length > limit) throw new ExtractError('too-large', 'A part of this workbook is larger than a curriculum file should be.');
    return raw;
  }
  if (entry.method === 8) return inflateRaw(raw, limit);
  throw new ExtractError('unsupported-format', `The part ${entry.name} uses a compression method the importer does not read.`);
}

export async function readZipText(bytes: Uint8Array, entry: ZipEntry, limit = MAX_ENTRY_BYTES): Promise<string> {
  return new TextDecoder('utf-8').decode(await readZipEntry(bytes, entry, limit)).replace(/^\uFEFF/, '');
}
