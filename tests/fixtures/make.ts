/**
 * Generates every test PDF in code.
 */
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument as CantooDocument } from '@cantoo/pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cmyk, degrees, grayscale, PDFDict, PDFDocument, PDFName, PDFString, rgb, StandardFonts } from 'pdf-lib';
import { openPdf } from '../helpers/pdfjs-node';
import { woffToSfnt } from '../../src/engine/fonts/woff';

const root = join(import.meta.dirname, '..', '..');
const fontFile = async (f: string) => woffToSfnt(new Uint8Array(await readFile(join(root, 'public', 'vendor', 'fonts', f))));

export const PASSWORD = 'erratum';

const LOREM =
  'The quick brown fox jumps over the lazy dog while the editor marks every erratum in red ink. ' +
  'A careful proofreader reads each line twice, checking spelling, spacing and the alignment of figures.';

export async function plainPdf(pages = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Plain');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Erratum report ${p + 1}`, { x: 72, y: 720, size: 20, font: bold });
    const lines = [
      'Erratum: the word erratum appears here, ERRATUM in caps, and erratums as a plural.',
      'Invoice total: 1200 units shipped to the warehouse on Monday.',
      'The quick brown fox jumps over the lazy dog.',
      'Contact the editor for any further corrections.',
      'Short line.',
    ];
    lines.forEach((l, i) => page.drawText(l, { x: 72, y: 680 - i * 18, size: 11, font }));
    page.drawText('Grey footnote text for the colour test.', { x: 72, y: 560, size: 9, font, color: grayscale(0.35) });
  }
  return doc.save();
}

export async function bigPdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Page ${p + 1}`, { x: 72, y: 740, size: 16, font });
    for (let i = 0; i < 40; i++) {
      page.drawText(`${i + 1}. ${LOREM.slice((i * 7) % 60, ((i * 7) % 60) + 80)}`, { x: 72, y: 710 - i * 16, size: 10, font });
    }
  }
  return doc.save();
}

export async function multiColumnPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const page = doc.addPage([612, 792]);
  const left = ['Left column text begins here', 'with several short lines that', 'mention the column layout and', 'end before the gutter.'];
  const right = ['Right column text starts on', 'the same baselines as the left', 'column, separated by a gutter.', 'The end of the right column.'];
  left.forEach((l, i) => page.drawText(l, { x: 54, y: 700 - i * 14, size: 11, font }));
  right.forEach((l, i) => page.drawText(l, { x: 320, y: 700 - i * 14, size: 11, font }));
  return doc.save();
}

export async function rotatedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([612, 792]);
  p1.setRotation(degrees(90));
  p1.drawText('This page is rotated ninety degrees.', { x: 72, y: 700, size: 12, font });
  p1.drawText('Rotate the sheet and the words stay editable.', { x: 72, y: 680, size: 12, font });
  const p2 = doc.addPage([612, 792]);
  p2.drawText('Slanted words at thirty degrees', { x: 120, y: 400, size: 14, font, rotate: degrees(30) });
  return doc.save();
}

export async function mixedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const tinos = await doc.embedFont(await fontFile('tinos-latin-400-normal.woff'), { subset: false });
  const arimoBold = await doc.embedFont(await fontFile('arimo-latin-700-normal.woff'), { subset: false });
  const cousine = await doc.embedFont(await fontFile('cousine-latin-400-normal.woff'), { subset: false });
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Serif body text in Tinos for the mixed font test.', { x: 72, y: 700, size: 12, font: tinos });
  page.drawText('Bold Heading In Arimo', { x: 72, y: 670, size: 16, font: arimoBold, color: rgb(0.8, 0.15, 0.1) });
  page.drawText('const answer = 42; // monospaced', { x: 72, y: 640, size: 10, font: cousine, color: cmyk(0, 0, 0, 0.8) });
  page.drawText('Label:', { x: 72, y: 610, size: 12, font: helv });
  page.drawText('value in serif', { x: 112, y: 610, size: 12, font: tinos, color: rgb(0.1, 0.3, 0.6) });
  return doc.save();
}

export async function subsetPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const f = await doc.embedFont(await fontFile('gelasio-latin-400-normal.woff'), { subset: true });
  const page = doc.addPage([612, 792]);
  page.drawText('Total: 1200 units shipped', { x: 72, y: 700, size: 14, font: f });
  page.drawText('Signed by the auditor', { x: 72, y: 676, size: 14, font: f });
  // Rename the font so name matching cannot help: metrics must pick the fallback.
  const saved = await PDFDocument.load(await doc.save());
  const ctx = saved.context;
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const t = obj.get(PDFName.of('Type'));
    if (t === PDFName.of('Font')) obj.set(PDFName.of('BaseFont'), PDFName.of('ABCDEF+MysterySerif'));
    if (t === PDFName.of('FontDescriptor')) obj.set(PDFName.of('FontName'), PDFName.of('ABCDEF+MysterySerif'));
  }
  return saved.save();
}

/** LaTeX-style text: no space glyphs, words separated by TJ kerning. */
export async function kernedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const page = doc.addPage([612, 792]);
  page.node.setFontDictionary(PDFName.of('F1'), font.ref);
  const content = [
    'BT /F1 12 Tf 1 0 0 1 72 700 Tm',
    '[(W) 80 (ord) -333 (spacing) -333 (by) -333 (kerning) -333 (only.)] TJ',
    '0 -16 Td [(Second) -333 (line) -333 (of) -333 (kerned) -333 (text.)] TJ',
    '0 -16 Td (Plain ) Tj (split ) Tj (operators ) Tj (on one line.) Tj',
    'ET',
  ].join('\n');
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(new TextEncoder().encode(content))));
  return doc.save();
}

/** Text inside Form XObjects: one shared across pages, one painted twice on a page. */
export async function formsPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const ctx = doc.context;
  const mkForm = (text: string, size: number) => {
    const body = `BT /F1 ${size} Tf 0 0 Td (${text}) Tj ET`;
    const s = ctx.flateStream(new TextEncoder().encode(body), {
      Type: 'XObject', Subtype: 'Form', BBox: [0, -5, 400, 30],
      Resources: { Font: { F1: font.ref } },
    });
    return ctx.register(s);
  };
  const header = mkForm('Quarterly Header Shared', 14);
  const stamp = mkForm('APPROVED', 10);
  for (let p = 0; p < 2; p++) {
    const page = doc.addPage([612, 792]);
    page.node.setFontDictionary(PDFName.of('F1'), font.ref);
    page.node.setXObject(PDFName.of('Hdr'), header);
    page.node.setXObject(PDFName.of('Stp'), stamp);
    const body = [
      'q 1 0 0 1 72 740 cm /Hdr Do Q',
      'BT /F1 11 Tf 72 700 Td (Body text of the page.) Tj ET',
      ...(p === 0 ? ['q 1 0 0 1 72 600 cm /Stp Do Q', 'q 1 0 0 1 300 600 cm /Stp Do Q'] : []),
    ].join('\n');
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(new TextEncoder().encode(body))));
  }
  return doc.save();
}

/** An image-only page: a rendered page placed as a bitmap on a tinted sheet. */
export async function scannedPdf(): Promise<{ pdf: Uint8Array; words: { text: string; x: number; y: number; width: number; size: number }[] }> {
  const src = await PDFDocument.create();
  const font = await src.embedFont(StandardFonts.TimesRoman);
  const page = src.addPage([612, 792]);
  const lines = ['Scanned invoice number 4471', 'Amount due within thirty days'];
  const words: { text: string; x: number; y: number; width: number; size: number }[] = [];
  lines.forEach((l, i) => {
    const y = 700 - i * 24;
    page.drawText(l, { x: 72, y, size: 16, font });
    let x = 72;
    for (const w of l.split(' ')) {
      const width = font.widthOfTextAtSize(w, 16);
      words.push({ text: w, x, y, width, size: 16 });
      x += width + font.widthOfTextAtSize(' ', 16);
    }
  });
  const srcBytes = await src.save();
  // Rasterise at 150 dpi on a warm paper tone.
  const doc = await openPdf(srcBytes);
  const pg = await doc.getPage(1);
  const scale = 150 / 72;
  const vp = pg.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const c2d = canvas.getContext('2d');
  c2d.fillStyle = '#f3eee3';
  c2d.fillRect(0, 0, canvas.width, canvas.height);
  await pg.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: c2d as unknown as CanvasRenderingContext2D, viewport: vp, background: 'rgba(0,0,0,0)' }).promise;
  await doc.loadingTask.destroy();
  const png = new Uint8Array(await canvas.encode('png'));
  const out = await PDFDocument.create();
  const img = await out.embedPng(png);
  const op = out.addPage([612, 792]);
  op.drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
  return { pdf: await out.save(), words };
}

export async function lockedPdf(): Promise<Uint8Array> {
  const plain = await plainPdf(1);
  const doc = await CantooDocument.load(plain);
  doc.encrypt({ userPassword: PASSWORD, ownerPassword: PASSWORD });
  return doc.save();
}

export async function setTitle(bytes: Uint8Array, title: string): Promise<Uint8Array> {
  const d = await PDFDocument.load(bytes);
  d.setTitle(title);
  d.setSubject(PDFString.of(title).asString());
  return d.save();
}

/** A realistic, typeset multi-page letter (subset-embedded serif and sans) used for e2e runs and screenshots. */
export async function showcasePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle('Harbour & Vale — Annual letter');
  const serif = await doc.embedFont(await fontFile('source-serif-4-latin-400-normal.woff'), { subset: true });
  const serifIt = await doc.embedFont(await fontFile('source-serif-4-latin-400-italic.woff'), { subset: true });
  const sans = await doc.embedFont(await fontFile('inter-latin-500-normal.woff'), { subset: true });
  const sansB = await doc.embedFont(await fontFile('inter-latin-700-normal.woff'), { subset: true });
  const ink = rgb(0.09, 0.09, 0.1);
  const muted = rgb(0.42, 0.4, 0.37);
  const accent = rgb(0.13, 0.27, 0.42);
  const paras = [
    'Dear shareholders, this was the year our small press grew into a studio. We published eleven titles, opened the Lisbon reading room and, for the first time, sold more books abroad than at home.',
    'Revenue rose to 4.2 million euros, an increase of 18 percent on the previous year. Margins held steady because we kept printing close to our readers, in Porto and in Leeds.',
    'We are grateful to every author who trusted us with a manuscript, and to the booksellers who hand-sold our list. The second half of the year belonged to translation: six of our titles now appear in Spanish.',
    'Next year we will open a second studio in Valencia, double the translation fund and keep every edition in print. We will also publish our first illustrated series for young readers.',
  ];
  const wrap = (text: string, size: number, width: number, font: typeof serif) => {
    const words = text.split(' ');
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) > width && cur) {
        lines.push(cur);
        cur = w;
      } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  };
  for (let p = 0; p < 3; p++) {
    const page = doc.addPage([595, 842]);
    page.drawText('HARBOUR & VALE', { x: 64, y: 780, size: 10, font: sansB, color: accent });
    page.drawText(`Annual letter · ${p + 1} of 3`, { x: 400, y: 780, size: 9, font: sans, color: muted });
    page.drawLine({ start: { x: 64, y: 768 }, end: { x: 531, y: 768 }, thickness: 0.6, color: muted });
    let y = 712;
    if (p === 0) {
      page.drawText('A year of quiet growth', { x: 64, y, size: 30, font: serif, color: ink });
      y -= 26;
      page.drawText('Letter from the publisher, March 2026', { x: 64, y, size: 12, font: serifIt, color: muted });
      y -= 40;
    } else {
      page.drawText(p === 1 ? 'What we published' : 'What comes next', { x: 64, y, size: 20, font: serif, color: ink });
      y -= 34;
    }
    for (const para of p === 0 ? paras : paras.slice().reverse()) {
      for (const line of wrap(para, 11.5, 467, serif)) {
        page.drawText(line, { x: 64, y, size: 11.5, font: serif, color: ink, lineHeight: 17 });
        y -= 17;
      }
      y -= 11;
    }
    page.drawText('Revenue', { x: 64, y: y - 10, size: 9, font: sansB, color: accent });
    page.drawText('4.2 million euros', { x: 64, y: y - 28, size: 16, font: serif, color: ink });
    page.drawText('Titles', { x: 230, y: y - 10, size: 9, font: sansB, color: accent });
    page.drawText('eleven', { x: 230, y: y - 28, size: 16, font: serif, color: ink });
    page.drawText('Translations', { x: 380, y: y - 10, size: 9, font: sansB, color: accent });
    page.drawText('six languages', { x: 380, y: y - 28, size: 16, font: serif, color: ink });
    page.drawText('Harbour & Vale Press · Rua das Flores 12, Porto', { x: 64, y: 60, size: 8.5, font: sans, color: muted });
  }
  return doc.save();
}
