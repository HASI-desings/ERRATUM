/** Builds text-showing operator sequences (TJ arrays, font switches). */
import { fmtNum, hexString, literalString } from '../pdf/lexer';
import type { FillColor } from '../model/types';
import { escapeName } from '../pdf/lexer';

export class OpWriter {
  readonly parts: string[] = [];
  private arr: string[] = [];
  private bytes: number[] = [];
  private hex = false;
  private pendingNum = 0;
  private hasPending = false;

  constructor(private readonly preferHex: boolean) {}

  private flushBytes() {
    if (!this.bytes.length) return;
    const b = Uint8Array.from(this.bytes);
    this.arr.push(this.hex || this.preferHex ? hexString(b) : literalString(b));
    this.bytes = [];
    this.hex = false;
  }

  private flushNum() {
    if (!this.hasPending) return;
    if (Math.abs(this.pendingNum) > 1e-6) this.arr.push(fmtNum(this.pendingNum));
    this.pendingNum = 0;
    this.hasPending = false;
  }

  num(n: number): void {
    if (!Number.isFinite(n) || Math.abs(n) < 1e-9) return;
    this.flushBytes();
    this.pendingNum += n;
    this.hasPending = true;
  }

  glyph(b: Uint8Array, hex: boolean): void {
    this.flushNum();
    if (hex) this.hex = true;
    for (const x of b) this.bytes.push(x);
  }

  closeArray(): void {
    this.flushBytes();
    this.flushNum();
    if (this.arr.length) this.parts.push(`[${this.arr.join(' ')}] TJ`);
    this.arr = [];
  }

  raw(cmd: string): void {
    this.closeArray();
    this.parts.push(cmd);
  }

  text(): string {
    this.closeArray();
    return this.parts.join('\n');
  }
}

export function fontCmd(res: string, size: number): string {
  return `/${escapeName(res)} ${fmtNum(size)} Tf`;
}

/** Fill colour operators reproducing a captured colour. */
export function fillColorOps(c: FillColor, pageCsNames: Set<string>): string {
  const n = (v: number[]) => v.map(fmtNum).join(' ');
  switch (c.space) {
    case 'gray':
      return `${n(c.comps.slice(0, 1))} g`;
    case 'rgb':
      return `${n(c.comps.slice(0, 3))} rg`;
    case 'cmyk':
      return `${n(c.comps.slice(0, 4))} k`;
    case 'named':
      if (c.csName && pageCsNames.has(c.csName)) return `/${escapeName(c.csName)} cs ${n(c.comps)} scn`;
      return `${n(c.rgb)} rg`;
    default:
      return `${n(c.rgb)} rg`;
  }
}
