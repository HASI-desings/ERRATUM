/**
 * Base encodings (code -> glyph name) and a glyph-name -> Unicode table that
 * covers every name those encodings use plus common extras.
 */

const ASCII_NAMES =
  'space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde'.split(
    ' ',
  );

const LATIN1_NAMES =
  'exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot hyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis'.split(
    ' ',
  );

const MAC_HIGH =
  'Adieresis Aring Ccedilla Eacute Ntilde Odieresis Udieresis aacute agrave acircumflex adieresis atilde aring ccedilla eacute egrave ecircumflex edieresis iacute igrave icircumflex idieresis ntilde oacute ograve ocircumflex odieresis otilde uacute ugrave ucircumflex udieresis dagger degree cent sterling section bullet paragraph germandbls registered copyright trademark acute dieresis notequal AE Oslash infinity plusminus lessequal greaterequal yen mu partialdiff summation product pi integral ordfeminine ordmasculine Omega ae oslash questiondown exclamdown logicalnot radical florin approxequal Delta guillemotleft guillemotright ellipsis space Agrave Atilde Otilde OE oe endash emdash quotedblleft quotedblright quoteleft quoteright divide lozenge ydieresis Ydieresis fraction currency guilsinglleft guilsinglright fi fl daggerdbl periodcentered quotesinglbase quotedblbase perthousand Acircumflex Ecircumflex Aacute Edieresis Egrave Iacute Icircumflex Idieresis Igrave Oacute Ocircumflex apple Ograve Uacute Ucircumflex Ugrave dotlessi circumflex tilde macron breve dotaccent ring cedilla hungarumlaut ogonek caron'.split(
    ' ',
  );

function table(entries: Record<number, string>, base?: (string | undefined)[]): (string | undefined)[] {
  const t: (string | undefined)[] = base ? base.slice() : new Array(256).fill(undefined);
  for (const [k, v] of Object.entries(entries)) t[Number(k)] = v;
  return t;
}

const asciiTable = (): (string | undefined)[] => {
  const t: (string | undefined)[] = new Array(256).fill(undefined);
  ASCII_NAMES.forEach((n, i) => (t[32 + i] = n));
  return t;
};

export const StandardEncoding = table(
  {
    39: 'quoteright', 96: 'quoteleft', 161: 'exclamdown', 162: 'cent', 163: 'sterling', 164: 'fraction', 165: 'yen',
    166: 'florin', 167: 'section', 168: 'currency', 169: 'quotesingle', 170: 'quotedblleft', 171: 'guillemotleft',
    172: 'guilsinglleft', 173: 'guilsinglright', 174: 'fi', 175: 'fl', 177: 'endash', 178: 'dagger', 179: 'daggerdbl',
    180: 'periodcentered', 182: 'paragraph', 183: 'bullet', 184: 'quotesinglbase', 185: 'quotedblbase',
    186: 'quotedblright', 187: 'guillemotright', 188: 'ellipsis', 189: 'perthousand', 191: 'questiondown', 193: 'grave',
    194: 'acute', 195: 'circumflex', 196: 'tilde', 197: 'macron', 198: 'breve', 199: 'dotaccent', 200: 'dieresis',
    202: 'ring', 203: 'cedilla', 205: 'hungarumlaut', 206: 'ogonek', 207: 'caron', 208: 'emdash', 225: 'AE',
    227: 'ordfeminine', 232: 'Lslash', 233: 'Oslash', 234: 'OE', 235: 'ordmasculine', 241: 'ae', 245: 'dotlessi',
    248: 'lslash', 249: 'oslash', 250: 'oe', 251: 'germandbls',
  },
  asciiTable(),
);

export const WinAnsiEncoding = (() => {
  const t = table(
    {
      128: 'Euro', 130: 'quotesinglbase', 131: 'florin', 132: 'quotedblbase', 133: 'ellipsis', 134: 'dagger',
      135: 'daggerdbl', 136: 'circumflex', 137: 'perthousand', 138: 'Scaron', 139: 'guilsinglleft', 140: 'OE',
      142: 'Zcaron', 145: 'quoteleft', 146: 'quoteright', 147: 'quotedblleft', 148: 'quotedblright', 149: 'bullet',
      150: 'endash', 151: 'emdash', 152: 'tilde', 153: 'trademark', 154: 'scaron', 155: 'guilsinglright', 156: 'oe',
      158: 'zcaron', 159: 'Ydieresis', 160: 'space',
    },
    asciiTable(),
  );
  LATIN1_NAMES.forEach((n, i) => (t[161 + i] = n));
  t[173] = 'hyphen';
  return t;
})();

export const MacRomanEncoding = (() => {
  const t = asciiTable();
  MAC_HIGH.forEach((n, i) => (t[128 + i] = n));
  return t;
})();

export function baseEncoding(name: string | undefined): (string | undefined)[] | undefined {
  switch (name) {
    case 'WinAnsiEncoding':
      return WinAnsiEncoding;
    case 'MacRomanEncoding':
      return MacRomanEncoding;
    case 'StandardEncoding':
      return StandardEncoding;
    case 'MacExpertEncoding':
      return StandardEncoding;
    default:
      return undefined;
  }
}

const EXTRA: Record<string, number> = {
  quoteright: 0x2019, quoteleft: 0x2018, fraction: 0x2044, florin: 0x192, quotesingle: 0x27, quotedblleft: 0x201c,
  guilsinglleft: 0x2039, guilsinglright: 0x203a, fi: 0xfb01, fl: 0xfb02, ff: 0xfb00, ffi: 0xfb03, ffl: 0xfb04,
  endash: 0x2013, emdash: 0x2014, dagger: 0x2020, daggerdbl: 0x2021, bullet: 0x2022, quotesinglbase: 0x201a,
  quotedblbase: 0x201e, quotedblright: 0x201d, ellipsis: 0x2026, perthousand: 0x2030, grave: 0x60, circumflex: 0x2c6,
  tilde: 0x2dc, breve: 0x2d8, dotaccent: 0x2d9, ring: 0x2da, hungarumlaut: 0x2dd, ogonek: 0x2db, caron: 0x2c7,
  Lslash: 0x141, lslash: 0x142, OE: 0x152, oe: 0x153, dotlessi: 0x131, Euro: 0x20ac, Scaron: 0x160, scaron: 0x161,
  Zcaron: 0x17d, zcaron: 0x17e, Ydieresis: 0x178, trademark: 0x2122, notequal: 0x2260, infinity: 0x221e,
  lessequal: 0x2264, greaterequal: 0x2265, partialdiff: 0x2202, summation: 0x2211, product: 0x220f, pi: 0x3c0,
  integral: 0x222b, Omega: 0x2126, radical: 0x221a, approxequal: 0x2248, Delta: 0x2206, lozenge: 0x25ca,
  apple: 0xf8ff, minus: 0x2212, nbspace: 0xa0, nonbreakingspace: 0xa0, sfthyphen: 0xad, softhyphen: 0xad,
  periodcentered: 0xb7, middot: 0xb7, mu: 0xb5, Gamma: 0x393, Theta: 0x398, Lambda: 0x39b, Xi: 0x39e, Sigma: 0x3a3,
  Phi: 0x3a6, Psi: 0x3a8, alpha: 0x3b1, beta: 0x3b2, gamma: 0x3b3, delta: 0x3b4, epsilon: 0x3b5, zeta: 0x3b6,
  eta: 0x3b7, theta: 0x3b8, iota: 0x3b9, kappa: 0x3ba, lambda: 0x3bb, nu: 0x3bd, xi: 0x3be, omicron: 0x3bf,
  rho: 0x3c1, sigma: 0x3c3, tau: 0x3c4, upsilon: 0x3c5, phi: 0x3c6, chi: 0x3c7, psi: 0x3c8, omega: 0x3c9,
  arrowright: 0x2192, arrowleft: 0x2190, arrowup: 0x2191, arrowdown: 0x2193, arrowboth: 0x2194,
  Abreve: 0x102, abreve: 0x103, Aogonek: 0x104, aogonek: 0x105, Cacute: 0x106, cacute: 0x107, Ccaron: 0x10c,
  ccaron: 0x10d, Dcaron: 0x10e, dcaron: 0x10f, Dcroat: 0x110, dcroat: 0x111, Eogonek: 0x118, eogonek: 0x119,
  Ecaron: 0x11a, ecaron: 0x11b, Gbreve: 0x11e, gbreve: 0x11f, Idotaccent: 0x130, Lacute: 0x139, lacute: 0x13a,
  Lcaron: 0x13d, lcaron: 0x13e, Nacute: 0x143, nacute: 0x144, Ncaron: 0x147, ncaron: 0x148, Ohungarumlaut: 0x150,
  ohungarumlaut: 0x151, Racute: 0x154, racute: 0x155, Rcaron: 0x158, rcaron: 0x159, Sacute: 0x15a, sacute: 0x15b,
  Scedilla: 0x15e, scedilla: 0x15f, Tcaron: 0x164, tcaron: 0x165, Uring: 0x16e, uring: 0x16f,
  Uhungarumlaut: 0x170, uhungarumlaut: 0x171, Zacute: 0x179, zacute: 0x17a, Zdotaccent: 0x17b, zdotaccent: 0x17c,
  Amacron: 0x100, amacron: 0x101, Emacron: 0x112, emacron: 0x113, Imacron: 0x12a, imacron: 0x12b,
  Omacron: 0x14c, omacron: 0x14d, Umacron: 0x16a, umacron: 0x16b, commaaccent: 0x326, dotlessj: 0x237,
  quotereversed: 0x201b, figuredash: 0x2012, minute: 0x2032, second: 0x2033, numero: 0x2116, estimated: 0x212e,
  checkmark: 0x2713, onethird: 0x2153, twothirds: 0x2154, oneeighth: 0x215b, threeeighths: 0x215c,
  fiveeighths: 0x215d, seveneighths: 0x215e, multiply: 0xd7, divide: 0xf7, degree: 0xb0, copyright: 0xa9,
  registered: 0xae, section: 0xa7, paragraph: 0xb6, space: 0x20, hyphen: 0x2d, uni00A0: 0xa0,
};

const NAME_TO_UNICODE = new Map<string, number>();
ASCII_NAMES.forEach((n, i) => NAME_TO_UNICODE.set(n, 32 + i));
LATIN1_NAMES.forEach((n, i) => NAME_TO_UNICODE.set(n, 161 + i));
for (const [k, v] of Object.entries(EXTRA)) NAME_TO_UNICODE.set(k, v);
NAME_TO_UNICODE.set('hyphen', 0x2d);

/** Maps a glyph name to Unicode text, following the Adobe Glyph List conventions. */
export function glyphNameToUnicode(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const direct = NAME_TO_UNICODE.get(name);
  if (direct !== undefined) return String.fromCodePoint(direct);
  // Strip suffixes like "a.sc" or "one.oldstyle".
  const dot = name.indexOf('.');
  if (dot > 0) return glyphNameToUnicode(name.slice(0, dot));
  // Ligature component names like "f_f_i".
  if (name.includes('_')) {
    const parts = name.split('_').map(glyphNameToUnicode);
    if (parts.every((p) => p !== undefined)) return parts.join('');
    return undefined;
  }
  let m = /^uni([0-9A-Fa-f]{4})+$/.exec(name);
  if (m) {
    let s = '';
    for (let i = 3; i < name.length; i += 4) s += String.fromCharCode(parseInt(name.slice(i, i + 4), 16));
    return s;
  }
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) return String.fromCodePoint(parseInt(m[1], 16));
  return undefined;
}

const UNICODE_TO_NAME = new Map<number, string>();
for (const [n, u] of NAME_TO_UNICODE) if (!UNICODE_TO_NAME.has(u)) UNICODE_TO_NAME.set(u, n);
UNICODE_TO_NAME.set(0x2d, 'hyphen');
UNICODE_TO_NAME.set(0x20, 'space');

/** Best glyph name for a Unicode character (used for Type1/CFF/Differences fonts). */
export function unicodeToGlyphNames(ch: string): string[] {
  const cp = ch.codePointAt(0) ?? 0;
  const names: string[] = [];
  const n = UNICODE_TO_NAME.get(cp);
  if (n) names.push(n);
  for (const [name, u] of NAME_TO_UNICODE) if (u === cp && name !== n) names.push(name);
  const hex = cp.toString(16).toUpperCase().padStart(4, '0');
  names.push(cp <= 0xffff ? `uni${hex}` : `u${hex}`);
  return names;
}
