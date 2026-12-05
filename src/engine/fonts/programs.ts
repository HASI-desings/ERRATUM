/**
 * Minimal, defensive parsers for embedded font programs. They answer the
 * questions the editor needs: does the font contain a glyph for X, what is
 * its advance, and what are the font's x-height and cap height.
 */
import { CFF_STANDARD_STRINGS } from './cffStrings';
import { StandardEncoding } from './encodings';

export interface GlyphBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

export interface FontProgram {
  kind: 'truetype' | 'cff' | 'type1';
  unitsPerEm: number;
  numGlyphs: number;
  /** TrueType: glyph has outline data. */
  hasOutline(gid: number): boolean;
  /** TrueType: look up a cmap subtable (platform, encoding). */
  cmapLookup(platform: number, encoding: number, code: number): number;
  hasCmap(platform: number, encoding: number): boolean;
  advance(gid: number): number | undefined;
  bbox(gid: number): GlyphBox | undefined;
  /** CFF / Type1 glyph names. */
  glyphNames?: Set<string>;
  /** CFF CID-keyed fonts: set of CIDs present. */
  cids?: Set<number>;
  /** Built-in encoding (code -> glyph name) for CFF/Type1. */
  builtInEncoding?: Map<number, string>;
  xHeight?: number;
  capHeight?: number;
  /** Glyph name for gid (TrueType post table) */
  gidForName?(name: string): number | undefined;
}

/* ------------------------------------------------------------------ */
/* TrueType / OpenType                                                  */
/* ------------------------------------------------------------------ */

class Bin {
  readonly v: DataView;
  constructor(readonly b: Uint8Array) {
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  u8(o: number) {
    return o < this.b.length ? this.b[o] : 0;
  }
  u16(o: number) {
    return o + 2 <= this.b.length ? this.v.getUint16(o) : 0;
  }
  i16(o: number) {
    return o + 2 <= this.b.length ? this.v.getInt16(o) : 0;
  }
  u32(o: number) {
    return o + 4 <= this.b.length ? this.v.getUint32(o) : 0;
  }
  tag(o: number) {
    return String.fromCharCode(this.u8(o), this.u8(o + 1), this.u8(o + 2), this.u8(o + 3));
  }
}

interface CmapSub {
  platform: number;
  encoding: number;
  lookup: (code: number) => number;
}

function parseCmapSubtable(bin: Bin, off: number): ((code: number) => number) | undefined {
  const format = bin.u16(off);
  switch (format) {
    case 0:
      return (c) => (c >= 0 && c < 256 ? bin.u8(off + 6 + c) : 0);
    case 4: {
      const segX2 = bin.u16(off + 6);
      const segs = segX2 / 2;
      const endO = off + 14;
      const startO = endO + segX2 + 2;
      const deltaO = startO + segX2;
      const rangeO = deltaO + segX2;
      return (c) => {
        for (let i = 0; i < segs; i++) {
          const end = bin.u16(endO + i * 2);
          if (c > end) continue;
          const start = bin.u16(startO + i * 2);
          if (c < start) return 0;
          const delta = bin.i16(deltaO + i * 2);
          const ro = bin.u16(rangeO + i * 2);
          if (ro === 0) return (c + delta) & 0xffff;
          const gOff = rangeO + i * 2 + ro + (c - start) * 2;
          const g = bin.u16(gOff);
          return g === 0 ? 0 : (g + delta) & 0xffff;
        }
        return 0;
      };
    }
    case 6: {
      const first = bin.u16(off + 6);
      const count = bin.u16(off + 8);
      return (c) => (c >= first && c < first + count ? bin.u16(off + 10 + (c - first) * 2) : 0);
    }
    case 12: {
      const n = bin.u32(off + 12);
      return (c) => {
        for (let i = 0; i < n; i++) {
          const g = off + 16 + i * 12;
          const s = bin.u32(g), e = bin.u32(g + 4);
          if (c >= s && c <= e) return bin.u32(g + 8) + (c - s);
        }
        return 0;
      };
    }
    default:
      return undefined;
  }
}

export function parseTrueType(bytes: Uint8Array): FontProgram | undefined {
  const bin = new Bin(bytes);
  const sfnt = bin.tag(0);
  let base = 0;
  if (sfnt === 'ttcf') base = bin.u32(12);
  const ver = bin.u32(base);
  if (ver !== 0x00010000 && bin.tag(base) !== 'true' && bin.tag(base) !== 'OTTO') return undefined;
  const numTables = bin.u16(base + 4);
  const tables = new Map<string, { off: number; len: number }>();
  for (let i = 0; i < numTables; i++) {
    const r = base + 12 + i * 16;
    tables.set(bin.tag(r), { off: bin.u32(r + 8), len: bin.u32(r + 12) });
  }
  const head = tables.get('head');
  const unitsPerEm = head ? bin.u16(head.off + 18) || 1000 : 1000;
  const indexToLoc = head ? bin.i16(head.off + 50) : 0;
  const maxp = tables.get('maxp');
  const numGlyphs = maxp ? bin.u16(maxp.off + 4) : 0;

  const subs: CmapSub[] = [];
  const cmap = tables.get('cmap');
  if (cmap) {
    const n = bin.u16(cmap.off + 2);
    for (let i = 0; i < n; i++) {
      const r = cmap.off + 4 + i * 8;
      const lookup = parseCmapSubtable(bin, cmap.off + bin.u32(r + 4));
      if (lookup) subs.push({ platform: bin.u16(r), encoding: bin.u16(r + 2), lookup });
    }
  }

  const loca = tables.get('loca');
  const glyf = tables.get('glyf');
  const locaAt = (gid: number): number => {
    if (!loca) return 0;
    return indexToLoc === 0 ? bin.u16(loca.off + gid * 2) * 2 : bin.u32(loca.off + gid * 4);
  };

  const hhea = tables.get('hhea');
  const hmtx = tables.get('hmtx');
  const numHMetrics = hhea ? bin.u16(hhea.off + 34) : 0;

  // post table glyph names (format 2) for TrueType fonts addressed by name.
  let nameToGid: Map<string, number> | undefined;
  const post = tables.get('post');
  const buildPostNames = () => {
    if (nameToGid || !post) return nameToGid;
    nameToGid = new Map();
    if (bin.u32(post.off) !== 0x00020000) return nameToGid;
    const n = bin.u16(post.off + 32);
    const idxO = post.off + 34;
    let p = idxO + n * 2;
    const custom: string[] = [];
    const end = post.off + post.len;
    while (p < end) {
      const len = bin.u8(p);
      let s = '';
      for (let k = 0; k < len; k++) s += String.fromCharCode(bin.u8(p + 1 + k));
      custom.push(s);
      p += 1 + len;
    }
    for (let g = 0; g < n; g++) {
      const idx = bin.u16(idxO + g * 2);
      const name = idx < 258 ? MAC_GLYPH_NAMES[idx] : custom[idx - 258];
      if (name && !nameToGid.has(name)) nameToGid.set(name, g);
    }
    return nameToGid;
  };

  const os2 = tables.get('OS/2');
  let xHeight: number | undefined;
  let capHeight: number | undefined;
  if (os2 && bin.u16(os2.off) >= 2 && os2.len >= 90) {
    xHeight = bin.i16(os2.off + 86) || undefined;
    capHeight = bin.i16(os2.off + 88) || undefined;
  }

  const isCff = tables.has('CFF ');
  let cffProg: FontProgram | undefined;
  if (isCff) {
    const c = tables.get('CFF ');
    if (c) cffProg = parseCFF(bytes.subarray(c.off, c.off + c.len));
  }

  const prog: FontProgram = {
    kind: isCff ? 'cff' : 'truetype',
    unitsPerEm,
    numGlyphs,
    hasOutline(gid) {
      if (gid <= 0 || (numGlyphs && gid >= numGlyphs)) return false;
      if (isCff) return true;
      if (!loca || !glyf) return true;
      return locaAt(gid + 1) > locaAt(gid);
    },
    hasCmap(p, e) {
      return subs.some((s) => s.platform === p && s.encoding === e);
    },
    cmapLookup(p, e, code) {
      const s = subs.find((x) => x.platform === p && x.encoding === e);
      return s ? s.lookup(code) : 0;
    },
    advance(gid) {
      if (!hmtx || !numHMetrics) return undefined;
      const i = Math.min(gid, numHMetrics - 1);
      return (bin.u16(hmtx.off + i * 4) * 1000) / unitsPerEm;
    },
    bbox(gid) {
      if (!glyf || !loca || !prog.hasOutline(gid)) return undefined;
      const o = glyf.off + locaAt(gid);
      return { xMin: bin.i16(o + 2), yMin: bin.i16(o + 4), xMax: bin.i16(o + 6), yMax: bin.i16(o + 8) };
    },
    gidForName(name) {
      return buildPostNames()?.get(name);
    },
    xHeight,
    capHeight,
    glyphNames: cffProg?.glyphNames,
    cids: cffProg?.cids,
  };
  if (xHeight === undefined || capHeight === undefined) {
    const uni = (cp: number) => prog.cmapLookup(3, 1, cp) || prog.cmapLookup(0, 3, cp) || prog.cmapLookup(1, 0, cp);
    const measure = (chars: string) => {
      for (const ch of chars) {
        const b = prog.bbox(uni(ch.charCodeAt(0)));
        if (b && b.yMax > 0) return b.yMax;
      }
      return undefined;
    };
    prog.xHeight ??= measure('xvwzuno');
    prog.capHeight ??= measure('HIEFTLZ');
  }
  return prog;
}

/* ------------------------------------------------------------------ */
/* CFF (bare, from FontFile3/Type1C or CIDFontType0C)                  */
/* ------------------------------------------------------------------ */

function readIndex(bin: Bin, off: number): { items: [number, number][]; end: number } {
  const count = bin.u16(off);
  if (count === 0) return { items: [], end: off + 2 };
  const offSize = bin.u8(off + 2);
  const readOff = (i: number) => {
    let v = 0;
    const p = off + 3 + i * offSize;
    for (let k = 0; k < offSize; k++) v = v * 256 + bin.u8(p + k);
    return v;
  };
  const dataStart = off + 3 + (count + 1) * offSize - 1;
  const items: [number, number][] = [];
  for (let i = 0; i < count; i++) items.push([dataStart + readOff(i), dataStart + readOff(i + 1)]);
  return { items, end: dataStart + readOff(count) };
}

function readDict(bin: Bin, start: number, end: number): Map<number, number[]> {
  const dict = new Map<number, number[]>();
  let operands: number[] = [];
  let p = start;
  while (p < end) {
    const b0 = bin.u8(p);
    if (b0 <= 21) {
      let key = b0;
      p++;
      if (b0 === 12) {
        key = 1200 + bin.u8(p);
        p++;
      }
      dict.set(key, operands);
      operands = [];
    } else if (b0 === 28) {
      operands.push(bin.i16(p + 1));
      p += 3;
    } else if (b0 === 29) {
      operands.push(bin.v.getInt32(p + 1));
      p += 5;
    } else if (b0 === 30) {
      // real number, nibble encoded
      let s = '';
      p++;
      outer: for (;;) {
        const byte = bin.u8(p++);
        for (const nib of [byte >> 4, byte & 15]) {
          if (nib === 15) break outer;
          s += ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', 'E', 'E-', '', '-'][nib];
        }
        if (p >= end) break;
      }
      operands.push(parseFloat(s));
    } else if (b0 >= 32 && b0 <= 246) {
      operands.push(b0 - 139);
      p++;
    } else if (b0 >= 247 && b0 <= 250) {
      operands.push((b0 - 247) * 256 + bin.u8(p + 1) + 108);
      p += 2;
    } else if (b0 >= 251 && b0 <= 254) {
      operands.push(-(b0 - 251) * 256 - bin.u8(p + 1) - 108);
      p += 2;
    } else p++;
  }
  return dict;
}

export function parseCFF(bytes: Uint8Array): FontProgram | undefined {
  try {
    const bin = new Bin(bytes);
    const hdrSize = bin.u8(2);
    const names = readIndex(bin, hdrSize);
    const tops = readIndex(bin, names.end);
    const strings = readIndex(bin, tops.end);
    if (!tops.items.length) return undefined;
    const top = readDict(bin, tops.items[0][0], tops.items[0][1]);
    const sid = (id: number): string => {
      if (id < CFF_STANDARD_STRINGS.length) return CFF_STANDARD_STRINGS[id];
      const it = strings.items[id - CFF_STANDARD_STRINGS.length];
      if (!it) return '';
      let s = '';
      for (let i = it[0]; i < it[1]; i++) s += String.fromCharCode(bin.u8(i));
      return s;
    };
    const csOff = top.get(17)?.[0];
    if (csOff === undefined) return undefined;
    const nGlyphs = bin.u16(csOff);
    const isCID = top.has(1230);
    const charsetOff = top.get(15)?.[0] ?? 0;
    const gidToSid: number[] = [0];
    if (charsetOff > 2) {
      const fmt = bin.u8(charsetOff);
      let p = charsetOff + 1;
      if (fmt === 0) {
        for (let g = 1; g < nGlyphs; g++, p += 2) gidToSid.push(bin.u16(p));
      } else {
        while (gidToSid.length < nGlyphs && p < bytes.length) {
          const first = bin.u16(p);
          const left = fmt === 1 ? bin.u8(p + 2) : bin.u16(p + 2);
          p += fmt === 1 ? 3 : 4;
          for (let k = 0; k <= left && gidToSid.length < nGlyphs; k++) gidToSid.push(first + k);
        }
      }
    } else {
      for (let g = 1; g < nGlyphs; g++) gidToSid.push(g); // ISOAdobe
    }
    const prog: FontProgram = {
      kind: 'cff',
      unitsPerEm: 1000,
      numGlyphs: nGlyphs,
      hasOutline: (gid) => gid > 0 && gid < nGlyphs,
      hasCmap: () => false,
      cmapLookup: () => 0,
      advance: () => undefined,
      bbox: () => undefined,
    };
    if (isCID) {
      prog.cids = new Set(gidToSid);
    } else {
      prog.glyphNames = new Set(gidToSid.map(sid));
      // Built-in encoding.
      const encOff = top.get(16)?.[0] ?? 0;
      const enc = new Map<number, string>();
      if (encOff === 0) {
        StandardEncoding.forEach((n, c) => n && prog.glyphNames?.has(n) && enc.set(c, n));
      } else if (encOff > 1) {
        const fmt = bin.u8(encOff) & 0x7f;
        const hasSupp = (bin.u8(encOff) & 0x80) !== 0;
        let p = encOff + 1;
        if (fmt === 0) {
          const n = bin.u8(p++);
          for (let g = 1; g <= n; g++) enc.set(bin.u8(p++), sid(gidToSid[g]));
        } else if (fmt === 1) {
          const nRanges = bin.u8(p++);
          let g = 1;
          for (let r = 0; r < nRanges; r++) {
            const first = bin.u8(p), left = bin.u8(p + 1);
            p += 2;
            for (let k = 0; k <= left; k++) enc.set(first + k, sid(gidToSid[g++]));
          }
        }
        if (hasSupp) {
          const n = bin.u8(p++);
          for (let k = 0; k < n; k++, p += 3) enc.set(bin.u8(p), sid(bin.u16(p + 1)));
        }
      }
      prog.builtInEncoding = enc;
    }
    return prog;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Type 1 (FontFile)                                                    */
/* ------------------------------------------------------------------ */

function eexecDecrypt(data: Uint8Array, key: number, discard: number): Uint8Array {
  const out = new Uint8Array(Math.max(0, data.length - discard));
  let r = key;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    const p = c ^ (r >> 8);
    r = ((c + r) * 52845 + 22719) & 0xffff;
    if (i >= discard) out[i - discard] = p;
  }
  return out;
}

export function parseType1(bytes: Uint8Array, length1?: number): FontProgram | undefined {
  try {
    let b = bytes;
    // Strip PFB segment headers if present.
    if (b[0] === 0x80) {
      const parts: Uint8Array[] = [];
      let p = 0;
      while (p < b.length && b[p] === 0x80 && b[p + 1] !== 3) {
        const len = b[p + 2] | (b[p + 3] << 8) | (b[p + 4] << 16) | (b[p + 5] << 24);
        parts.push(b.subarray(p + 6, p + 6 + len));
        p += 6 + len;
      }
      length1 = parts[0]?.length;
      const total = parts.reduce((s, x) => s + x.length, 0);
      const merged = new Uint8Array(total);
      let o = 0;
      for (const x of parts) {
        merged.set(x, o);
        o += x.length;
      }
      b = merged;
    }
    const clearText = new TextDecoder('latin1').decode(b.subarray(0, length1 ?? b.length));
    let eexecStart = length1 ?? clearText.indexOf('eexec') + 5;
    if (length1 === undefined) {
      while (eexecStart < b.length && (b[eexecStart] === 0x0d || b[eexecStart] === 0x0a || b[eexecStart] === 0x20)) eexecStart++;
    }
    let enc = b.subarray(eexecStart);
    // Hex-encoded eexec section?
    const isHex = enc.length >= 4 && Array.from(enc.subarray(0, 4)).every((c) => /[0-9A-Fa-f\s]/.test(String.fromCharCode(c)));
    if (isHex) {
      const s = new TextDecoder('latin1').decode(enc).replace(/[^0-9A-Fa-f]/g, '');
      const bin = new Uint8Array(s.length >> 1);
      for (let i = 0; i < bin.length; i++) bin[i] = parseInt(s.substr(i * 2, 2), 16);
      enc = bin;
    }
    const dec = eexecDecrypt(enc, 55665, 4);
    const priv = new TextDecoder('latin1').decode(dec);
    const names = new Set<string>();
    const csIdx = priv.indexOf('/CharStrings');
    if (csIdx >= 0) {
      const re = /\/([^\s/[\]{}()<>]+)\s+(\d+)\s+(RD|-\|)\s/g;
      re.lastIndex = csIdx + 12;
      let m: RegExpExecArray | null;
      while ((m = re.exec(priv))) {
        names.add(m[1]);
        re.lastIndex = m.index + m[0].length + parseInt(m[2], 10);
      }
    }
    const builtIn = new Map<number, string>();
    if (/\/Encoding\s+StandardEncoding/.test(clearText)) {
      StandardEncoding.forEach((n, c) => n && builtIn.set(c, n));
    } else {
      const re = /dup\s+(\d+)\s*\/([^\s/[\]{}()<>]+)\s+put/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(clearText))) builtIn.set(parseInt(m[1], 10), m[2]);
    }
    return {
      kind: 'type1',
      unitsPerEm: 1000,
      numGlyphs: names.size,
      glyphNames: names,
      builtInEncoding: builtIn,
      hasOutline: () => true,
      hasCmap: () => false,
      cmapLookup: () => 0,
      advance: () => undefined,
      bbox: () => undefined,
    };
  } catch {
    return undefined;
  }
}

/** The 258 standard Macintosh glyph names used by the TrueType post table. */
const MAC_GLYPH_NAMES: readonly string[] = (
  '.notdef .null nonmarkingreturn space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft ' +
  'parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon ' +
  'semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft ' +
  'backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z ' +
  'braceleft bar braceright asciitilde Adieresis Aring Ccedilla Eacute Ntilde Odieresis Udieresis aacute agrave ' +
  'acircumflex adieresis atilde aring ccedilla eacute egrave ecircumflex edieresis iacute igrave icircumflex ' +
  'idieresis ntilde oacute ograve ocircumflex odieresis otilde uacute ugrave ucircumflex udieresis dagger degree ' +
  'cent sterling section bullet paragraph germandbls registered copyright trademark acute dieresis notequal AE ' +
  'Oslash infinity plusminus lessequal greaterequal yen mu partialdiff summation product pi integral ordfeminine ' +
  'ordmasculine Omega ae oslash questiondown exclamdown logicalnot radical florin approxequal Delta guillemotleft ' +
  'guillemotright ellipsis nonbreakingspace Agrave Atilde Otilde OE oe endash emdash quotedblleft quotedblright ' +
  'quoteleft quoteright divide lozenge ydieresis Ydieresis fraction currency guilsinglleft guilsinglright fi fl ' +
  'daggerdbl periodcentered quotesinglbase quotedblbase perthousand Acircumflex Ecircumflex Aacute Edieresis ' +
  'Egrave Iacute Icircumflex Idieresis Igrave Oacute Ocircumflex apple Ograve Uacute Ucircumflex Ugrave dotlessi ' +
  'circumflex tilde macron breve dotaccent ring cedilla hungarumlaut ogonek caron Lslash lslash Scaron scaron ' +
  'Zcaron zcaron brokenbar Eth eth Yacute yacute Thorn thorn minus multiply onesuperior twosuperior threesuperior ' +
  'onehalf onequarter threequarters franc Gbreve gbreve Idotaccent Scedilla scedilla Cacute cacute Ccaron ccaron dcroat'
).split(' ');
