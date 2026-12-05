/**
 * Parsers for embedded CMaps: ToUnicode maps and CID encoding CMaps.
 */
import { parseContent, type Operand } from '../pdf/lexer';

export interface CodespaceRange {
  bytes: number;
  low: number;
  high: number;
}

export interface ParsedCMap {
  codespace: CodespaceRange[];
  /** code -> unicode string (ToUnicode) */
  unicode: Map<number, string>;
  /** code -> CID (encoding CMaps) */
  cid: Map<number, number>;
  cidRanges: { low: number; high: number; cid: number; bytes: number }[];
  vertical: boolean;
  useCMap?: string;
}

const bytesToInt = (b: Uint8Array): number => {
  let v = 0;
  for (const x of b) v = v * 256 + x;
  return v;
};

export function utf16beToString(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
  if (b.length % 2 === 1) s += String.fromCharCode(b[b.length - 1]);
  return s;
}

function incrementUtf16(dst: Uint8Array, offset: number): string {
  // Adds offset to the last UTF-16 code unit of dst.
  const copy = dst.slice();
  if (copy.length >= 2) {
    let v = (copy[copy.length - 2] << 8) | copy[copy.length - 1];
    v += offset;
    copy[copy.length - 2] = (v >> 8) & 0xff;
    copy[copy.length - 1] = v & 0xff;
  } else if (copy.length === 1) copy[0] += offset;
  return utf16beToString(copy);
}

export function parseCMap(bytes: Uint8Array): ParsedCMap {
  const ops = parseContent(bytes);
  const res: ParsedCMap = { codespace: [], unicode: new Map(), cid: new Map(), cidRanges: [], vertical: false };
  // The CMap syntax is PostScript; operands accumulate between keywords. Our
  // parser groups operands with the keyword that follows them.
  for (const o of ops) {
    const a = o.operands;
    switch (o.op) {
      case 'endcodespacerange':
        for (let i = 0; i + 1 < a.length; i += 2) {
          const lo = a[i], hi = a[i + 1];
          if (lo.t === 'str' && hi.t === 'str')
            res.codespace.push({ bytes: lo.v.length, low: bytesToInt(lo.v), high: bytesToInt(hi.v) });
        }
        break;
      case 'endbfchar':
        for (let i = 0; i + 1 < a.length; i += 2) {
          const src = a[i], dst = a[i + 1];
          if (src.t !== 'str') continue;
          const code = bytesToInt(src.v);
          if (dst.t === 'str') res.unicode.set(code, utf16beToString(dst.v));
          else if (dst.t === 'name') res.unicode.set(code, dst.v);
          if (!res.codespace.length) res.codespace.push({ bytes: src.v.length, low: 0, high: 256 ** src.v.length - 1 });
        }
        break;
      case 'endbfrange':
        for (let i = 0; i + 2 < a.length; i += 3) {
          const lo = a[i], hi = a[i + 1], dst: Operand = a[i + 2];
          if (lo.t !== 'str' || hi.t !== 'str') continue;
          const l = bytesToInt(lo.v), h = bytesToInt(hi.v);
          if (h - l > 0xffff) continue;
          if (dst.t === 'str') {
            for (let c = l; c <= h; c++) res.unicode.set(c, incrementUtf16(dst.v, c - l));
          } else if (dst.t === 'arr') {
            for (let c = l; c <= h && c - l < dst.v.length; c++) {
              const d = dst.v[c - l];
              if (d.t === 'str') res.unicode.set(c, utf16beToString(d.v));
            }
          }
          if (!res.codespace.length) res.codespace.push({ bytes: lo.v.length, low: 0, high: 256 ** lo.v.length - 1 });
        }
        break;
      case 'endcidchar':
        for (let i = 0; i + 1 < a.length; i += 2) {
          const src = a[i], dst = a[i + 1];
          if (src.t === 'str' && dst.t === 'num') res.cid.set(bytesToInt(src.v), dst.v);
        }
        break;
      case 'endcidrange':
        for (let i = 0; i + 2 < a.length; i += 3) {
          const lo = a[i], hi = a[i + 1], dst = a[i + 2];
          if (lo.t === 'str' && hi.t === 'str' && dst.t === 'num')
            res.cidRanges.push({ low: bytesToInt(lo.v), high: bytesToInt(hi.v), cid: dst.v, bytes: lo.v.length });
        }
        break;
      case 'usecmap': {
        const n = a[a.length - 1];
        if (n?.t === 'name') res.useCMap = n.v;
        break;
      }
      case 'def': {
        // /WMode 1 def
        if (a.length >= 2 && a[a.length - 2].t === 'name') {
          const k = a[a.length - 2] as { t: 'name'; v: string };
          const v = a[a.length - 1];
          if (k.v === 'WMode' && v.t === 'num') res.vertical = v.v === 1;
        }
        break;
      }
    }
  }
  return res;
}

/** Splits a byte string into character codes according to codespace ranges. */
export function splitCodes(bytes: Uint8Array, codespace: CodespaceRange[]): { code: number; offset: number; len: number }[] {
  const out: { code: number; offset: number; len: number }[] = [];
  if (!codespace.length) {
    for (let i = 0; i < bytes.length; i++) out.push({ code: bytes[i], offset: i, len: 1 });
    return out;
  }
  const maxBytes = Math.max(...codespace.map((c) => c.bytes));
  let i = 0;
  while (i < bytes.length) {
    let matched = false;
    let code = 0;
    for (let n = 1; n <= maxBytes && i + n <= bytes.length; n++) {
      code = code * 256 + bytes[i + n - 1];
      for (const r of codespace) {
        if (r.bytes === n && code >= r.low && code <= r.high) {
          out.push({ code, offset: i, len: n });
          i += n;
          matched = true;
          break;
        }
      }
      if (matched) break;
    }
    if (!matched) {
      // Not in any range: consume the smallest codespace width (spec behaviour).
      const n = Math.min(...codespace.map((c) => c.bytes), bytes.length - i);
      let c = 0;
      for (let k = 0; k < n; k++) c = c * 256 + bytes[i + k];
      out.push({ code: c, offset: i, len: n });
      i += n;
    }
  }
  return out;
}

export function lookupCid(cmap: ParsedCMap, code: number): number {
  const direct = cmap.cid.get(code);
  if (direct !== undefined) return direct;
  for (const r of cmap.cidRanges) if (code >= r.low && code <= r.high) return r.cid + (code - r.low);
  return 0;
}
