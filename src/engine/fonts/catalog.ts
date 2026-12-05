/**
 * The bundled library of open-licence replacement faces and the logic that
 * picks the closest one for an original PDF font: by name first, then by
 * measured shape metrics.
 */
import { FACES } from './catalog.generated';
import type { FontMetrics } from './pdffont';

export interface CatalogFace {
  slug: string;
  cls: 'sans' | 'serif' | 'mono';
  weight: number;
  italic: boolean;
  postscript: string;
  family: string;
  xHeight: number;
  capHeight: number;
  ascent: number;
  descent: number;
  avgWidth: number;
  hasExt: boolean;
}

export interface FaceMatch {
  face: CatalogFace;
  reason: 'name' | 'metrics';
}

/** Name patterns -> bundled family. Metric-compatible clones come first. */
const ALIASES: [RegExp, string][] = [
  [/^(arial|helvetica|arimo|liberationsans|nimbussans|helveticaneue|freesans|swiss)/, 'arimo'],
  [/^(times|tinos|liberationserif|nimbusroman|timesnewroman|tnr|freeserif|dutch)/, 'tinos'],
  [/^(courier|cousine|liberationmono|nimbusmono|freemono)/, 'cousine'],
  [/^(calibri|carlito)/, 'carlito'],
  [/^(cambria|caladea)/, 'caladea'],
  [/^(georgia|gelasio)/, 'gelasio'],
  [/^(verdana|dejavusans(?!mono)|tahoma|bitstreamvera|vera(?!mono))/, 'dejavu-sans'],
  [/^(inter)/, 'inter'],
  [/^(roboto(?!mono|slab))/, 'roboto'],
  [/^(opensans|segoe|segoeui)/, 'open-sans'],
  [/^(lato)/, 'lato'],
  [/^(sourcesans)/, 'source-sans-3'],
  [/^(sourceserif)/, 'source-serif-4'],
  [/^(notosans(?!mono))/, 'noto-sans'],
  [/^(notoserif)/, 'noto-serif'],
  [/^(ebgaramond|garamond|adobegaramond|stempelgaramond|palatino|bookantiqua|minion)/, 'eb-garamond'],
  [/^(merriweather)/, 'merriweather'],
  [/^(jetbrainsmono|consolas|menlo|monaco|sfmono|dejavusansmono|robotomono|sourcecodepro|firacode|firamono|lucidaconsole)/, 'jetbrains-mono'],
  [/^(cmr|lmroman|latinmodern|computermodern|charter|bitstreamcharter)/, 'source-serif-4'],
  [/^(cmss|lmsans)/, 'source-sans-3'],
  [/^(cmtt|lmmono)/, 'cousine'],
  [/^(gill|futura|avenir|proxima|montserrat|myriad|frutiger|ubuntu|trebuchet|century gothic|centurygothic)/, 'lato'],
];

export function weightFromName(name: string, bold: boolean): number {
  const n = name.toLowerCase();
  if (/(black|heavy|extrabold|ultrabold)/.test(n)) return 800;
  if (/(semibold|demibold|demi)/.test(n)) return 600;
  if (/bold/.test(n)) return 700;
  if (/medium/.test(n)) return 500;
  if (/(light|thin)/.test(n)) return 300;
  return bold ? 700 : 400;
}

function closestFace(slug: string, weight: number, italic: boolean): CatalogFace | undefined {
  const cands = FACES.filter((f) => f.slug === slug);
  if (!cands.length) return undefined;
  return cands
    .slice()
    .sort((a, b) => score(a) - score(b))[0];
  function score(f: CatalogFace) {
    return Math.abs(f.weight - weight) / 100 + (f.italic === italic ? 0 : 5);
  }
}

export function matchFace(baseFont: string, metrics: FontMetrics): FaceMatch {
  const key = baseFont.toLowerCase().replace(/[^a-z0-9]/g, '');
  const weight = weightFromName(baseFont, metrics.bold);
  const italic = metrics.italic || /italic|oblique/i.test(baseFont);
  for (const [re, slug] of ALIASES) {
    if (re.test(key)) {
      const face = closestFace(slug, weight, italic);
      if (face) return { face, reason: 'name' };
    }
  }
  return { face: matchByMetrics(metrics, weight, italic), reason: 'metrics' };
}

export function matchByMetrics(m: FontMetrics, weight: number, italic: boolean): CatalogFace {
  const ratio = m.xHeight / (m.capHeight || 0.7);
  const widthPerX = m.avgWidth / (m.xHeight || 0.5);
  const cls: CatalogFace['cls'] = m.mono ? 'mono' : m.serif ? 'serif' : 'sans';
  let best = FACES[0];
  let bestScore = Infinity;
  for (const f of FACES) {
    const s =
      Math.abs(f.xHeight / f.capHeight - ratio) * 6 +
      Math.abs(f.avgWidth / f.xHeight - widthPerX) * 2 +
      (f.cls === cls ? 0 : 3) +
      Math.abs(f.weight - weight) / 250 +
      (f.italic === italic ? 0 : 4);
    if (s < bestScore) {
      bestScore = s;
      best = f;
    }
  }
  return best;
}

export function faceFile(face: CatalogFace, ext: boolean): string {
  return `${face.slug}-latin${ext ? '-ext' : ''}-${face.weight}-${face.italic ? 'italic' : 'normal'}.woff`;
}

/** Default face for OCR/scanned text where the original typeface is unknown. */
export function defaultFace(serif: boolean, bold: boolean): CatalogFace {
  return closestFace(serif ? 'tinos' : 'arimo', bold ? 700 : 400, false) as CatalogFace;
}

export const ALL_FACES = FACES;
