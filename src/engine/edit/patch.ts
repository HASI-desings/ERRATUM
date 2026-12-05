/**
 * Additive patches to original font dictionaries so newly written codes have
 * correct widths and extract to the right Unicode text.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, type PDFContext } from 'pdf-lib';
import { arrayNumbers, getArray, resolve } from '../pdf/objects';
import type { PdfFont } from '../fonts/pdffont';

/** Ensures every code has a usable declared width. Returns true if the dict changed. */
export function patchWidths(ctx: PDFContext, font: PdfFont, codes: number[]): boolean {
  const dict = font.dict;
  const todo = codes.filter((c) => {
    const adv = font.programAdvance(c);
    if (adv === undefined) return false;
    const dw = font.declaredWidth(c);
    if (font.composite) return dw === undefined && Math.abs(adv - font.defaultCidWidth) > 0.5;
    return !font.hasDeclaredWidth(c) || dw === undefined || dw === 0;
  });
  if (!todo.length) return false;
  if (font.composite) {
    const desc = getArray(ctx, dict, 'DescendantFonts');
    const cid = desc ? resolve(ctx, desc.get(0)) : undefined;
    if (!(cid instanceof PDFDict)) return false;
    let w = resolve(ctx, cid.get(PDFName.of('W')));
    if (!(w instanceof PDFArray)) {
      w = ctx.obj([]);
      cid.set(PDFName.of('W'), w);
    }
    if (!(w instanceof PDFArray)) return false;
    for (const c of todo) {
      const adv = font.programAdvance(c) as number;
      w.push(PDFNumber.of(c));
      w.push(ctx.obj([PDFNumber.of(Math.round(adv * 100) / 100)]));
    }
    return true;
  }
  const [first, last] = font.simpleRange;
  const existing = arrayNumbers(ctx, getArray(ctx, dict, 'Widths'));
  const lo = Math.min(first, ...todo);
  const hi = Math.max(last >= first ? last : first, ...todo);
  const mw = font.missingWidthValue;
  const out: number[] = [];
  for (let c = lo; c <= hi; c++) {
    const idx = c - first;
    let v = idx >= 0 && idx < existing.length ? existing[idx] : mw;
    if (todo.includes(c)) v = Math.round((font.programAdvance(c) as number) * 100) / 100;
    out.push(v);
  }
  dict.set(PDFName.of('FirstChar'), PDFNumber.of(lo));
  dict.set(PDFName.of('LastChar'), PDFNumber.of(hi));
  dict.set(PDFName.of('Widths'), ctx.obj(out.map((v) => PDFNumber.of(v))));
  return true;
}

const hex = (n: number, bytes: number) => n.toString(16).toUpperCase().padStart(bytes * 2, '0');

function utf16Hex(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) out += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return out;
}

/** Rewrites the font's ToUnicode CMap to include the given code -> text pairs. */
export function patchToUnicode(ctx: PDFContext, font: PdfFont, add: Map<number, string>): boolean {
  if (!add.size) return false;
  const entries = font.toUnicodeEntries();
  let changed = false;
  for (const [c, u] of add) {
    if (entries.get(c) !== u) {
      entries.set(c, u);
      changed = true;
    }
  }
  if (!changed) return false;
  const bytes = font.codeLength;
  const list = [...entries.entries()].sort((a, b) => a[0] - b[0]);
  let body = '';
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    body += `${chunk.length} beginbfchar\n`;
    for (const [c, u] of chunk) body += `<${hex(c, bytes)}> <${utf16Hex(u)}>\n`;
    body += 'endbfchar\n';
  }
  const cmap =
    '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
    '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n' +
    `1 begincodespacerange\n<${hex(0, bytes)}> <${'FF'.repeat(bytes)}>\nendcodespacerange\n` +
    body +
    'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
  const stream = ctx.flateStream(new TextEncoder().encode(cmap));
  font.dict.set(PDFName.of('ToUnicode'), ctx.register(stream));
  return true;
}
