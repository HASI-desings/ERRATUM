/**
 * Erratum engine — public API. No React, no DOM dependencies beyond
 * standard web APIs (fetch, DecompressionStream).
 */
export { EditorSession, PasswordError, decryptIfNeeded, rangeQuads } from './session';
export type { MatchInfo, PageTextInfo, AtomicEdit } from './session';
export type { ReplaceRequest, ReplaceResult, RunStyle, FitKind, OcrWord } from './edit/document';
export type { FindOptions, TextRange } from './find';
export { findInText, foldText } from './find';
export { setFontLoader } from './fonts/fallback';
export { analyzeInk, sampleBackground } from './raster';
export type { InkAnalysis, PixelBox } from './raster';
export type { RGB } from './model/types';
