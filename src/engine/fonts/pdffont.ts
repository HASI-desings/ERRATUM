/**
 * A PDF font resource, decoded far enough to read text, measure it, and write
 * new text with the very same font program when it has the glyphs.
 */
import { Font as StdFont, type IFontNames } from '@pdf-lib/standard-fonts';
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFStream, type PDFContext } from 'pdf-lib';
import {
  arrayNumbers,
  dictGet,
  getArray,
  getDict,
  getName,
  getNumber,
  getStream,
  resolve,
  streamBytes,
} from '../pdf/objects';
import { lookupCid, parseCMap, splitCodes, type CodespaceRange, type ParsedCMap } from './cmap';
import { baseEncoding, glyphNameToUnicode, StandardEncoding, unicodeToGlyphNames } from './encodings';
import { parseCFF, parseTrueType, parseType1, type FontProgram } from './programs';

export interface FontMetrics {
  /** All values in em (1 = font size). */
  ascent: number;
  descent: number;
  capHeight: number;
  xHeight: number;
  /** Average advance of lowercase letters, em. */
  avgWidth: number;
  stemV: number;
  italicAngle: number;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
  /** True when x-height/cap-height came from the font itself, not estimates. */
  measured: boolean;
}

export interface DecodedCode {
  code: number;
  offset: number;
  len: number;
}

/** The interface every font the interpreter can meet implements. */
export interface TextFont {
  readonly key: string;
  readonly baseFont: string;
  readonly family: string;
  readonly subtype: string;
  readonly isSubset: boolean;
  readonly composite: boolean;
  readonly vertical: boolean;
  readonly isType3: boolean;
  /** Matrix mapping glyph space to text space (Type3 only differs). */
  readonly fontMatrix: readonly number[];
  readonly metrics: FontMetrics;
  decode(bytes: Uint8Array): DecodedCode[];
  unicodeOf(code: number): string;
  /** Horizontal advance w0 for a code, in text-space units per unit font size. */
  widthOf(code: number): number;
  hasGlyph(code: number): boolean;
  /** A code that renders `ch` with this font program, if there is one. */
  encode(ch: string): number | undefined;
  codeBytes(code: number): Uint8Array;
  /** True when Tw applies (single-byte code 32). */
  isWordSpace(code: number): boolean;
}

const STANDARD_ALIASES: Record<string, IFontNames> = {
  Helvetica: 'Helvetica', Arial: 'Helvetica', ArialMT: 'Helvetica',
  'Helvetica-Bold': 'Helvetica-Bold', 'Arial-Bold': 'Helvetica-Bold', 'Arial-BoldMT': 'Helvetica-Bold', 'Arial,Bold': 'Helvetica-Bold',
  'Helvetica-Oblique': 'Helvetica-Oblique', 'Arial-Italic': 'Helvetica-Oblique', 'Arial-ItalicMT': 'Helvetica-Oblique', 'Arial,Italic': 'Helvetica-Oblique',
  'Helvetica-BoldOblique': 'Helvetica-BoldOblique', 'Arial-BoldItalic': 'Helvetica-BoldOblique', 'Arial-BoldItalicMT': 'Helvetica-BoldOblique', 'Arial,BoldItalic': 'Helvetica-BoldOblique',
  'Times-Roman': 'Times-Roman', TimesNewRoman: 'Times-Roman', TimesNewRomanPSMT: 'Times-Roman', 'Times New Roman': 'Times-Roman',
  'Times-Bold': 'Times-Bold', 'TimesNewRoman,Bold': 'Times-Bold', 'TimesNewRomanPS-BoldMT': 'Times-Bold',
  'Times-Italic': 'Times-Italic', 'TimesNewRoman,Italic': 'Times-Italic', 'TimesNewRomanPS-ItalicMT': 'Times-Italic',
  'Times-BoldItalic': 'Times-BoldItalic', 'TimesNewRoman,BoldItalic': 'Times-BoldItalic', 'TimesNewRomanPS-BoldItalicMT': 'Times-BoldItalic',
  Courier: 'Courier', CourierNew: 'Courier', CourierNewPSMT: 'Courier',
  'Courier-Bold': 'Courier-Bold', 'CourierNew,Bold': 'Courier-Bold', 'CourierNewPS-BoldMT': 'Courier-Bold',
  'Courier-Oblique': 'Courier-Oblique', 'CourierNew,Italic': 'Courier-Oblique', 'CourierNewPS-ItalicMT': 'Courier-Oblique',
  'Courier-BoldOblique': 'Courier-BoldOblique', 'CourierNew,BoldItalic': 'Courier-BoldOblique', 'CourierNewPS-BoldItalicMT': 'Courier-BoldOblique',
  Symbol: 'Symbol', ZapfDingbats: 'ZapfDingbats',
};

const stdCache = new Map<string, StdFont>();
function standardFont(name: string): StdFont | undefined {
  const alias = STANDARD_ALIASES[name];
  if (!alias) return undefined;
  let f = stdCache.get(alias);
  if (!f) {
    f = StdFont.load(alias);
    stdCache.set(alias, f);
  }
  return f;
}

// English letter frequencies (%), for frequency-weighted average widths.
export const LETTER_FREQ: Record<string, number> = {
  e: 12.7, t: 9.1, a: 8.2, o: 7.5, i: 7.0, n: 6.7, s: 6.3, h: 6.1, r: 6.0, d: 4.3, l: 4.0, c: 2.8, u: 2.8, m: 2.4,
  w: 2.4, f: 2.2, g: 2.0, y: 2.0, p: 1.9, b: 1.5, v: 1.0, k: 0.8, j: 0.15, x: 0.15, q: 0.1, z: 0.07,
};

const isWhitespace = (s: string) => /^[\s\u00a0\u2000-\u200b\u3000]+$/.test(s);

export function splitSubsetPrefix(name: string): { name: string; subset: boolean } {
  const m = /^[A-Z]{6}\+(.+)$/.exec(name);
  return m ? { name: m[1], subset: true } : { name, subset: false };
}

export function familyOf(baseFont: string): string {
  return baseFont
    .replace(/[-,](Bold|Italic|Oblique|Regular|Roman|Medium|Light|Semibold|SemiBold|Black|Heavy|Book|Demi|Condensed|MT|PS)+.*$/i, '')
    .replace(/(PSMT|PS|MT)$/, '')
    .replace(/[-_,]+$/, '');
}

export class PdfFont implements TextFont {
  readonly baseFont: string;
  readonly family: string;
  readonly subtype: string;
  readonly isSubset: boolean;
  readonly composite: boolean;
  readonly vertical: boolean = false;
  readonly isType3: boolean;
  readonly fontMatrix: readonly number[] = [0.001, 0, 0, 0.001, 0, 0];
  readonly metrics: FontMetrics;

  private readonly codespace: CodespaceRange[];
  private readonly toUnicodeMap?: Map<number, string>;
  private readonly encNames: (string | undefined)[] = [];
  private readonly hasDifferences: boolean = false;
  private readonly widths = new Map<number, number>();
  private readonly firstChar: number = 0;
  private readonly lastChar: number = -1;
  private readonly missingWidth: number;
  private readonly defaultWidth: number = 1000;
  private readonly program?: FontProgram;
  private readonly std?: StdFont;
  private readonly cidToGid?: Uint8Array;
  private readonly encCMap?: ParsedCMap;
  private readonly identityCMap: boolean = false;
  private readonly charProcs?: PDFDict;
  private readonly symbolic: boolean;
  private readonly embedded: boolean;
  private readonly reverse = new Map<string, number | null>();
  readonly dict: PDFDict;

  constructor(
    private readonly ctx: PDFContext,
    dict: PDFDict,
    readonly key: string,
  ) {
    this.dict = dict;
    this.subtype = getName(ctx, dict, 'Subtype') ?? 'Type1';
    const rawBase = getName(ctx, dict, 'BaseFont') ?? getName(ctx, dict, 'Name') ?? 'Unknown';
    const { name, subset } = splitSubsetPrefix(rawBase);
    this.baseFont = name;
    this.isSubset = subset;
    this.family = familyOf(name);
    this.composite = this.subtype === 'Type0';
    this.isType3 = this.subtype === 'Type3';

    let descDict: PDFDict | undefined;
    let cidFont: PDFDict | undefined;
    if (this.composite) {
      const desc = getArray(ctx, dict, 'DescendantFonts');
      const d0 = desc ? resolve(ctx, desc.get(0)) : undefined;
      cidFont = d0 instanceof PDFDict ? d0 : undefined;
      descDict = getDict(ctx, cidFont, 'FontDescriptor');
      // Encoding CMap
      const enc = dictGet(ctx, dict, 'Encoding');
      if (enc instanceof PDFName) {
        const n = enc.decodeText();
        this.identityCMap = n === 'Identity-H' || n === 'Identity-V';
        this.vertical = n.endsWith('-V');
        this.codespace = [{ bytes: 2, low: 0, high: 0xffff }];
      } else if (enc instanceof PDFStream) {
        this.encCMap = parseCMap(streamBytes(enc));
        this.vertical = this.encCMap.vertical;
        this.codespace = this.encCMap.codespace.length ? this.encCMap.codespace : [{ bytes: 2, low: 0, high: 0xffff }];
        if (!this.encCMap.cid.size && !this.encCMap.cidRanges.length) this.identityCMap = true;
      } else {
        this.identityCMap = true;
        this.codespace = [{ bytes: 2, low: 0, high: 0xffff }];
      }
      this.defaultWidth = getNumber(ctx, cidFont, 'DW') ?? 1000;
      const w = getArray(ctx, cidFont, 'W');
      if (w) {
        let i = 0;
        while (i < w.size()) {
          const first = resolve(ctx, w.get(i));
          const second = resolve(ctx, w.get(i + 1));
          if (!(first instanceof PDFNumber)) break;
          if (second instanceof PDFArray) {
            const ws = arrayNumbers(ctx, second);
            ws.forEach((v, k) => this.widths.set(first.asNumber() + k, v));
            i += 2;
          } else {
            const last = second instanceof PDFNumber ? second.asNumber() : first.asNumber();
            const v = resolve(ctx, w.get(i + 2));
            const val = v instanceof PDFNumber ? v.asNumber() : this.defaultWidth;
            for (let c = first.asNumber(); c <= last && c - first.asNumber() < 65536; c++) this.widths.set(c, val);
            i += 3;
          }
        }
      }
      const c2g = dictGet(ctx, cidFont, 'CIDToGIDMap');
      if (c2g instanceof PDFStream) this.cidToGid = streamBytes(c2g);
    } else {
      descDict = getDict(ctx, dict, 'FontDescriptor');
      this.codespace = [{ bytes: 1, low: 0, high: 255 }];
      this.firstChar = getNumber(ctx, dict, 'FirstChar') ?? 0;
      const ws = arrayNumbers(ctx, getArray(ctx, dict, 'Widths'));
      this.lastChar = this.firstChar + ws.length - 1;
      ws.forEach((v, k) => this.widths.set(this.firstChar + k, v));
      if (this.isType3) {
        const fm = arrayNumbers(ctx, getArray(ctx, dict, 'FontMatrix'));
        if (fm.length === 6) this.fontMatrix = fm;
        this.charProcs = getDict(ctx, dict, 'CharProcs');
      }
    }

    const flags = getNumber(ctx, descDict, 'Flags') ?? 0;
    this.symbolic = (flags & 4) !== 0 && (flags & 32) === 0;
    this.missingWidth = getNumber(ctx, descDict, 'MissingWidth') ?? 0;

    // Font program.
    const ff2 = getStream(ctx, descDict, 'FontFile2');
    const ff3 = getStream(ctx, descDict, 'FontFile3');
    const ff1 = getStream(ctx, descDict, 'FontFile');
    try {
      if (ff2) this.program = parseTrueType(streamBytes(ff2));
      else if (ff3) {
        const sub = getName(ctx, ff3.dict, 'Subtype');
        const bytes = streamBytes(ff3);
        this.program = sub === 'OpenType' ? parseTrueType(bytes) : parseCFF(bytes);
      } else if (ff1) this.program = parseType1(streamBytes(ff1), getNumber(ctx, ff1.dict, 'Length1'));
    } catch {
      this.program = undefined;
    }
    this.embedded = !!(ff1 || ff2 || ff3);
    if (!this.embedded && !this.isType3) this.std = standardFont(name);

    // ToUnicode
    const tu = getStream(ctx, dict, 'ToUnicode');
    if (tu) {
      try {
        this.toUnicodeMap = parseCMap(streamBytes(tu)).unicode;
      } catch {
        this.toUnicodeMap = undefined;
      }
    }

    // Simple-font encoding.
    if (!this.composite) {
      const enc = dictGet(ctx, dict, 'Encoding');
      let base: (string | undefined)[] | undefined;
      if (enc instanceof PDFName) base = baseEncoding(enc.decodeText());
      let diffs: PDFArray | undefined;
      if (enc instanceof PDFDict) {
        base = baseEncoding(getName(ctx, enc, 'BaseEncoding'));
        diffs = getArray(ctx, enc, 'Differences');
      }
      if (!base) {
        const builtIn = this.program?.builtInEncoding;
        if (builtIn && builtIn.size) {
          base = new Array(256).fill(undefined);
          for (const [c, n] of builtIn) base[c] = n;
        } else if (this.std && (name === 'Symbol' || name === 'ZapfDingbats')) {
          base = new Array(256).fill(undefined);
        } else if (this.subtype === 'TrueType' && this.symbolic) {
          base = undefined;
        } else base = StandardEncoding;
        if (!this.symbolic && this.subtype !== 'Type3' && !(builtIn && builtIn.size)) base = StandardEncoding;
      }
      this.encNames = base ? base.slice() : new Array(256).fill(undefined);
      if (diffs) {
        this.hasDifferences = true;
        let code = 0;
        for (let i = 0; i < diffs.size(); i++) {
          const v = resolve(ctx, diffs.get(i));
          if (v instanceof PDFNumber) code = v.asNumber();
          else if (v instanceof PDFName) this.encNames[code++] = v.decodeText();
        }
      }
    }

    this.metrics = this.computeMetrics(descDict, flags, name);
  }

  /* -------------------------------- metrics ------------------------------- */

  private computeMetrics(desc: PDFDict | undefined, flags: number, name: string): FontMetrics {
    const ctx = this.ctx;
    const scale = this.isType3 ? this.fontMatrix[3] : 0.001;
    const num = (k: string) => {
      const v = getNumber(ctx, desc, k);
      return v === undefined || v === 0 ? undefined : v * scale;
    };
    const lower = name.toLowerCase();
    const bold = /bold|black|heavy|semibold|demi/.test(lower) || (getNumber(ctx, desc, 'FontWeight') ?? 400) >= 600 || (flags & 0x40000) !== 0;
    const italic = /italic|oblique/.test(lower) || (flags & 64) !== 0 || (getNumber(ctx, desc, 'ItalicAngle') ?? 0) !== 0;
    const mono = (flags & 1) !== 0 || /mono|courier|consol|code/.test(lower);
    const serif = (flags & 2) !== 0 || /times|serif|georgia|garamond|roman|minion|cambria|book|merriweather|caslon|baskerville|palatino|cmr|lmroman/.test(lower.replace('sans', ''));
    const prog = this.program;
    const upm = prog?.unitsPerEm ?? 1000;
    let measured = false;
    let xHeight = num('XHeight');
    let capHeight = num('CapHeight');
    if (prog?.xHeight && !xHeight) xHeight = prog.xHeight / upm;
    if (prog?.capHeight && !capHeight) capHeight = prog.capHeight / upm;
    if (this.std) {
      xHeight ??= (this.std.XHeight || 0) / 1000 || undefined;
      capHeight ??= (this.std.CapHeight || 0) / 1000 || undefined;
    }
    if (xHeight && capHeight) measured = true;
    capHeight ??= xHeight ? xHeight / 0.7 : 0.7;
    xHeight ??= capHeight * 0.7;

    let ascent = num('Ascent') ?? (this.std ? (this.std.Ascender || 750) / 1000 : undefined);
    let descent = num('Descent') ?? (this.std ? (this.std.Descender || -250) / 1000 : undefined);
    if (this.isType3) {
      const bb = arrayNumbers(ctx, getArray(ctx, this.dict, 'FontBBox'));
      if (bb.length === 4) {
        ascent ??= bb[3] * this.fontMatrix[3];
        descent ??= bb[1] * this.fontMatrix[3];
      }
    }
    if (!ascent || ascent < capHeight) ascent = Math.max(capHeight * 1.05, 0.7);
    if (descent === undefined || descent >= 0) descent = -0.22;
    if (descent < -0.6) descent = -0.3;

    // Frequency-weighted lowercase width.
    let sum = 0, wsum = 0;
    for (const [ch, f] of Object.entries(LETTER_FREQ)) {
      const code = this.encode(ch);
      if (code === undefined) continue;
      const w = this.widthOf(code);
      if (w > 0) {
        sum += w * f;
        wsum += f;
      }
    }
    const avgWidth = wsum > 0 ? sum / wsum : mono ? 0.6 : 0.5;
    const stemV = (getNumber(ctx, desc, 'StemV') ?? (bold ? 140 : 80)) / 1000;
    return {
      ascent, descent, capHeight, xHeight, avgWidth, stemV,
      italicAngle: getNumber(ctx, desc, 'ItalicAngle') ?? 0,
      bold, italic, serif, mono, measured,
    };
  }

  /* -------------------------------- decoding ------------------------------ */

  decode(bytes: Uint8Array): DecodedCode[] {
    return splitCodes(bytes, this.codespace);
  }

  private cidOf(code: number): number {
    if (!this.composite) return code;
    if (this.identityCMap || !this.encCMap) return code;
    return lookupCid(this.encCMap, code);
  }

  private gidOfCid(cid: number): number {
    if (this.cidToGid && this.cidToGid.length >= cid * 2 + 2) return (this.cidToGid[cid * 2] << 8) | this.cidToGid[cid * 2 + 1];
    return cid;
  }

  glyphName(code: number): string | undefined {
    return this.composite ? undefined : this.encNames[code];
  }

  unicodeOf(code: number): string {
    const tu = this.toUnicodeMap?.get(code);
    if (tu !== undefined && tu !== '') return tu.split('\u0000').join('');
    if (!this.composite) {
      const u = glyphNameToUnicode(this.encNames[code]);
      if (u) return u;
      if (this.program?.kind === 'truetype' && !this.hasDifferences) {
        // Symbolic TrueType: codes are usually the character itself.
        if (code >= 32 && code < 127) return String.fromCharCode(code);
      }
      if (this.std && code >= 32 && code < 127) return String.fromCharCode(code);
      if (!this.embedded && code >= 32) return String.fromCharCode(code);
      if (this.isType3 && code >= 32 && code < 127) return String.fromCharCode(code);
      return '';
    }
    if (this.toUnicodeMap) return '';
    // Composite without ToUnicode: try the TrueType cmap in reverse (rare).
    return '';
  }

  widthOf(code: number): number {
    if (this.composite) {
      const cid = this.cidOf(code);
      return (this.widths.get(cid) ?? this.defaultWidth) / 1000;
    }
    const w = this.widths.get(code);
    if (this.isType3) return (w ?? 0) * this.fontMatrix[0];
    if (w !== undefined) return w / 1000;
    if (this.std) {
      const name = this.encNames[code];
      const sw = name ? this.std.getWidthOfGlyph(name) : undefined;
      if (typeof sw === 'number') return sw / 1000;
    }
    if (this.widths.size === 0) {
      const adv = this.programAdvance(code);
      if (adv !== undefined) return adv / 1000;
    }
    return this.missingWidth / 1000;
  }

  /** Width the font program itself gives (1000 units), used to patch /Widths. */
  programAdvance(code: number): number | undefined {
    const gid = this.gidForCode(code);
    if (gid === undefined || gid <= 0) return undefined;
    return this.program?.advance(gid);
  }

  /** All code -> text mappings this font currently resolves (for rebuilding ToUnicode). */
  toUnicodeEntries(): Map<number, string> {
    const out = new Map<number, string>();
    if (this.toUnicodeMap) for (const [c, u] of this.toUnicodeMap) if (u) out.set(c, u);
    if (!this.composite) {
      for (let c = 0; c < 256; c++) {
        if (out.has(c)) continue;
        const u = this.unicodeOf(c);
        if (u) out.set(c, u);
      }
    }
    return out;
  }

  get codeLength(): number {
    return this.codespace[0]?.bytes ?? 1;
  }

  /** Width the PDF states for a code (1000 units) or undefined when it falls back to a default. */
  declaredWidth(code: number): number | undefined {
    if (this.composite) return this.widths.get(this.cidOf(code));
    return this.widths.get(code);
  }

  get defaultCidWidth(): number {
    return this.defaultWidth;
  }

  get simpleRange(): [number, number] {
    return [this.firstChar, this.lastChar];
  }

  get missingWidthValue(): number {
    return this.missingWidth;
  }

  /** True when the PDF declares a width for this code (simple fonts). */
  hasDeclaredWidth(code: number): boolean {
    if (this.composite || this.isType3) return true;
    if (this.widths.size === 0) return true;
    return code >= this.firstChar && code <= this.lastChar && (this.widths.get(code) ?? 0) > 0;
  }

  private gidForCode(code: number): number | undefined {
    const p = this.program;
    if (!p) return undefined;
    if (this.composite) {
      if (p.kind !== 'truetype') return this.cidOf(code);
      return this.gidOfCid(this.cidOf(code));
    }
    if (p.kind !== 'truetype') return undefined;
    // Simple TrueType lookup, following PDF 32000 §9.6.6.4.
    if (p.hasCmap(3, 0)) {
      return p.cmapLookup(3, 0, code) || p.cmapLookup(3, 0, 0xf000 + code) || p.cmapLookup(3, 0, 0xf100 + code) || p.cmapLookup(3, 0, 0xf200 + code);
    }
    const name = this.encNames[code];
    if (p.hasCmap(3, 1) || p.hasCmap(0, 3)) {
      const u = glyphNameToUnicode(name) ?? (code < 128 ? String.fromCharCode(code) : undefined);
      if (u) {
        const g = p.cmapLookup(3, 1, u.codePointAt(0) ?? 0) || p.cmapLookup(0, 3, u.codePointAt(0) ?? 0);
        if (g) return g;
      }
    }
    if (p.hasCmap(1, 0)) {
      const g = p.cmapLookup(1, 0, code);
      if (g) return g;
    }
    if (name && p.gidForName) {
      const g = p.gidForName(name);
      if (g !== undefined) return g;
    }
    return code < p.numGlyphs ? undefined : undefined;
  }

  hasGlyph(code: number): boolean {
    const uni = this.unicodeOf(code);
    const ws = isWhitespace(uni);
    if (this.isType3) {
      const name = this.encNames[code];
      return !!(name && this.charProcs?.get(PDFName.of(name)));
    }
    const p = this.program;
    if (!p) {
      if (this.std) {
        const name = this.encNames[code];
        return !!name && typeof this.std.getWidthOfGlyph(name) === 'number';
      }
      // Non-embedded, non-standard: the viewer substitutes a full font.
      return !this.embedded;
    }
    if (this.composite) {
      const cid = this.cidOf(code);
      if (p.kind === 'truetype') {
        const gid = this.gidOfCid(cid);
        return ws ? gid > 0 : p.hasOutline(gid);
      }
      if (p.cids) return p.cids.has(cid) && cid !== 0;
      return cid > 0 && cid < p.numGlyphs;
    }
    if (p.kind === 'truetype') {
      const gid = this.gidForCode(code);
      if (!gid) return false;
      return ws ? true : p.hasOutline(gid);
    }
    const name = this.encNames[code];
    return !!name && !!p.glyphNames?.has(name);
  }

  encode(ch: string): number | undefined {
    const cached = this.reverse.get(ch);
    if (cached !== undefined) return cached ?? undefined;
    const found = this.findCode(ch);
    this.reverse.set(ch, found ?? null);
    return found;
  }

  private findCode(ch: string): number | undefined {
    const candidates: number[] = [];
    if (this.toUnicodeMap) for (const [code, u] of this.toUnicodeMap) if (u === ch) candidates.push(code);
    if (!this.composite) {
      for (let c = 0; c < 256; c++) if (!candidates.includes(c) && this.unicodeOf(c) === ch) candidates.push(c);
      if (!candidates.length) {
        const names = unicodeToGlyphNames(ch);
        for (let c = 0; c < 256; c++) {
          const n = this.encNames[c];
          if (n && names.includes(n)) candidates.push(c);
        }
      }
    } else if (!candidates.length && this.program?.kind === 'truetype' && this.identityCMap && !this.cidToGid) {
      // Identity-H TrueType: CID == GID, so the embedded cmap can map new characters.
      const cp = ch.codePointAt(0) ?? 0;
      const gid = this.program.cmapLookup(3, 1, cp) || this.program.cmapLookup(0, 3, cp) || this.program.cmapLookup(3, 10, cp);
      if (gid) candidates.push(gid);
    }
    for (const c of candidates) if (this.hasGlyph(c) && (this.hasDeclaredWidth(c) || this.programAdvance(c) !== undefined)) return c;
    return undefined;
  }

  /** Code needs a ToUnicode entry to stay extractable after we write it. */
  needsToUnicode(code: number, ch: string): boolean {
    if (this.toUnicodeMap) return this.toUnicodeMap.get(code) !== ch;
    if (this.composite) return true;
    return this.unicodeOf(code) !== ch;
  }

  codeBytes(code: number): Uint8Array {
    const n = this.codespace.find((r) => code >= r.low && code <= r.high)?.bytes ?? this.codespace[0].bytes;
    const out = new Uint8Array(n);
    for (let i = n - 1, v = code; i >= 0; i--, v = Math.floor(v / 256)) out[i] = v & 0xff;
    return out;
  }

  isWordSpace(code: number): boolean {
    return code === 32 && this.codeBytes(code).length === 1;
  }
}
