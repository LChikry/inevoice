import { blobChunks } from "@inevoice/core/v3";
import { deflateSync, inflateSync } from "fflate";

/**
 * A small ZIP container, written and read over Blobs.
 *
 * **Why not fflate's streaming `Zip`/`Unzip`.** Its writer always ends an
 * entry with a data descriptor (its size known only after it), so its
 * streaming reader finds where a stored entry ends by scanning the bytes for
 * a signature — and a PDF, a font or an image holds `PK\x03\x04` or
 * `PK\x07\x08` by chance about once in 1.4 GB: a backup of a few hundred MB
 * would then fail to restore one of its files (found in review, proved with
 * a probe). Here every entry's size and CRC are in its header, the reader
 * goes by the central directory, and fflate only deflates and inflates the
 * small JSON entries.
 *
 * **Memory stays flat.** A file entry's bytes are its Blob, placed into the
 * output Blob by reference (after one pass over its slices for the CRC), and
 * read back as a slice of the archive: neither side ever holds a file whole.
 *
 * **A damaged archive gives what it can.** Without its central directory
 * (a download cut short), the reader walks the entries from the start and
 * returns every whole one — the records come first, so they survive.
 *
 * Limits: no ZIP64, so no entry and no archive past 4 GB (refused when
 * writing, said when reading); entries stored or deflated only.
 */

export interface ZipInput {
  name: string;
  /** Small data, deflated; or a file, stored as it is. */
  data: Uint8Array | Blob;
}

export interface ZipEntry {
  name: string;
  /** Read the entry: a file as a slice of the archive, small data inflated. */
  method: 0 | 8;
  size: number;
  crc: number;
  read: () => Promise<Blob | Uint8Array>;
}

/** The largest JSON entry read: a record is a few kB; anything this big is not one. */
export const MAX_INFLATED = 16 * 1024 * 1024;
const LIMIT = 0xffffffff;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crcUpdate(crc: number, bytes: Uint8Array): number {
  let c = ~crc;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

async function crcOf(data: Uint8Array | Blob): Promise<number> {
  if (data instanceof Uint8Array) return crcUpdate(0, data);
  let crc = 0;
  for await (const chunk of blobChunks(data)) crc = crcUpdate(crc, chunk);
  return crc;
}

const utf8 = new TextEncoder();
const FLAG_UTF8 = 0x0800;
// 1980-01-01 00:00: archives carry no wall-clock time, so the same library writes the same bytes.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

/** A ZIP of `inputs`, in order. */
export async function writeZip(inputs: ZipInput[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const input of inputs) {
    const name = utf8.encode(input.name);
    const stored = input.data instanceof Blob;
    const size = stored ? (input.data as Blob).size : (input.data as Uint8Array).byteLength;
    if (size > LIMIT) throw new Error(`“${input.name}” is over 4 GB, which an archive cannot hold`);
    const crc = await crcOf(input.data);
    const body: Blob | Uint8Array = stored ? (input.data as Blob) : deflateSync(input.data as Uint8Array, { level: 6 });
    const csize = body instanceof Blob ? body.size : body.byteLength;
    const method = stored ? 0 : 8;

    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, FLAG_UTF8, true);
    l.setUint16(8, method, true);
    l.setUint16(10, DOS_TIME, true);
    l.setUint16(12, DOS_DATE, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, csize, true);
    l.setUint32(22, size, true);
    l.setUint16(26, name.length, true);
    l.setUint16(28, 0, true);
    local.set(name, 30);

    const cd = new Uint8Array(46 + name.length);
    const c = new DataView(cd.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, FLAG_UTF8, true);
    c.setUint16(10, method, true);
    c.setUint16(12, DOS_TIME, true);
    c.setUint16(14, DOS_DATE, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, csize, true);
    c.setUint32(24, size, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    cd.set(name, 46);
    central.push(cd);

    parts.push(local as BlobPart, body as BlobPart);
    offset += local.byteLength + csize;
    if (offset > LIMIT) throw new Error("The archive would be over 4 GB, which it cannot hold");
  }
  const cdSize = central.reduce((n, e) => n + e.byteLength, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, inputs.length, true);
  e.setUint16(10, inputs.length, true);
  e.setUint32(12, cdSize, true);
  e.setUint32(16, offset, true);
  return new Blob([...parts, ...(central as BlobPart[]), end as BlobPart], { type: "application/zip" });
}

const view = async (blob: Blob, at: number, length: number) =>
  new DataView(await blob.slice(at, at + length).arrayBuffer());

/**
 * The entries of a ZIP, by its central directory — or, when that is missing
 * or damaged, by walking its entries from the start (`damaged` is then the
 * reason). Throws only when nothing in it is a ZIP entry.
 */
export async function readZip(file: Blob): Promise<{ entries: ZipEntry[]; damaged?: string }> {
  const fromDirectory = await byDirectory(file).catch(() => undefined);
  if (fromDirectory) return { entries: fromDirectory };
  const walked = await byWalking(file);
  if (walked.entries.length === 0) throw new Error("it is not a ZIP file");
  return { entries: walked.entries, damaged: walked.stop ?? "its index is missing (was the file cut short?)" };
}

async function byDirectory(file: Blob): Promise<ZipEntry[] | undefined> {
  const tailLength = Math.min(file.size, 22 + 0xffff);
  const tail = new Uint8Array(await file.slice(file.size - tailLength).arrayBuffer());
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      at = i;
      break;
    }
  }
  if (at < 0) return undefined;
  const e = new DataView(tail.buffer, at);
  const count = e.getUint16(10, true);
  const cdSize = e.getUint32(12, true);
  const cdOffset = e.getUint32(16, true);
  if (cdOffset + cdSize > file.size) return undefined;
  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) return undefined;
    const method = cd.getUint16(p + 10, true);
    const crc = cd.getUint32(p + 16, true);
    const csize = cd.getUint32(p + 20, true);
    const size = cd.getUint32(p + 24, true);
    const nameLength = cd.getUint16(p + 28, true);
    const extra = cd.getUint16(p + 30, true);
    const comment = cd.getUint16(p + 32, true);
    const local = cd.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLength));
    p += 46 + nameLength + extra + comment;
    const lh = await view(file, local, 30);
    if (lh.getUint32(0, true) !== 0x04034b50) return undefined;
    const start = local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    entries.push(entry(file, name, method, start, csize, size, crc));
  }
  return entries;
}

async function byWalking(file: Blob): Promise<{ entries: ZipEntry[]; stop?: string }> {
  const entries: ZipEntry[] = [];
  let at = 0;
  while (at + 30 <= file.size) {
    const lh = await view(file, at, 30);
    if (lh.getUint32(0, true) !== 0x04034b50) break; // the central directory, or the end
    const flags = lh.getUint16(6, true);
    const method = lh.getUint16(8, true);
    const crc = lh.getUint32(14, true);
    const csize = lh.getUint32(18, true);
    const size = lh.getUint32(22, true);
    const nameLength = lh.getUint16(26, true);
    const extra = lh.getUint16(28, true);
    const name = new TextDecoder().decode(await file.slice(at + 30, at + 30 + nameLength).arrayBuffer());
    if (flags & 0x08) return { entries, stop: `from “${name}” on, its entries cannot be told apart without its index` };
    const start = at + 30 + nameLength + extra;
    if (start + csize > file.size) return { entries, stop: `it ends inside “${name}”: the file was cut short` };
    entries.push(entry(file, name, method, start, csize, size, crc));
    at = start + csize;
  }
  return { entries };
}

function entry(file: Blob, name: string, method: number, start: number, csize: number, size: number, crc: number): ZipEntry {
  return {
    name,
    method: method === 8 ? 8 : 0,
    size,
    crc,
    read: async () => {
      if (method === 0) {
        if (csize !== size) throw new Error("its sizes disagree");
        return file.slice(start, start + csize);
      }
      if (method !== 8) throw new Error(`it is packed in a way the app does not read (method ${method})`);
      if (size > MAX_INFLATED) throw new Error(`it is too large to be a record (${Math.round(size / 1048576)} MB)`);
      const out = inflateSync(new Uint8Array(await file.slice(start, start + csize).arrayBuffer()), { out: new Uint8Array(size) });
      if (out.byteLength !== size || crcUpdate(0, out) !== crc) throw new Error("it is damaged (its check does not match)");
      return out;
    },
  };
}
