/** pdf.js in Node for tests: text extraction and 2x rasterisation via @napi-rs/canvas. */
import { createCanvas } from '@napi-rs/canvas';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = join(import.meta.dirname, '..', '..');
const standardFontDataUrl = join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/';
const cMapUrl = join(root, 'node_modules', 'pdfjs-dist', 'cmaps') + '/';

export async function openPdf(bytes: Uint8Array, password?: string) {
  return pdfjs.getDocument({
    data: bytes.slice(),
    password,
    standardFontDataUrl,
    cMapUrl,
    cMapPacked: true,
    fontExtraProperties: true,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
}

export interface ExtractedItem {
  str: string;
  fontName: string;
  fontFamily: string;
  size: number;
  x: number;
  y: number;
  transform: number[];
}

export async function pageText(bytes: Uint8Array, pageNo = 1): Promise<{ text: string; items: ExtractedItem[] }> {
  const doc = await openPdf(bytes);
  const page = await doc.getPage(pageNo);
  // Load fonts so commonObjs carries real names.
  await page.getOperatorList();
  const tc = await page.getTextContent();
  const items: ExtractedItem[] = [];
  let text = '';
  for (const it of tc.items) {
    if (!('str' in it)) continue;
    const t = it.transform as number[];
    let fontName: string;
    try {
      const f = page.commonObjs.get(it.fontName) as { name?: string } | undefined;
      fontName = f?.name ?? '';
    } catch {
      fontName = '';
    }
    items.push({
      str: it.str,
      fontName: fontName.replace(/^[A-Z]{6}\+/, ''),
      fontFamily: tc.styles[it.fontName]?.fontFamily ?? '',
      size: Math.hypot(t[2], t[3]),
      x: t[4],
      y: t[5],
      transform: t,
    });
    text += it.str + (it.hasEOL ? '\n' : '');
  }
  await doc.loadingTask.destroy();
  return { text, items };
}

export async function allText(bytes: Uint8Array, password?: string): Promise<string> {
  const doc = await openPdf(bytes, password);
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    for (const it of tc.items) if ('str' in it) out += it.str + (it.hasEOL ? '\n' : ' ');
    out += '\n';
  }
  await doc.loadingTask.destroy();
  return out;
}

/** Fill colours (as #rrggbb) in effect for each showText op, in order. */
export async function textColors(bytes: Uint8Array, pageNo = 1): Promise<string[]> {
  const doc = await openPdf(bytes);
  const page = await doc.getPage(pageNo);
  const ol = await page.getOperatorList();
  const OPS = pdfjs.OPS;
  let fill = '#000000';
  const stack: string[] = [];
  const out: string[] = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i];
    const args = ol.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push(fill);
    else if (fn === OPS.restore) fill = stack.pop() ?? fill;
    else if (fn === OPS.setFillRGBColor) fill = typeof args[0] === 'string' ? (args[0] as string) : fill;
    else if (fn === OPS.showText) out.push(fill);
  }
  await doc.loadingTask.destroy();
  return out;
}

export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  scale: number;
  /** Maps PDF user-space point to raster pixel. */
  toPixel(x: number, y: number): [number, number];
}

export async function renderPage(bytes: Uint8Array, pageNo = 1, scale = 2, password?: string): Promise<Raster> {
  const doc = await openPdf(bytes, password);
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  await doc.loadingTask.destroy();
  return {
    width: canvas.width,
    height: canvas.height,
    data: img.data,
    scale,
    toPixel: (x, y) => vp.convertToViewportPoint(x, y) as [number, number],
  };
}

export async function renderPng(bytes: Uint8Array, pageNo = 1, scale = 2): Promise<Uint8Array> {
  const doc = await openPdf(bytes);
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
  await doc.loadingTask.destroy();
  return new Uint8Array(await canvas.encode('png'));
}

export async function fontLoaderFromDisk(file: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(join(root, 'public', 'vendor', 'fonts', file)));
}
