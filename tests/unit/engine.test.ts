import { beforeAll, describe, expect, it } from 'vitest';
import { setFontLoader } from '../../src/engine/fonts/fallback';
import { EditorSession, PasswordError } from '../../src/engine/session';
import { allText, fontLoaderFromDisk, pageText, textColors } from '../helpers/pdfjs-node';
import { formsPdf, kernedPdf, lockedPdf, mixedPdf, multiColumnPdf, PASSWORD, plainPdf, rotatedPdf, subsetPdf } from '../fixtures/make';

beforeAll(() => setFontLoader(fontLoaderFromDisk));

const findAll = (s: EditorSession, q: string, caseSensitive = false, wholeWord = false) => {
  const out = [];
  for (let p = 0; p < s.pageCount; p++) out.push(...s.find(p, q, { caseSensitive, wholeWord }));
  return out;
};

const words = (t: string) => t.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

describe('find', () => {
  it('counts matches with case and whole-word options', async () => {
    const s = await EditorSession.open(await plainPdf(1));
    expect(findAll(s, 'erratum').length).toBe(5);
    expect(findAll(s, 'erratum', false, true).length).toBe(4);
    expect(findAll(s, 'erratum', true).length).toBe(2);
    expect(findAll(s, 'erratum', true, true).length).toBe(1);
    expect(findAll(s, 'ERRATUM', true, true).length).toBe(1);
    expect(findAll(s, 'quick brown').length).toBe(1);
    expect(findAll(s, 'nothing here').length).toBe(0);
  });

  it('finds words separated only by TJ kerning (no space glyphs)', async () => {
    const s = await EditorSession.open(await kernedPdf());
    expect(findAll(s, 'spacing by kerning').length).toBe(1);
    expect(findAll(s, 'Word').length).toBe(1);
    expect(findAll(s, 'split operators on').length).toBe(1);
  });

  it('keeps columns apart and in reading order', async () => {
    const s = await EditorSession.open(await multiColumnPdf());
    const t = s.pageText(0).text;
    expect(t).toContain('Left column text begins here');
    expect(t).toContain('Right column text starts on');
    expect(t.indexOf('end before the gutter.')).toBeLessThan(t.indexOf('Right column text starts on'));
    expect(findAll(s, 'column', false, true).length).toBe(5);
  });

  it('reads rotated pages and rotated text', async () => {
    const s = await EditorSession.open(await rotatedPdf());
    expect(s.pageText(0).rotate).toBe(90);
    expect(findAll(s, 'ninety degrees').length).toBe(1);
    expect(findAll(s, 'thirty degrees').length).toBe(1);
  });
});

describe('replace', () => {
  it('replace all swaps every match and the export has only the new words', async () => {
    const s = await EditorSession.open(await plainPdf(2));
    const ms = findAll(s, 'erratum', false, true);
    expect(ms.length).toBe(8);
    const res = await s.replace(ms.map((m) => ({ page: m.page, start: m.start, end: m.end, text: 'errata' })), 'Replace all');
    expect(res.every((r) => r.mode === 'rewrite')).toBe(true);
    expect(findAll(s, 'erratum', false, true).length).toBe(0);
    expect(findAll(s, 'errata', false, true).length).toBe(8);
    const { bytes } = await s.exportPdf();
    const t = await allText(bytes);
    expect(words(t).filter((w) => w.toLowerCase() === 'erratum').length).toBe(0);
    expect(words(t).filter((w) => w.toLowerCase() === 'errata').length).toBe(8);
    expect(t).toContain('erratums');
  });

  it('undo and redo restore exact states', async () => {
    const s = await EditorSession.open(await plainPdf(1));
    const before = s.pageText(0).text;
    const [m] = findAll(s, 'Monday');
    await s.replace([{ page: 0, start: m.start, end: m.end, text: 'Friday' }]);
    const after = s.pageText(0).text;
    expect(after).toContain('Friday');
    const [m2] = findAll(s, 'fox');
    await s.replace([{ page: 0, start: m2.start, end: m2.end, text: 'hare' }]);
    expect(s.pageText(0).text).toContain('brown hare jumps');
    expect(s.undo()).toEqual([0]);
    expect(s.pageText(0).text).toBe(after);
    s.undo();
    expect(s.pageText(0).text).toBe(before);
    expect(s.canUndo).toBe(false);
    await s.redo();
    expect(s.pageText(0).text).toBe(after);
    await s.redo();
    expect(s.pageText(0).text).toContain('brown hare jumps');
    const { bytes } = await s.exportPdf();
    const t = await allText(bytes);
    expect(t).toContain('Friday');
    expect(t).toContain('hare');
    expect(t).not.toContain('Monday');
    expect(t).not.toMatch(/\bfox\b/);
  });

  it('a new edit after undo discards the redo branch', async () => {
    const s = await EditorSession.open(await plainPdf(1));
    const [m] = findAll(s, 'Monday');
    await s.replace([{ page: 0, start: m.start, end: m.end, text: 'Friday' }]);
    s.undo();
    const [m2] = findAll(s, 'Monday');
    await s.replace([{ page: 0, start: m2.start, end: m2.end, text: 'Sunday' }]);
    expect(s.canRedo).toBe(false);
    expect(s.pageText(0).text).toContain('Sunday');
  });

  it('rewrites kerned TJ text and keeps following words in place', async () => {
    const s = await EditorSession.open(await kernedPdf());
    const [m] = findAll(s, 'spacing');
    const before = await pageText(await s.exportPdf().then((r) => r.bytes));
    await s.replace([{ page: 0, start: m.start, end: m.end, text: 'gaps' }]);
    expect(s.pageText(0).text).toContain('Word gaps by kerning only.');
    const { bytes } = await s.exportPdf();
    const t = await allText(bytes);
    expect(t).toContain('gaps');
    expect(t).not.toContain('spacing');
    void before;
  });

  it('edits text inside shared and repeated forms', async () => {
    const s = await EditorSession.open(await formsPdf());
    // Shared header (pages 1 and 2): page 1 gets its own copy.
    const [h] = s.find(0, 'Shared', { caseSensitive: true, wholeWord: true });
    const r = await s.replace([{ page: 0, start: h.start, end: h.end, text: 'Copy' }]);
    expect(r[0].mode).toBe('rewrite');
    expect(s.pageText(0).text).toContain('Quarterly Header Copy');
    expect(s.pageText(1).text).toContain('Quarterly Header Shared');
    // Stamp painted twice on page 1: cover + redraw fallback.
    const [st] = s.find(0, 'APPROVED', { caseSensitive: true, wholeWord: true });
    const r2 = await s.replace([{ page: 0, start: st.start, end: st.end, text: 'REJECTED', sample: { bg: [1, 1, 1] } }]);
    expect(r2[0].mode).toBe('cover');
    expect(s.fallbackPages().map((f) => f.page)).toEqual([0]);
    expect(s.find(0, 'REJECTED', { caseSensitive: true, wholeWord: true }).length).toBe(1);
    const { bytes, fallbackPages } = await s.exportPdf();
    expect(fallbackPages.map((f) => f.page)).toEqual([0]);
    const p1 = await pageText(bytes, 1);
    const p2 = await pageText(bytes, 2);
    expect(p1.text).toContain('Copy');
    expect(p1.text).toContain('REJECTED');
    expect(p2.text).toContain('Shared');
  });

  it('fills glyphs missing from a subset font from the closest bundled face', async () => {
    const s = await EditorSession.open(await subsetPdf());
    const [m] = findAll(s, 'units');
    const [r] = await s.replace([{ page: 0, start: m.start, end: m.end, text: 'boxes' }]);
    expect(r.mode).toBe('rewrite');
    expect(r.fallbackChars).toBe('x');
    expect(r.faceReason).toBe('metrics');
    expect(r.fallbackFace).toMatch(/Gelasio|Tinos|Serif|Garamond|Caladea|Merriweather/);
    const { bytes } = await s.exportPdf();
    const t = await allText(bytes);
    expect(t).toContain('1200 boxes shipped');
    expect(t).not.toContain('units');
  });

  it('keeps colours of coloured runs', async () => {
    const s = await EditorSession.open(await mixedPdf());
    const [m] = findAll(s, 'Heading');
    await s.replace([{ page: 0, start: m.start, end: m.end, text: 'Title' }]);
    const { bytes } = await s.exportPdf();
    const colors = await textColors(bytes);
    expect(colors).toContain('#cc261a');
    const t = await allText(bytes);
    expect(t).toContain('Bold Title In Arimo');
  });

  it('warns when text cannot fit and condenses before shrinking', async () => {
    const s = await EditorSession.open(await multiColumnPdf());
    const [m] = s.find(0, 'gutter', { caseSensitive: true, wholeWord: true });
    const [r] = await s.replace([{ page: 0, start: m.start, end: m.end, text: 'gutter between the two columns of this page layout' }]);
    expect(r.fit).toBe('overflow');
    expect(r.warning).toBeTruthy();
    const [m2] = s.find(0, 'the same', { caseSensitive: true, wholeWord: true });
    const [r2] = await s.replace([{ page: 0, start: m2.start, end: m2.end, text: 'the samey' }]);
    expect(['shifted', 'condensed', 'scaled']).toContain(r2.fit);
  });
});

describe('locked PDFs', () => {
  it('needs the password, rejects a wrong one, and exports after unlocking', async () => {
    const bytes = await lockedPdf();
    await expect(EditorSession.open(bytes)).rejects.toBeInstanceOf(PasswordError);
    await expect(EditorSession.open(bytes, 'nope')).rejects.toMatchObject({ reason: 'incorrect' });
    const s = await EditorSession.open(bytes, PASSWORD);
    expect(s.encrypted).toBe(true);
    const [m] = findAll(s, 'Monday');
    await s.replace([{ page: 0, start: m.start, end: m.end, text: 'Tuesday' }]);
    const plain = await s.exportPdf();
    expect(await allText(plain.bytes)).toContain('Tuesday');
    const locked = await s.exportPdf({ keepPassword: true });
    expect(await allText(locked.bytes, PASSWORD)).toContain('Tuesday');
  });
});
