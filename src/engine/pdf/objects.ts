/** Small typed helpers over pdf-lib's low-level object model. */
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFContext,
  type PDFObject,
} from 'pdf-lib';

export const N = (s: string): PDFName => PDFName.of(s);

export function resolve(ctx: PDFContext, o: PDFObject | undefined): PDFObject | undefined {
  let cur = o;
  let guard = 0;
  while (cur instanceof PDFRef && guard++ < 32) cur = ctx.lookup(cur);
  return cur;
}

export function dictGet(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFObject | undefined {
  if (!d) return undefined;
  return resolve(ctx, d.get(N(key)));
}

export function getDict(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFDict | undefined {
  const v = dictGet(ctx, d, key);
  if (v instanceof PDFDict) return v;
  if (v instanceof PDFStream) return v.dict;
  return undefined;
}

export function getArray(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFArray | undefined {
  const v = dictGet(ctx, d, key);
  return v instanceof PDFArray ? v : undefined;
}

export function getNumber(ctx: PDFContext, d: PDFDict | undefined, key: string): number | undefined {
  const v = dictGet(ctx, d, key);
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

export function getName(ctx: PDFContext, d: PDFDict | undefined, key: string): string | undefined {
  const v = dictGet(ctx, d, key);
  return v instanceof PDFName ? decodeName(v) : undefined;
}

export function decodeName(n: PDFName): string {
  return n.decodeText();
}

export function getStream(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFStream | undefined {
  const v = dictGet(ctx, d, key);
  return v instanceof PDFStream ? v : undefined;
}

export function arrayNumbers(ctx: PDFContext, a: PDFArray | undefined): number[] {
  if (!a) return [];
  const out: number[] = [];
  for (let i = 0; i < a.size(); i++) {
    const v = resolve(ctx, a.get(i));
    out.push(v instanceof PDFNumber ? v.asNumber() : 0);
  }
  return out;
}

export function streamBytes(s: PDFStream): Uint8Array {
  if (s instanceof PDFRawStream) {
    const filter = s.dict.get(N('Filter'));
    if (!filter) return s.contents;
    return decodePDFRawStream(s).decode();
  }
  const anyStream = s as unknown as { getUnencodedContents?: () => Uint8Array; getContents: () => Uint8Array };
  if (anyStream.getUnencodedContents) return anyStream.getUnencodedContents();
  return anyStream.getContents();
}

export function stringBytes(o: PDFObject | undefined): Uint8Array | undefined {
  if (o instanceof PDFHexString || o instanceof PDFString) return o.asBytes();
  return undefined;
}

export function refKey(o: PDFObject | undefined): string | undefined {
  return o instanceof PDFRef ? `${o.objectNumber}_${o.generationNumber}` : undefined;
}
