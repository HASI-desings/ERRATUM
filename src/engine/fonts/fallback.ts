/**
 * Replacement fonts embedded into the output document (subset, Type0/Identity-H
 * via pdf-lib + fontkit) and exposed through the same TextFont interface as
 * original fonts so the interpreter can read back what we wrote.
 */
import fontkit from '@pdf-lib/fontkit';
import type { PDFDocument, PDFFont, PDFRef } from 'pdf-lib';
import { refKey } from '../pdf/objects';
import { faceFile, type CatalogFace } from './catalog';
import { woffToSfnt } from './woff';
import type { DecodedCode, FontMetrics, TextFont } from './pdffont';

export interface FontLoader {
  (file: string): Promise<Uint8Array>;
}

let loader: FontLoader = async (file) => {
  const base = (globalThis as { __ERRATUM_ASSET_BASE__?: string }).__ERRATUM_ASSET_BASE__ ?? '/';
  const res = await fetch(`${base}vendor/fonts/${file}`);
  if (!res.ok) throw new Error(`Font ${file} could not be loaded (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
};

export function setFontLoader(l: FontLoader): void {
  loader = l;
}

const byteCache = new Map<string, Promise<Uint8Array>>();
/** Loads a bundled face as plain TrueType bytes. */
export function loadFontBytes(file: string): Promise<Uint8Array> {
  let p = byteCache.get(file);
  if (!p) {
    p = loader(file).then(woffToSfnt);
    byteCache.set(file, p);
    p.catch(() => byteCache.delete(file));
  }
  return p;
}

interface FkGlyph {
  id: number;
  advanceWidth: number;
}
interface FkFont {
  unitsPerEm: number;
  hasGlyphForCodePoint(cp: number): boolean;
  glyphForCodePoint(cp: number): FkGlyph;
  layout(s: string): { glyphs: FkGlyph[]; positions: { xAdvance: number }[] };
}

const fkCache = new Map<string, FkFont>();
function parseFk(file: string, bytes: Uint8Array): FkFont {
  let f = fkCache.get(file);
  if (!f) {
    f = fontkit.create(bytes) as unknown as FkFont;
    fkCache.set(file, f);
  }
  return f;
}

/** A replacement face embedded in one PDFDocument. */
export class FallbackFont implements TextFont {
  readonly key: string;
  readonly baseFont: string;
  readonly family: string;
  readonly subtype = 'Type0';
  readonly isSubset = true;
  readonly composite = true;
  readonly vertical = false;
  readonly isType3 = false;
  readonly fontMatrix = [0.001, 0, 0, 0.001, 0, 0];
  readonly metrics: FontMetrics;
  private readonly codes = new Map<number, { ch: string; w: number }>();
  private readonly chars = new Map<string, number>();

  constructor(
    readonly face: CatalogFace,
    readonly file: string,
    readonly pdfFont: PDFFont,
    private readonly fk: FkFont,
  ) {
    this.key = refKey(pdfFont.ref as PDFRef) ?? file;
    this.baseFont = face.postscript;
    this.family = face.family;
    this.metrics = {
      ascent: face.ascent,
      descent: face.descent,
      capHeight: face.capHeight,
      xHeight: face.xHeight,
      avgWidth: face.avgWidth,
      stemV: face.weight >= 600 ? 0.14 : 0.08,
      italicAngle: face.italic ? -12 : 0,
      bold: face.weight >= 600,
      italic: face.italic,
      serif: face.cls === 'serif',
      mono: face.cls === 'mono',
      measured: true,
    };
  }

  has(ch: string): boolean {
    const cp = ch.codePointAt(0) ?? 0;
    return this.fk.hasGlyphForCodePoint(cp);
  }

  decode(bytes: Uint8Array): DecodedCode[] {
    const out: DecodedCode[] = [];
    for (let i = 0; i + 1 < bytes.length; i += 2) out.push({ code: (bytes[i] << 8) | bytes[i + 1], offset: i, len: 2 });
    return out;
  }

  unicodeOf(code: number): string {
    return this.codes.get(code)?.ch ?? '';
  }

  widthOf(code: number): number {
    return this.codes.get(code)?.w ?? 0;
  }

  hasGlyph(code: number): boolean {
    return this.codes.has(code);
  }

  encode(ch: string): number | undefined {
    const hit = this.chars.get(ch);
    if (hit !== undefined) return hit;
    if (!this.has(ch)) return undefined;
    const hex = this.pdfFont.encodeText(ch).toString(); // "<0012>"
    const code = parseInt(hex.replace(/[<>]/g, '').slice(0, 4), 16);
    const g = this.fk.glyphForCodePoint(ch.codePointAt(0) ?? 0);
    const w = g.advanceWidth / this.fk.unitsPerEm;
    this.codes.set(code, { ch, w });
    this.chars.set(ch, code);
    return code;
  }

  /** Kerning between two characters, in em (negative tightens). */
  kern(a: string, b: string): number {
    try {
      const lay = this.fk.layout(a + b);
      if (lay.glyphs.length !== 2) return 0;
      const pairAdv = lay.positions[0].xAdvance;
      const g = this.fk.glyphForCodePoint(a.codePointAt(0) ?? 0);
      return (pairAdv - g.advanceWidth) / this.fk.unitsPerEm;
    } catch {
      return 0;
    }
  }

  codeBytes(code: number): Uint8Array {
    return Uint8Array.of((code >> 8) & 0xff, code & 0xff);
  }

  isWordSpace(): boolean {
    return false;
  }
}

/** Per-document cache of embedded replacement faces. */
export class FallbackFonts {
  private readonly embedded = new Map<string, Promise<FallbackFont>>();
  constructor(
    private readonly doc: PDFDocument,
    private readonly onEmbed: (f: FallbackFont) => void,
  ) {
    doc.registerFontkit(fontkit);
  }

  /** The face file that contains `ch` (latin, then latin-ext), or undefined. */
  async fontFor(face: CatalogFace, ch: string): Promise<FallbackFont | undefined> {
    for (const ext of face.hasExt ? [false, true] : [false]) {
      const f = await this.get(face, ext);
      if (f.has(ch)) return f;
    }
    return undefined;
  }

  get(face: CatalogFace, ext: boolean): Promise<FallbackFont> {
    const file = faceFile(face, ext);
    let p = this.embedded.get(file);
    if (!p) {
      p = (async () => {
        const bytes = await loadFontBytes(file);
        const fk = parseFk(file, bytes);
        const pdfFont = await this.doc.embedFont(bytes, { subset: true });
        const f = new FallbackFont(face, file, pdfFont, fk);
        this.onEmbed(f);
        return f;
      })();
      this.embedded.set(file, p);
    }
    return p;
  }
}
