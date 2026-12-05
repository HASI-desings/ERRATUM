import { beforeAll, describe, expect, it } from 'vitest';
import { setFontLoader } from '../../src/engine/fonts/fallback';
import { EditableDocument } from '../../src/engine/edit/document';
import { findInPage } from '../../src/engine/find';
import { fontLoaderFromDisk, allText } from '../helpers/pdfjs-node';
import { plainPdf } from '../fixtures/make';

beforeAll(() => setFontLoader(fontLoaderFromDisk));

describe('smoke', () => {
  it('reads and replaces', async () => {
    const ed = await EditableDocument.load(await plainPdf(1));
    const st = ed.state(0);
    console.log(JSON.stringify(st.text.text));
    const m = findInPage(st.text, 'Monday', { caseSensitive: false, wholeWord: true });
    expect(m.length).toBe(1);
    const r = await ed.replace(0, { start: m[0].start, end: m[0].end, text: 'Thursday' });
    console.log(r);
    const out = await ed.save();
    const t = await allText(out);
    console.log(t);
    expect(t).toContain('Thursday');
    expect(t).not.toContain('Monday');
  });
});
