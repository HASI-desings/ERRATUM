import { motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RunStyle } from '../../engine';
import type { EditTarget } from '../editor';
import { IconCheck } from './Icons';

const loaded = new Map<string, Promise<string | null>>();

/** Loads the bundled face closest to the run's font so the editor types in (nearly) the same letters. */
function loadPreviewFace(file: string, weight: number, italic: boolean): Promise<string | null> {
  let p = loaded.get(file);
  if (!p) {
    const family = `erratum-${file.replace(/\W/g, '-')}`;
    const face = new FontFace(family, `url(${import.meta.env.BASE_URL}vendor/fonts/${file})`, { weight: String(weight), style: italic ? 'italic' : 'normal' });
    p = face
      .load()
      .then((f) => {
        document.fonts.add(f);
        return family;
      })
      .catch(() => null);
    loaded.set(file, p);
  }
  return p;
}

function cssFamily(style: RunStyle | null): string {
  const f = `${style?.family ?? ''} ${style?.fontName ?? ''}`.toLowerCase();
  if (/courier|mono|consol|cousine/.test(f)) return 'var(--mono)';
  if (/times|serif|roman|georgia|garamond|minion|cambria|book|palatino|tinos|caslon|baskerville|merriweather/.test(f) && !/sans/.test(f)) return "'Tinos', 'Times New Roman', var(--serif)";
  return "'Arimo', Arial, Helvetica, var(--sans)";
}

function weightOf(style: RunStyle | null): number {
  if (style?.weight) return style.weight;
  const f = `${style?.family ?? ''} ${style?.fontName ?? ''}`.toLowerCase();
  if (/black|heavy/.test(f)) return 800;
  if (/bold|semibold|demi/.test(f)) return 700;
  if (/medium/.test(f)) return 500;
  return 400;
}

const hex = (c: number) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, '0');

export interface EditorBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function InlineEditor({
  target,
  box,
  scale,
  onCommit,
  onCancel,
}: {
  target: EditTarget;
  box: EditorBox;
  scale: number;
  onCommit: (text: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(target.match.text);
  const input = useRef<HTMLInputElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [w, setW] = useState(box.width);
  const style = target.style;
  const fontPx = Math.max(11, (style?.fontSize ?? target.match.fontSize) * scale);
  const [face, setFace] = useState<string | null>(null);
  useEffect(() => {
    if (!style?.previewFace) return;
    let live = true;
    void loadPreviewFace(style.previewFace, style.weight, style.italic).then((f) => live && setFace(f));
    return () => {
      live = false;
    };
  }, [style]);
  const family = face ? `'${face}', ${cssFamily(style)}` : cssFamily(style);
  const color = style ? `#${hex(style.color[0])}${hex(style.color[1])}${hex(style.color[2])}` : '#141414';
  const italic = style ? style.italic || /italic|oblique/i.test(style.fontName) : false;

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, []);

  useLayoutEffect(() => {
    if (measure.current) setW(Math.max(box.width, measure.current.offsetWidth + 14));
  }, [value, box.width, face]);

  const done = () => onCommit(value);
  const h = Math.max(box.height, fontPx * 1.35);

  return (
    <motion.div
      className="inline-editor"
      style={{ left: box.left - 4, top: box.top + box.height / 2 - h / 2 }}
      initial={{ opacity: 0, y: 10, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.97, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 30, mass: 0.7 }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="box" style={{ height: h }}>
        <input
          ref={input}
          value={value}
          aria-label={`Replace “${target.match.text}”`}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          enterKeyHint="done"
          style={{ width: w, fontSize: fontPx, fontFamily: family, fontWeight: weightOf(style), fontStyle: italic ? 'italic' : 'normal', color }}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              done();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onCancel();
            }
            e.stopPropagation();
          }}
          onBlur={(e) => {
            if (!e.currentTarget.parentElement?.parentElement?.contains(e.relatedTarget as Node | null)) onCancel();
          }}
        />
        <button className="go" type="button" aria-label="Apply edit" onMouseDown={(e) => e.preventDefault()} onClick={done}>
          <IconCheck size={16} />
        </button>
      </div>
      <span
        ref={measure}
        aria-hidden
        style={{ position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', fontSize: fontPx, fontFamily: family, fontWeight: weightOf(style), fontStyle: italic ? 'italic' : 'normal' }}
      >
        {value || ' '}
      </span>
      <div className="meta">
        <span className="sw" style={{ background: color }} />
        <span>{style ? `${style.family || style.fontName} · ${round(style.fontSize)} pt` : 'Recognised text'}</span>
        <kbd>Esc</kbd>
        <span className="mark">stet</span>
        <kbd>↵</kbd>
        <span className="mark">correct</span>
      </div>
    </motion.div>
  );
}

const round = (n: number) => (Math.round(n * 10) / 10).toString();
