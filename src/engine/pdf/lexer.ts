/**
 * Content-stream lexer and operation parser.
 *
 * Every operation keeps the byte span it was read from so the rewriter can
 * splice replacements into the original bytes and leave everything else
 * byte-for-byte untouched.
 */

export type Operand =
  | { t: 'num'; v: number; raw: string }
  | { t: 'str'; v: Uint8Array; hex: boolean }
  | { t: 'name'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'null' }
  | { t: 'arr'; v: Operand[] }
  | { t: 'dict'; v: Map<string, Operand> };

export interface Operation {
  op: string;
  operands: Operand[];
  /** Byte offset where the first operand (or the operator) starts. */
  start: number;
  /** Byte offset just past the operator keyword (or inline image end). */
  end: number;
}

const WS = new Uint8Array(256);
for (const c of [0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]) WS[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1;

const isRegular = (c: number) => !WS[c] && !DELIM[c];

class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array) {}

  skipWs(): void {
    const b = this.b;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (WS[c]) this.pos++;
      else if (c === 0x25 /* % */) {
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++;
      } else break;
    }
  }

  readLiteralString(): Uint8Array {
    const b = this.b;
    const out: number[] = [];
    let depth = 1;
    this.pos++; // (
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 0x5c /* \ */) {
        const n = b[this.pos++];
        switch (n) {
          case 0x6e: out.push(0x0a); break; // n
          case 0x72: out.push(0x0d); break; // r
          case 0x74: out.push(0x09); break; // t
          case 0x62: out.push(0x08); break; // b
          case 0x66: out.push(0x0c); break; // f
          case 0x28: case 0x29: case 0x5c: out.push(n); break;
          case 0x0d:
            if (b[this.pos] === 0x0a) this.pos++;
            break;
          case 0x0a: break;
          default:
            if (n >= 0x30 && n <= 0x37) {
              let v = n - 0x30;
              for (let k = 0; k < 2; k++) {
                const d = b[this.pos];
                if (d >= 0x30 && d <= 0x37) {
                  v = v * 8 + (d - 0x30);
                  this.pos++;
                } else break;
              }
              out.push(v & 0xff);
            } else if (n !== undefined) out.push(n);
        }
      } else if (c === 0x28) {
        depth++;
        out.push(c);
      } else if (c === 0x29) {
        depth--;
        if (depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return Uint8Array.from(out);
  }

  readHexString(): Uint8Array {
    const b = this.b;
    this.pos++; // <
    const digits: number[] = [];
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const c = b[this.pos++];
      const v = hexVal(c);
      if (v >= 0) digits.push(v);
    }
    this.pos++; // >
    if (digits.length % 2) digits.push(0);
    const out = new Uint8Array(digits.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = (digits[2 * i] << 4) | digits[2 * i + 1];
    return out;
  }

  readName(): string {
    const b = this.b;
    this.pos++; // /
    let s = '';
    while (this.pos < b.length && isRegular(b[this.pos])) {
      const c = b[this.pos++];
      if (c === 0x23 /* # */ && hexVal(b[this.pos]) >= 0 && hexVal(b[this.pos + 1]) >= 0) {
        s += String.fromCharCode((hexVal(b[this.pos]) << 4) | hexVal(b[this.pos + 1]));
        this.pos += 2;
      } else s += String.fromCharCode(c);
    }
    return s;
  }

  readKeyword(): string {
    const b = this.b;
    const s = this.pos;
    while (this.pos < b.length && isRegular(b[this.pos])) this.pos++;
    let out = '';
    for (let i = s; i < this.pos; i++) out += String.fromCharCode(b[i]);
    return out;
  }
}

function hexVal(c: number): number {
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x41 && c <= 0x46) return c - 0x37;
  if (c >= 0x61 && c <= 0x66) return c - 0x57;
  return -1;
}

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** Reads one operand-or-operator token. Returns a string for operators. */
function readToken(r: Reader): Operand | string | typeof ARR_END | typeof DICT_END | null {
  r.skipWs();
  const b = r.b;
  if (r.pos >= b.length) return null;
  const c = b[r.pos];
  switch (c) {
    case 0x28:
      return { t: 'str', v: r.readLiteralString(), hex: false };
    case 0x3c:
      if (b[r.pos + 1] === 0x3c) {
        r.pos += 2;
        const map = new Map<string, Operand>();
        for (;;) {
          const k = readToken(r);
          if (k === DICT_END || k === null) break;
          if (typeof k === 'object' && k.t === 'name') {
            const v = readToken(r);
            if (v === DICT_END || v === null) break;
            if (typeof v === 'object') map.set(k.v, v as Operand);
          }
        }
        return { t: 'dict', v: map };
      }
      return { t: 'str', v: r.readHexString(), hex: true };
    case 0x3e:
      if (b[r.pos + 1] === 0x3e) {
        r.pos += 2;
        return DICT_END;
      }
      r.pos++;
      return readToken(r);
    case 0x5b: {
      r.pos++;
      const arr: Operand[] = [];
      for (;;) {
        const t = readToken(r);
        if (t === ARR_END || t === null) break;
        if (typeof t === 'object') arr.push(t);
      }
      return { t: 'arr', v: arr };
    }
    case 0x5d:
      r.pos++;
      return ARR_END;
    case 0x2f:
      return { t: 'name', v: r.readName() };
    case 0x7b:
    case 0x7d:
      r.pos++;
      return c === 0x7b ? '{' : '}';
    case 0x29:
      r.pos++;
      return readToken(r);
    default: {
      const kw = r.readKeyword();
      if (kw === '') {
        r.pos++;
        return readToken(r);
      }
      if (NUM_RE.test(kw)) return { t: 'num', v: parseFloat(kw), raw: kw };
      if (/^[+-]?\d*\.?\d*$/.test(kw) && /\d/.test(kw)) return { t: 'num', v: parseFloat(kw) || 0, raw: kw };
      if (kw === 'true' || kw === 'false') return { t: 'bool', v: kw === 'true' };
      if (kw === 'null') return { t: 'null' };
      return kw;
    }
  }
}
const ARR_END = Symbol('arr-end');
const DICT_END = Symbol('dict-end');

/** Parses a decoded content stream into operations with byte spans. */
export function parseContent(bytes: Uint8Array): Operation[] {
  const r = new Reader(bytes);
  const ops: Operation[] = [];
  let operands: Operand[] = [];
  let start = -1;
  for (;;) {
    r.skipWs();
    const tokStart = r.pos;
    const t = readToken(r);
    if (t === null) break;
    if (t === ARR_END || t === DICT_END) continue;
    if (typeof t === 'string') {
      if (t === 'BI') {
        // Inline image: BI <dict pairs> ID <binary> EI
        const s = start < 0 ? tokStart : start;
        skipInlineImage(r);
        ops.push({ op: 'BI', operands: [], start: s, end: r.pos });
      } else {
        ops.push({ op: t, operands, start: start < 0 ? tokStart : start, end: r.pos });
      }
      operands = [];
      start = -1;
    } else {
      if (start < 0) start = tokStart;
      operands.push(t);
    }
  }
  return ops;
}

function skipInlineImage(r: Reader): void {
  const b = r.b;
  // Skip the dictionary tokens up to ID.
  for (;;) {
    const t = readToken(r);
    if (t === null) return;
    if (t === 'ID') break;
  }
  r.pos++; // single whitespace after ID
  // Find EI delimited by whitespace on both sides, followed by a plausible operator or EOF.
  while (r.pos < b.length) {
    if (
      b[r.pos] === 0x45 &&
      b[r.pos + 1] === 0x49 &&
      (r.pos === 0 || WS[b[r.pos - 1]]) &&
      (r.pos + 2 >= b.length || WS[b[r.pos + 2]] || DELIM[b[r.pos + 2]])
    ) {
      r.pos += 2;
      return;
    }
    r.pos++;
  }
}

/* ------------------------------------------------------------------ */
/* Serialisation helpers                                               */
/* ------------------------------------------------------------------ */

export function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Math.abs(n) < 1e-7) return '0';
  const r = Math.round(n * 1e5) / 1e5;
  let s = r.toFixed(5);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

export function hexString(bytes: Uint8Array): string {
  let s = '<';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s + '>';
}

export function literalString(bytes: Uint8Array): string {
  let s = '(';
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += '\\' + String.fromCharCode(b);
    else if (b >= 0x20 && b < 0x7f) s += String.fromCharCode(b);
    else s += '\\' + b.toString(8).padStart(3, '0');
  }
  return s + ')';
}

export function writeOperand(o: Operand): string {
  switch (o.t) {
    case 'num':
      return o.raw;
    case 'str':
      return o.hex ? hexString(o.v) : literalString(o.v);
    case 'name':
      return '/' + escapeName(o.v);
    case 'bool':
      return o.v ? 'true' : 'false';
    case 'null':
      return 'null';
    case 'arr':
      return '[' + o.v.map(writeOperand).join(' ') + ']';
    case 'dict': {
      let s = '<<';
      for (const [k, v] of o.v) s += '/' + escapeName(k) + ' ' + writeOperand(v) + ' ';
      return s + '>>';
    }
  }
}

export function escapeName(n: string): string {
  let s = '';
  for (let i = 0; i < n.length; i++) {
    const c = n.charCodeAt(i);
    if (c < 0x21 || c > 0x7e || DELIM[c] || c === 0x23) s += '#' + c.toString(16).padStart(2, '0');
    else s += n[i];
  }
  return s;
}

export const latin1 = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
};
