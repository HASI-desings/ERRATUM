import type { TextFont } from '../fonts/pdffont';

/** PDF matrix [a b c d e f] (row-vector convention). */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** m1 then m2. */
export function mul(m1: readonly number[], m2: readonly number[]): Matrix {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

export function apply(m: readonly number[], x: number, y: number): [number, number] {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
}

export function invert(m: readonly number[]): Matrix {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export type RGB = [number, number, number];

export interface FillColor {
  /** Colour space family. */
  space: 'gray' | 'rgb' | 'cmyk' | 'named' | 'pattern';
  comps: number[];
  /** Resource name of the colour space (for 'named' / 'pattern'). */
  csName?: string;
  /** Pattern resource name if any. */
  pattern?: string;
  /** Approximate sRGB, 0..1. */
  rgb: RGB;
}

export type TJItem = { k: 's'; bytes: Uint8Array; hex: boolean } | { k: 'n'; v: number };

export interface ShowOp {
  id: number;
  stream: number;
  opIndex: number;
  op: 'Tj' | 'TJ' | "'" | '"';
  items: TJItem[];
  firstGlyph: number;
  glyphCount: number;
  /** No text positioning operator between the previous show op and this one. */
  continued: boolean;
  fontRes: string;
  font: TextFont;
  size: number;
  Tc: number;
  Tw: number;
  Th: number;
  Ts: number;
  Tr: number;
  /** Text matrix at the start of the op (after ' or " line move). */
  tmStart: Matrix;
  ctm: Matrix;
}

export interface Glyph {
  index: number;
  op: number;
  item: number;
  byteOff: number;
  byteLen: number;
  code: number;
  text: string;
  font: TextFont;
  fontRes: string;
  /** Tf size. */
  size: number;
  /** Effective size in user space units (vertical scale of Trm). */
  fontSize: number;
  /** Text rendering matrix at the glyph. */
  trm: Matrix;
  /** Baseline origin in user space. */
  x: number;
  y: number;
  /** Unit direction of the baseline in user space. */
  dx: number;
  dy: number;
  /** Glyph advance width (w0 only) along the baseline, user units. */
  width: number;
  /** Full pen advance (incl. Tc, Tw, before TJ kerning) along the baseline, user units. */
  advance: number;
  /** Ascent/descent offsets in user units (perpendicular to baseline). */
  ascent: number;
  descent: number;
  fill: FillColor;
  Tc: number;
  Tw: number;
  Th: number;
  Ts: number;
  Tr: number;
  stream: number;
  inForm: boolean;
  vertical: boolean;
}

export interface StreamInfo {
  index: number;
  kind: 'page' | 'form';
  /** Decoded bytes the operations were parsed from. */
  bytes: Uint8Array;
  /** Form XObject reference key, for forms. */
  formKey?: string;
}

export interface PageGeometry {
  /** CropBox (or MediaBox) [x0 y0 x1 y1] in user space. */
  view: [number, number, number, number];
  rotate: number;
}
