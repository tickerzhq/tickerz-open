/**
 * The text of a simple PDF, with where each piece sits on the page. Written for one job: an agency's table that is
 * published only as a PDF (the FBI's monthly background check counts). No dependency.
 *
 * What it handles: uncompressed objects, FlateDecode content streams, and fonts whose codes are two bytes mapped by a
 * ToUnicode CMap (bfchar and bfrange), which is what the common HTML to PDF printers write. Text is placed with Tm,
 * Td and TD; each shown string becomes one piece at the pen position. It does not follow glyph widths, so pieces are
 * what the file shows one Tj at a time, and a caller rebuilds words by sorting pieces along a row.
 *
 * It fails loudly (throws) on a file it cannot read, so a changed file is an error and never a wrong number.
 * Server only (node:zlib).
 */
import { inflateSync } from "node:zlib";
import { must } from "./must";

export type PdfPiece = { page: number; x: number; y: number; text: string };

type Obj = { id: number; dict: string; stream: Buffer | null };

function objects(buf: Buffer): Map<number, Obj> {
  const out = new Map<number, Obj>();
  const s = buf.toString("latin1");
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const id = Number(m[1]);
    const start = m.index + m[0].length;
    const end = s.indexOf("endobj", start);
    if (end < 0) break;
    const body = s.slice(start, end);
    const st = /stream\r?\n/.exec(body);
    let stream: Buffer | null = null;
    let dict = body;
    if (st) {
      dict = body.slice(0, st.index);
      const from = start + st.index + st[0].length;
      const to = s.indexOf("endstream", from);
      const raw = buf.subarray(from, to < 0 ? end : to);
      if (/\/FlateDecode/.test(dict)) {
        try { stream = inflateSync(raw); } catch { stream = null; }
      } else stream = Buffer.from(raw);
    }
    out.set(id, { id, dict, stream });
    re.lastIndex = end;
  }
  return out;
}

/** A ToUnicode CMap as a map from character code to text. */
function cmapOf(text: string): Map<number, string> {
  const map = new Map<number, string>();
  const uni = (hex: string) => {
    let out = "";
    for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return out;
  };
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of must(block[1]).matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(must(m[1]), 16), uni(must(m[2])));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of must(block[1]).matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(must(m[1]), 16);
      const hi = parseInt(must(m[2]), 16);
      if (m[3] != null) {
        const base = parseInt(m[3], 16);
        for (let c = lo; c <= hi && c - lo < 65_536; c++) map.set(c, String.fromCharCode(base + (c - lo)));
      } else {
        const list = [...must(m[4]).matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => uni(must(x[1])));
        for (let c = lo; c <= hi && c - lo < list.length; c++) map.set(c, must(list[c - lo]));
      }
    }
  }
  return map;
}

const ref = (dict: string, key: string): number | null => {
  const m = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`).exec(dict);
  return m ? Number(m[1]) : null;
};

/** Font name (as a page's resources call it) to its ToUnicode map, across every font dictionary in the file. */
function fontMaps(objs: Map<number, Obj>): Map<string, Map<number, string>> {
  const byObj = new Map<number, Map<number, string>>();
  for (const o of objs.values()) {
    if (!/\/Type\s*\/Font\b/.test(o.dict)) continue;
    const tu = ref(o.dict, "ToUnicode");
    const cm = tu != null ? objs.get(tu)?.stream : null;
    if (cm) byObj.set(o.id, cmapOf(cm.toString("latin1")));
  }
  const byName = new Map<string, Map<number, string>>();
  for (const o of objs.values()) {
    // Resource dictionaries name fonts as /F7 12 0 R inside a /Font << ... >> entry.
    for (const f of o.dict.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
      for (const m of must(f[1]).matchAll(/\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+\d+\s+R/g)) {
        const map = byObj.get(Number(m[2]));
        if (map) byName.set(must(m[1]), map);
      }
    }
  }
  return byName;
}

function decode(hexOrLit: string, isHex: boolean, map: Map<number, string> | undefined): string {
  if (!isHex) return hexOrLit.replace(/\\([()\\])/g, "$1");
  let out = "";
  const hex = hexOrLit.replace(/\s+/g, "");
  for (let i = 0; i + 4 <= hex.length; i += 4) {
    const code = parseInt(hex.slice(i, i + 4), 16);
    out += map?.get(code) ?? "";
  }
  return out;
}

/** Every piece of text in the file, page by page, in the order the file draws it. */
export function pdfPieces(input: Uint8Array): PdfPiece[] {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("pdf_not_a_pdf");
  const objs = objects(buf);
  const fonts = fontMaps(objs);
  const pieces: PdfPiece[] = [];
  let page = 0;
  for (const o of [...objs.values()].sort((a, b) => a.id - b.id)) {
    const src = o.stream?.toString("latin1");
    if (!src || !/\bBT\b/.test(src) || !/T[jJ]\b/.test(src)) continue;
    // A CMap stream also holds "BT"-free text; a content stream is the one with text operators and a font choice.
    if (!/\/[A-Za-z0-9_.+-]+\s+[\d.]+\s+Tf\b/.test(src)) continue;
    page++;
    let font: Map<number, string> | undefined;
    for (const bt of src.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)) {
      let x = 0;
      let y = 0;
      let lx = 0;
      let ly = 0;
      // In a TJ array a "(" or "<" always opens a string, so the catch-all for numbers and spaces leaves them out:
      // overlapping alternatives backtrack exponentially on a run of "()" with no closing "]" (CodeQL js/redos).
      const tokens = must(bt[1]).matchAll(/\/([A-Za-z0-9_.+-]+)\s+[\d.]+\s+Tf|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|(-?[\d.]+)\s+(-?[\d.]+)\s+T[dD]|<([0-9a-fA-F\s]*)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:<[0-9a-fA-F\s]*>|\((?:\\.|[^\\)])*\)|[^\]<(])*)\]\s*TJ/g);
      for (const t of tokens) {
        if (t[1] != null) font = fonts.get(t[1]);
        else if (t[2] != null) { lx = Number(t[6]); ly = Number(t[7]); x = lx; y = ly; }
        else if (t[8] != null) { lx += Number(t[8]); ly += Number(t[9]); x = lx; y = ly; }
        else if (t[10] != null) pieces.push({ page, x, y, text: decode(t[10], true, font) });
        else if (t[11] != null) pieces.push({ page, x, y, text: decode(t[11], false, font) });
        else if (t[12] != null) {
          let text = "";
          for (const part of t[12].matchAll(/<([0-9a-fA-F\s]*)>|\(((?:\\.|[^\\)])*)\)/g)) text += part[1] != null ? decode(part[1], true, font) : decode(must(part[2]), false, font);
          pieces.push({ page, x, y, text });
        }
      }
    }
  }
  if (!pieces.length) throw new Error("pdf_no_text");
  return pieces;
}

/**
 * Pieces gathered into rows of cells. A cell is a run: pieces drawn one after another on the same baseline, each a
 * little to the right of the one before (one glyph per Tj is common). Runs are built in the order the file draws
 * them, never by sorting glyphs along the row, because two cells can overlap on the page (a year printed over the
 * first column) and sorting would shuffle their digits together. A row is every run on one baseline (within
 * `tolerance` units), left to right by where each run starts.
 */
export function pdfRows(pieces: PdfPiece[], opts: { tolerance?: number; gap?: number } = {}): { page: number; y: number; cells: { x: number; text: string }[] }[] {
  const tol = opts.tolerance ?? 2;
  const gap = opts.gap ?? 14;
  type Run = { page: number; y: number; x: number; last: number; text: string };
  const runs: Run[] = [];
  let cur: Run | null = null;
  for (const p of pieces) {
    if (!p.text) continue;
    if (cur && cur.page === p.page && Math.abs(cur.y - p.y) <= tol && p.x >= cur.last && p.x - cur.last <= gap) {
      cur.text += p.text;
      cur.last = p.x;
      continue;
    }
    cur = { page: p.page, y: p.y, x: p.x, last: p.x, text: p.text };
    runs.push(cur);
  }
  const rows: { page: number; y: number; cells: { x: number; text: string }[] }[] = [];
  for (const r of runs) {
    const text = r.text.trim();
    if (!text) continue;
    const row = rows.find((w) => w.page === r.page && Math.abs(w.y - r.y) <= tol);
    if (row) row.cells.push({ x: r.x, text });
    else rows.push({ page: r.page, y: r.y, cells: [{ x: r.x, text }] });
  }
  for (const row of rows) row.cells.sort((a, b) => a.x - b.x);
  return rows.sort((a, b) => a.page - b.page || a.y - b.y);
}
