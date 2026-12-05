/** Text search over page text, with case and whole-word options. */
import type { PageText } from './model/layout';

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
}

export interface TextRange {
  start: number;
  end: number;
}

const FOLD: Record<string, string> = {
  '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u201b': "'", '\u2032': "'",
  '\u201c': '"', '\u201d': '"', '\u201e': '"', '\u2033': '"',
  '\u00a0': ' ', '\u2009': ' ', '\u202f': ' ', '\u2002': ' ', '\u2003': ' ',
  '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u00ad': '-',
};

/** Length-preserving normalisation so offsets map 1:1 back to the page text. */
export function foldText(s: string, caseSensitive: boolean): string {
  let out = '';
  for (const ch of s) {
    let c = FOLD[ch] ?? ch;
    if (!caseSensitive) {
      const l = c.toLowerCase();
      if (l.length === c.length) c = l;
    }
    out += c;
  }
  return out;
}

const WORD = /[\p{L}\p{N}\p{M}_]/u;

export function findInText(text: string, query: string, opts: FindOptions): TextRange[] {
  if (!query) return [];
  const hay = foldText(text, opts.caseSensitive);
  const needle = foldText(query.replace(/\s+/g, ' '), opts.caseSensitive);
  const out: TextRange[] = [];
  let i = 0;
  // Treat runs of whitespace in the text as matching a single space in the query.
  if (!needle.includes(' ')) {
    while ((i = hay.indexOf(needle, i)) !== -1) {
      const end = i + needle.length;
      if (!opts.wholeWord || isBoundary(hay, i, end)) out.push({ start: i, end });
      i = end > i ? end : i + 1;
    }
    return out;
  }
  const parts = needle.split(' ').map(escapeRe);
  const re = new RegExp(parts.join('[ \\t]+'), 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(hay))) {
    const s = m.index, e = s + m[0].length;
    if (!opts.wholeWord || isBoundary(hay, s, e)) out.push({ start: s, end: e });
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

function isBoundary(s: string, start: number, end: number): boolean {
  const before = start > 0 ? s[start - 1] : '';
  const after = end < s.length ? s[end] : '';
  const firstIsWord = WORD.test(s[start] ?? '');
  const lastIsWord = WORD.test(s[end - 1] ?? '');
  return !(firstIsWord && before && WORD.test(before)) && !(lastIsWord && after && WORD.test(after));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findInPage(pt: PageText, query: string, opts: FindOptions): TextRange[] {
  // Never match across a line break.
  return findInText(pt.text, query, opts).filter((r) => !pt.text.slice(r.start, r.end).includes('\n'));
}
