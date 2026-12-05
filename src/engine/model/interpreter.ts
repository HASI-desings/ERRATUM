/**
 * Content-stream interpreter: walks a page (and the forms it paints) and
 * records every glyph with its exact position, font, size, colour and text
 * state, plus a back-reference to the operator that drew it.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFContext, type PDFPage } from 'pdf-lib';
import { parseContent, type Operand, type Operation } from '../pdf/lexer';
import { arrayNumbers, getArray, getDict, getName, refKey, resolve, streamBytes } from '../pdf/objects';
import { PdfFont, type TextFont } from '../fonts/pdffont';
import {
  apply,
  IDENTITY,
  mul,
  type FillColor,
  type Glyph,
  type Matrix,
  type PageGeometry,
  type RGB,
  type ShowOp,
  type StreamInfo,
  type TJItem,
} from './types';

/** Shared per-document font cache, plus fonts we embedded ourselves. */
export class FontRegistry {
  private readonly byKey = new Map<string, TextFont>();
  constructor(private readonly ctx: PDFContext) {}

  register(key: string, font: TextFont): void {
    this.byKey.set(key, font);
  }

  get(obj: unknown, fallbackKey: string): TextFont | undefined {
    const key = refKey(obj as PDFRef) ?? fallbackKey;
    const hit = this.byKey.get(key);
    if (hit) return hit;
    const d = resolve(this.ctx, obj as PDFRef);
    if (!(d instanceof PDFDict)) return undefined;
    try {
      const f = new PdfFont(this.ctx, d, key);
      this.byKey.set(key, f);
      return f;
    } catch {
      return undefined;
    }
  }
}

interface GState {
  ctm: Matrix;
  fill: FillColor;
  fillCs: { space: FillColor['space']; n: number; csName?: string; cs?: unknown };
  font?: TextFont;
  fontRes: string;
  size: number;
  Tc: number;
  Tw: number;
  Th: number;
  TL: number;
  Ts: number;
  Tr: number;
}

const BLACK: FillColor = { space: 'gray', comps: [0], rgb: [0, 0, 0] };

export interface PageContent {
  streams: StreamInfo[];
  ops: Operation[][];
  showOps: ShowOp[];
  glyphs: Glyph[];
  geometry: PageGeometry;
  /** Font resource name -> font, for the page-level resources. */
  pageFonts: Map<string, TextFont>;
  /** Form XObject key -> number of times it is painted on this page. */
  formUse: Map<string, number>;
  /** Form XObject key -> resource name it was painted through at page level (depth 1 only). */
  formNames: Map<string, string>;
  /** Cover quads written by Erratum (8 numbers each, user space). */
  covers: number[][];
}

export function pageGeometry(ctx: PDFContext, page: PDFPage): PageGeometry {
  const node = page.node;
  const box = (k: string): number[] | undefined => {
    const v = node.getInheritableAttribute(PDFName.of(k));
    const a = resolve(ctx, v);
    return a instanceof PDFArray ? arrayNumbers(ctx, a) : undefined;
  };
  const media = box('MediaBox') ?? [0, 0, 612, 792];
  const crop = box('CropBox') ?? media;
  const norm = (b: number[]): [number, number, number, number] => [
    Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3]),
  ];
  const m = norm(media), c = norm(crop);
  const view: [number, number, number, number] = [
    Math.max(m[0], c[0]), Math.max(m[1], c[1]), Math.min(m[2], c[2]), Math.min(m[3], c[3]),
  ];
  const rotV = resolve(ctx, node.getInheritableAttribute(PDFName.of('Rotate')));
  let rotate = rotV instanceof PDFNumber ? rotV.asNumber() : 0;
  rotate = ((rotate % 360) + 360) % 360;
  return { view: view[2] > view[0] && view[3] > view[1] ? view : m, rotate };
}

export function pageContentBytes(ctx: PDFContext, page: PDFPage): Uint8Array {
  const contents = resolve(ctx, page.node.get(PDFName.of('Contents')));
  const parts: Uint8Array[] = [];
  if (contents instanceof PDFStream) parts.push(streamBytes(contents));
  else if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const s = resolve(ctx, contents.get(i));
      if (s instanceof PDFStream) parts.push(streamBytes(s));
    }
  }
  let total = 0;
  for (const p of parts) total += p.length + 1;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
    out[o++] = 0x0a;
  }
  return out;
}

const num = (o: Operand | undefined): number => (o && o.t === 'num' ? o.v : 0);

function cmykToRgb(c: number, m: number, y: number, k: number): RGB {
  return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
}

export function interpretPage(ctx: PDFContext, page: PDFPage, fonts: FontRegistry, contentOverride?: Uint8Array): PageContent {
  const streams: StreamInfo[] = [];
  const opsByStream: Operation[][] = [];
  const showOps: ShowOp[] = [];
  const glyphs: Glyph[] = [];
  const pageFonts = new Map<string, TextFont>();
  const formUse = new Map<string, number>();
  const formNames = new Map<string, string>();
  const covers: number[][] = [];
  const pageRes = page.node.Resources();

  const bytes = contentOverride ?? pageContentBytes(ctx, page);
  streams.push({ index: 0, kind: 'page', bytes });
  const pageOps = parseContent(bytes);
  opsByStream.push(pageOps);

  const fontFor = (res: PDFDict | undefined, name: string, streamKey: string): TextFont | undefined => {
    const fd = getDict(ctx, res, 'Font');
    const ref = fd?.get(PDFName.of(name));
    if (!ref) return undefined;
    return fonts.get(ref, `${streamKey}:${name}`);
  };

  const run = (ops: Operation[], streamIndex: number, res: PDFDict | undefined, initial: GState, depth: number, inForm: boolean) => {
    const stack: GState[] = [];
    let gs: GState = { ...initial };
    let tm: Matrix = [...IDENTITY];
    let tlm: Matrix = [...IDENTITY];
    let posDirty = true;
    const streamKey = `s${streamIndex}`;

    const resolveCs = (name: string): GState['fillCs'] => {
      switch (name) {
        case 'DeviceGray': case 'G': case 'CalGray':
          return { space: 'gray', n: 1 };
        case 'DeviceRGB': case 'RGB': case 'CalRGB':
          return { space: 'rgb', n: 3 };
        case 'DeviceCMYK': case 'CMYK':
          return { space: 'cmyk', n: 4 };
        case 'Pattern':
          return { space: 'pattern', n: 0 };
      }
      const csDict = getDict(ctx, res, 'ColorSpace');
      const cs = resolve(ctx, csDict?.get(PDFName.of(name)));
      return { ...describeCs(cs), csName: name, cs };
    };

    const describeCs = (cs: unknown): { space: FillColor['space']; n: number } => {
      if (cs instanceof PDFName) {
        const r = resolveCs(cs.decodeText());
        return { space: r.space, n: r.n };
      }
      if (cs instanceof PDFArray) {
        const fam = resolve(ctx, cs.get(0));
        const fname = fam instanceof PDFName ? fam.decodeText() : '';
        if (fname === 'ICCBased') {
          const s = resolve(ctx, cs.get(1));
          const n = s instanceof PDFStream ? (resolve(ctx, s.dict.get(PDFName.of('N'))) as PDFNumber | undefined)?.asNumber?.() ?? 3 : 3;
          return { space: 'named', n };
        }
        if (fname === 'Separation') return { space: 'named', n: 1 };
        if (fname === 'DeviceN') {
          const names = resolve(ctx, cs.get(1));
          return { space: 'named', n: names instanceof PDFArray ? names.size() : 1 };
        }
        if (fname === 'Indexed') return { space: 'named', n: 1 };
        if (fname === 'Pattern') return { space: 'pattern', n: 0 };
        if (fname === 'Lab') return { space: 'named', n: 3 };
        if (fname === 'CalRGB') return { space: 'named', n: 3 };
        if (fname === 'CalGray') return { space: 'named', n: 1 };
      }
      return { space: 'named', n: 1 };
    };

    const namedToRgb = (cs: unknown, comps: number[]): RGB => {
      if (cs instanceof PDFArray) {
        const fam = resolve(ctx, cs.get(0));
        const fname = fam instanceof PDFName ? fam.decodeText() : '';
        if (fname === 'ICCBased' || fname === 'CalRGB' || fname === 'CalGray') {
          if (comps.length === 1) return [comps[0], comps[0], comps[0]];
          if (comps.length === 3) return [comps[0], comps[1], comps[2]];
          if (comps.length === 4) return cmykToRgb(comps[0], comps[1], comps[2], comps[3]);
        }
        if (fname === 'Separation') {
          const alt = resolve(ctx, cs.get(2));
          const fn = resolve(ctx, cs.get(3));
          const t = comps[0] ?? 1;
          let c0: number[] = [], c1: number[] = [];
          const fd = fn instanceof PDFStream ? fn.dict : fn instanceof PDFDict ? fn : undefined;
          if (fd && getName(ctx, fd, 'FunctionType') === undefined) {
            c0 = arrayNumbers(ctx, getArray(ctx, fd, 'C0'));
            c1 = arrayNumbers(ctx, getArray(ctx, fd, 'C1'));
          }
          if (!c1.length) return [1 - t, 1 - t, 1 - t];
          if (!c0.length) c0 = c1.map(() => 0);
          const v = c1.map((c, i) => c0[i] + t * (c - c0[i]));
          const altName = alt instanceof PDFName ? alt.decodeText() : '';
          if (altName === 'DeviceCMYK' || v.length === 4) return cmykToRgb(v[0], v[1], v[2], v[3]);
          if (v.length === 3) return [v[0], v[1], v[2]];
          return [v[0], v[0], v[0]];
        }
        if (fname === 'Indexed') {
          const base = resolve(ctx, cs.get(1));
          const hival = resolve(ctx, cs.get(2));
          const lookup = resolve(ctx, cs.get(3));
          const baseDesc = describeCs(base);
          let table: Uint8Array | undefined;
          if (lookup instanceof PDFStream) table = streamBytes(lookup);
          else if (lookup && 'asBytes' in (lookup as object)) table = (lookup as unknown as { asBytes(): Uint8Array }).asBytes();
          const idx = Math.max(0, Math.min(comps[0] ?? 0, hival instanceof PDFNumber ? hival.asNumber() : 255));
          if (table) {
            const n = baseDesc.n || 3;
            const v = Array.from(table.subarray(idx * n, idx * n + n)).map((x) => x / 255);
            if (n === 4) return cmykToRgb(v[0], v[1], v[2], v[3]);
            if (n === 1) return [v[0], v[0], v[0]];
            return [v[0], v[1], v[2]];
          }
        }
      }
      if (comps.length === 1) return [1 - comps[0], 1 - comps[0], 1 - comps[0]];
      if (comps.length === 3) return [comps[0], comps[1], comps[2]];
      if (comps.length === 4) return cmykToRgb(comps[0], comps[1], comps[2], comps[3]);
      return [0, 0, 0];
    };

    const setFill = (comps: number[], pattern?: string) => {
      const cs = gs.fillCs;
      let rgb: RGB;
      switch (cs.space) {
        case 'gray': rgb = [comps[0] ?? 0, comps[0] ?? 0, comps[0] ?? 0]; break;
        case 'rgb': rgb = [comps[0] ?? 0, comps[1] ?? 0, comps[2] ?? 0]; break;
        case 'cmyk': rgb = cmykToRgb(comps[0] ?? 0, comps[1] ?? 0, comps[2] ?? 0, comps[3] ?? 1); break;
        case 'pattern': rgb = [0, 0, 0]; break;
        default: rgb = namedToRgb(cs.cs, comps);
      }
      gs.fill = { space: cs.space, comps, csName: cs.csName, pattern, rgb };
    };

    const showString = (bytes: Uint8Array, item: number, opId: number) => {
      const font = gs.font;
      if (!font) return;
      const codes = font.decode(bytes);
      const asc = font.metrics.ascent;
      const desc = font.metrics.descent;
      for (const c of codes) {
        const w0 = font.widthOf(c.code);
        const trm = mul(mul([gs.size * gs.Th, 0, 0, gs.size, 0, gs.Ts], tm), gs.ctm);
        const [x, y] = apply(trm, 0, 0);
        const [x1, y1] = apply(trm, w0, 0);
        const len = Math.hypot(x1 - x, y1 - y);
        const userTm = mul(tm, gs.ctm);
        const xScale = Math.hypot(userTm[0], userTm[1]) || 1;
        const dx = userTm[0] / xScale, dy = userTm[1] / xScale;
        const vScale = Math.hypot(trm[2], trm[3]);
        const ws = font.isWordSpace(c.code) ? gs.Tw : 0;
        let tx: number;
        if (font.vertical) {
          const ty = -1 * gs.size + gs.Tc + ws;
          tm = mul([1, 0, 0, 1, 0, ty], tm);
          tx = 0;
        } else {
          tx = (w0 * gs.size + gs.Tc + ws) * gs.Th;
          tm = mul([1, 0, 0, 1, tx, 0], tm);
        }
        glyphs.push({
          index: glyphs.length,
          op: opId,
          item,
          byteOff: c.offset,
          byteLen: c.len,
          code: c.code,
          text: font.unicodeOf(c.code),
          font,
          fontRes: gs.fontRes,
          size: gs.size,
          fontSize: vScale,
          trm,
          x, y, dx, dy,
          width: len,
          advance: tx * xScale,
          ascent: asc * vScale,
          descent: desc * vScale,
          fill: gs.fill,
          Tc: gs.Tc, Tw: gs.Tw, Th: gs.Th, Ts: gs.Ts, Tr: gs.Tr,
          stream: streamIndex,
          inForm,
          vertical: font.vertical,
        });
      }
    };

    const show = (opIndex: number, kind: ShowOp['op'], items: TJItem[]) => {
      if (!gs.font) return;
      const id = showOps.length;
      const rec: ShowOp = {
        id, stream: streamIndex, opIndex, op: kind, items,
        firstGlyph: glyphs.length, glyphCount: 0, continued: !posDirty,
        fontRes: gs.fontRes, font: gs.font, size: gs.size, Tc: gs.Tc, Tw: gs.Tw, Th: gs.Th, Ts: gs.Ts, Tr: gs.Tr,
        tmStart: [...tm], ctm: [...gs.ctm],
      };
      showOps.push(rec);
      items.forEach((it, idx) => {
        if (it.k === 's') showString(it.bytes, idx, id);
        else {
          const tx = (-it.v / 1000) * gs.size * gs.Th;
          if (gs.font?.vertical) tm = mul([1, 0, 0, 1, 0, (-it.v / 1000) * gs.size], tm);
          else tm = mul([1, 0, 0, 1, tx, 0], tm);
        }
      });
      rec.glyphCount = glyphs.length - rec.firstGlyph;
      posDirty = false;
    };

    const toItems = (arr: Operand[]): TJItem[] =>
      arr.flatMap((x): TJItem[] => (x.t === 'str' ? [{ k: 's', bytes: x.v, hex: x.hex }] : x.t === 'num' ? [{ k: 'n', v: x.v }] : []));

    ops.forEach((o, i) => {
      const a = o.operands;
      switch (o.op) {
        case 'q':
          stack.push({ ...gs });
          break;
        case 'Q':
          if (stack.length) gs = stack.pop() as GState;
          break;
        case 'cm':
          if (a.length >= 6) gs.ctm = mul(a.slice(0, 6).map(num), gs.ctm);
          break;
        case 'BT':
          tm = [...IDENTITY];
          tlm = [...IDENTITY];
          posDirty = true;
          break;
        case 'ET':
          posDirty = true;
          break;
        case 'Tf': {
          const n = a[0];
          if (n?.t === 'name') {
            gs.fontRes = n.v;
            gs.font = fontFor(res, n.v, streamKey);
            if (gs.font && !inForm) pageFonts.set(n.v, gs.font);
          }
          gs.size = num(a[1]);
          break;
        }
        case 'Tc': gs.Tc = num(a[0]); break;
        case 'Tw': gs.Tw = num(a[0]); break;
        case 'Tz': gs.Th = num(a[0]) / 100; break;
        case 'TL': gs.TL = num(a[0]); break;
        case 'Ts': gs.Ts = num(a[0]); break;
        case 'Tr': gs.Tr = num(a[0]); break;
        case 'Td':
          tlm = mul([1, 0, 0, 1, num(a[0]), num(a[1])], tlm);
          tm = [...tlm];
          posDirty = true;
          break;
        case 'TD':
          gs.TL = -num(a[1]);
          tlm = mul([1, 0, 0, 1, num(a[0]), num(a[1])], tlm);
          tm = [...tlm];
          posDirty = true;
          break;
        case 'Tm':
          tlm = a.slice(0, 6).map(num) as Matrix;
          tm = [...tlm];
          posDirty = true;
          break;
        case 'T*':
          tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm);
          tm = [...tlm];
          posDirty = true;
          break;
        case 'Tj':
          if (a[0]?.t === 'str') show(i, 'Tj', [{ k: 's', bytes: a[0].v, hex: a[0].hex }]);
          break;
        case 'TJ':
          if (a[0]?.t === 'arr') show(i, 'TJ', toItems(a[0].v));
          break;
        case "'":
          tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm);
          tm = [...tlm];
          posDirty = true;
          if (a[0]?.t === 'str') show(i, "'", [{ k: 's', bytes: a[0].v, hex: a[0].hex }]);
          break;
        case '"':
          gs.Tw = num(a[0]);
          gs.Tc = num(a[1]);
          tlm = mul([1, 0, 0, 1, 0, -gs.TL], tlm);
          tm = [...tlm];
          posDirty = true;
          if (a[2]?.t === 'str') show(i, '"', [{ k: 's', bytes: a[2].v, hex: a[2].hex }]);
          break;
        case 'g':
          gs.fillCs = { space: 'gray', n: 1 };
          setFill([num(a[0])]);
          break;
        case 'rg':
          gs.fillCs = { space: 'rgb', n: 3 };
          setFill(a.slice(0, 3).map(num));
          break;
        case 'k':
          gs.fillCs = { space: 'cmyk', n: 4 };
          setFill(a.slice(0, 4).map(num));
          break;
        case 'cs': {
          const n = a[0];
          if (n?.t === 'name') {
            gs.fillCs = resolveCs(n.v);
            const init = gs.fillCs.space === 'cmyk' ? [0, 0, 0, 1] : new Array(Math.max(gs.fillCs.n, 1)).fill(gs.fillCs.space === 'named' ? 1 : 0);
            if (gs.fillCs.space === 'named') {
              // Initial colour for Separation/DeviceN is tint 1, ICC is 0 (black).
              const arr = gs.fillCs.cs;
              const fam = arr instanceof PDFArray ? resolve(ctx, arr.get(0)) : undefined;
              const fname = fam instanceof PDFName ? fam.decodeText() : '';
              if (fname === 'ICCBased' || fname === 'Indexed' || fname === 'Lab' || fname === 'CalRGB' || fname === 'CalGray') init.fill(0);
            }
            setFill(init);
          }
          break;
        }
        case 'sc':
        case 'scn': {
          const last = a[a.length - 1];
          const pattern = last?.t === 'name' ? last.v : undefined;
          setFill(a.filter((x) => x.t === 'num').map(num), pattern);
          break;
        }
        case 'gs': {
          const n = a[0];
          if (n?.t === 'name') {
            const eg = getDict(ctx, getDict(ctx, res, 'ExtGState'), n.v);
            const f = getArray(ctx, eg, 'Font');
            if (f) {
              const fref = f.get(0);
              gs.font = fonts.get(fref, `${streamKey}:gs:${n.v}`);
              gs.fontRes = '';
              gs.size = arrayNumbers(ctx, f)[1] ?? gs.size;
            }
          }
          break;
        }
        case 'BDC': {
          const tag = a[0], props = a[1];
          if (tag?.t === 'name' && tag.v === 'ErratumCover' && props?.t === 'dict') {
            const q = props.v.get('Q');
            if (q?.t === 'arr') covers.push(q.v.map(num));
          }
          break;
        }
        case 'Do': {
          const n = a[0];
          if (n?.t !== 'name' || depth > 12) break;
          const xo = getDict(ctx, res, 'XObject');
          const ref = xo?.get(PDFName.of(n.v));
          const s = resolve(ctx, ref);
          if (!(s instanceof PDFStream)) break;
          if (getName(ctx, s.dict, 'Subtype') !== 'Form') break;
          const key = refKey(ref) ?? `${streamKey}:${n.v}`;
          formUse.set(key, (formUse.get(key) ?? 0) + 1);
          if (depth === 0) formNames.set(key, n.v);
          let formBytes: Uint8Array;
          try {
            formBytes = streamBytes(s);
          } catch {
            break;
          }
          const formOps = parseContent(formBytes);
          const idx = streams.length;
          streams.push({ index: idx, kind: 'form', bytes: formBytes, formKey: key });
          opsByStream.push(formOps);
          const m = arrayNumbers(ctx, getArray(ctx, s.dict, 'Matrix'));
          const fm: Matrix = m.length === 6 ? (m as Matrix) : [...IDENTITY];
          const formRes = getDict(ctx, s.dict, 'Resources') ?? res;
          run(formOps, idx, formRes, { ...gs, ctm: mul(fm, gs.ctm) }, depth + 1, true);
          break;
        }
      }
    });
  };

  const initial: GState = {
    ctm: [...IDENTITY], fill: BLACK, fillCs: { space: 'gray', n: 1 }, fontRes: '', size: 0,
    Tc: 0, Tw: 0, Th: 1, TL: 0, Ts: 0, Tr: 0,
  };
  run(pageOps, 0, pageRes, initial, 0, false);
  return { streams, ops: opsByStream, showOps, glyphs, geometry: pageGeometry(ctx, page), pageFonts, formUse, formNames, covers };
}

/** Counts how many times each Form XObject is referenced across the whole document. */
export function formReferenceCounts(ctx: PDFContext, pages: PDFPage[]): Map<string, number> {
  const counts = new Map<string, number>();
  const visit = (res: PDFDict | undefined, seen: Set<string>) => {
    const xo = getDict(ctx, res, 'XObject');
    if (!xo) return;
    for (const [, v] of xo.entries()) {
      const key = refKey(v);
      if (!key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (seen.has(key)) continue;
      seen.add(key);
      const s = resolve(ctx, v);
      if (s instanceof PDFStream) visit(getDict(ctx, s.dict, 'Resources'), seen);
    }
  };
  for (const p of pages) visit(p.node.Resources(), new Set());
  return counts;
}
