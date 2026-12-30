/**
 * A small reader for .xlsx workbooks: enough to pull cell values out of a public agency's spreadsheet without a
 * dependency. An .xlsx file is a zip of XML parts. This reads the zip's central directory, inflates the parts it
 * needs with node:zlib, and returns each sheet as rows of cells keyed by column letter.
 *
 * It reads values only: numbers, shared strings, inline strings and cached formula results. Dates come back as the
 * serial number Excel stores (excelSerialToDay turns one into a day). Styles, merged cells and formulas are ignored.
 * Server only (node:zlib).
 */
import { inflateRawSync } from "node:zlib";
import { must } from "./must";

export type XlsxCell = string | number | null;
/** One row: its 1-based number and its cells by column letter ("A", "B", "AA"). */
export type XlsxRow = { r: number; cells: Record<string, XlsxCell> };
export type XlsxSheet = { name: string; rows: XlsxRow[] };

/** One file as a zip holds it: how it is packed, its packed bytes, and its size once unpacked. */
export type ZipEntry = { method: number; packed: Buffer; size: number };

/** The files in a zip, by name, still packed. Throws on a zip it cannot read. */
export function zipEntries(buf: Uint8Array): Map<string, () => ZipEntry> {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  // End of central directory: signature 0x06054b50, searched from the end (a comment may follow it).
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65_535); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("zip_no_directory");
  const count = b.readUInt16LE(eocd + 10);
  let at = b.readUInt32LE(eocd + 16);
  const out = new Map<string, () => ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (b.readUInt32LE(at) !== 0x02014b50) throw new Error("zip_bad_entry");
    const method = b.readUInt16LE(at + 10);
    const packedSize = b.readUInt32LE(at + 20);
    const size = b.readUInt32LE(at + 24);
    const nameLen = b.readUInt16LE(at + 28);
    const extraLen = b.readUInt16LE(at + 30);
    const commentLen = b.readUInt16LE(at + 32);
    const local = b.readUInt32LE(at + 42);
    const name = b.toString("utf8", at + 46, at + 46 + nameLen);
    out.set(name, () => {
      if (b.readUInt32LE(local) !== 0x04034b50) throw new Error("zip_bad_local");
      const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      return { method, packed: b.subarray(start, start + packedSize), size };
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The files in a zip, by name, inflated on demand. Throws on a zip it cannot read. */
export function unzip(buf: Uint8Array): Map<string, () => Buffer> {
  return new Map([...zipEntries(buf)].map(([name, open]) => [name, () => {
    const { method, packed } = open();
    if (method === 0) return Buffer.from(packed);
    if (method === 8) return inflateRawSync(packed);
    throw new Error(`zip_method_${method}`);
  }]));
}

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");

/** The text of every <t> inside a fragment, joined (a rich text cell holds several runs). */
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(must(m[1]))).join("");

function sharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => textOf(m[1] ?? ""));
}

function sheetRows(xml: string, strings: string[]): XlsxRow[] {
  const rows: XlsxRow[] = [];
  // An empty row may be written self-closed (<row r="3"/>). It is matched first, so it never swallows the next row.
  for (const rm of xml.matchAll(/<row\b([^>]*?)\/>|<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    if (rm[1] != null) { rows.push({ r: Number(/\br="(\d+)"/.exec(rm[1])?.[1] ?? rows.length + 1), cells: {} }); continue; }
    const r = Number(/\br="(\d+)"/.exec(must(rm[2]))?.[1] ?? rows.length + 1);
    const cells: Record<string, XlsxCell> = {};
    for (const cm of must(rm[3]).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+)\d+"/.exec(must(cm[1]))?.[1];
      if (!ref) continue;
      const type = /\bt="(\w+)"/.exec(must(cm[1]))?.[1] ?? "n";
      const body = cm[2] ?? "";
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      if (type === "inlineStr") { cells[ref] = textOf(body); continue; }
      if (v == null) continue;
      if (type === "s") cells[ref] = strings[Number(v)] ?? null;
      else if (type === "str" || type === "e") cells[ref] = unescapeXml(v);
      else if (type === "b") cells[ref] = Number(v);
      else {
        const n = Number(v);
        cells[ref] = Number.isFinite(n) ? n : null;
      }
    }
    rows.push({ r, cells });
  }
  return rows;
}

/** Every sheet of a workbook, in the workbook's own order. */
export function readXlsx(buf: Uint8Array): XlsxSheet[] {
  const files = unzip(buf);
  const text = (name: string) => files.get(name)?.().toString("utf8") ?? null;
  const workbook = text("xl/workbook.xml");
  if (!workbook) throw new Error("xlsx_no_workbook");
  const rels = text("xl/_rels/workbook.xml.rels") ?? "";
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /\bId="([^"]+)"/.exec(must(m[1]))?.[1];
    const t = /\bTarget="([^"]+)"/.exec(must(m[1]))?.[1];
    if (id && t) target.set(id, t.replace(/^\/?xl\//, "").replace(/^\//, ""));
  }
  const strings = sharedStrings(text("xl/sharedStrings.xml"));
  const sheets: XlsxSheet[] = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = unescapeXml(/\bname="([^"]*)"/.exec(must(m[1]))?.[1] ?? "");
    const id = /\br:id="([^"]+)"/.exec(must(m[1]))?.[1];
    const path = id ? target.get(id) : null;
    const xml = path ? text(`xl/${path}`) : null;
    if (xml == null) continue;
    sheets.push({ name, rows: sheetRows(xml, strings) });
  }
  return sheets;
}

/** An Excel date serial (days since 1899-12-30) as a UTC day, YYYY-MM-DD. Null when it is not a plausible date. */
export function excelSerialToDay(serial: unknown): string | null {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 20_000 || n > 80_000) return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5).toISOString().slice(0, 10);
}
