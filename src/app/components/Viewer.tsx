import { AnimatePresence } from 'motion/react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MatchInfo } from '../../engine';
import { editor, type EditTarget, type OcrStatus, type PageMeta, type Strike } from '../editor';
import { useEditor } from '../hooks';
import type { PageViewport, RenderTask } from '../lib/pdfjs';
import { quadToPoints } from '../lib/pdfjs';
import { IconFit, IconMinus, IconPlus } from './Icons';
import { InlineEditor, type EditorBox } from './InlineEditor';

const MAX_CANVAS_PIXELS = 16_000_000;
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function Viewer() {
  const s = useEditor();
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [near, setNear] = useState<Set<number>>(() => new Set([0, 1, 2]));
  const [current, setCurrent] = useState(0);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const maxW = useMemo(() => Math.max(1, ...s.pages.map((p) => p.width)), [s.pages]);
  const fit = Math.min(Math.max(0.2, (width - (width < 600 ? 20 : 64)) / maxW), 1.4);
  const scale = zoom === 'fit' ? fit : zoom;

  // Virtualisation: pages near the viewport get canvases, the rest are sized placeholders.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        setNear((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const i = Number((e.target as HTMLElement).dataset.page);
            if (e.isIntersecting) next.add(i);
            else next.delete(i);
          }
          return next;
        });
      },
      { root, rootMargin: '120% 0px' },
    );
    const vis = new IntersectionObserver(
      (entries) => {
        let best: { i: number; r: number } | null = null;
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting && (!best || e.intersectionRatio > best.r)) best = { i, r: e.intersectionRatio };
          if (e.isIntersecting) void editor.pageVisible(i);
        }
        if (best) setCurrent(best.i);
      },
      { root, threshold: [0, 0.25, 0.5, 0.75] },
    );
    root.querySelectorAll<HTMLElement>('[data-page]').forEach((el) => {
      io.observe(el);
      vis.observe(el);
    });
    return () => {
      io.disconnect();
      vis.disconnect();
    };
  }, [s.pageCount]);

  // Scroll the active match into view.
  const active = s.find.matches[s.find.active];
  const focusTick = s.focusTick;
  useEffect(() => {
    if (!active || !scroller.current) return;
    const root = scroller.current;
    const el = root.querySelector<HTMLElement>(`[data-page="${active.page}"]`);
    if (!el) return;
    let cancelled = false;
    void editor.getPage(active.page).then((p) => {
      if (cancelled) return;
      const vp = p.getViewport({ scale });
      let y0 = Infinity, y1 = -Infinity, x0 = Infinity;
      for (const q of active.quads) for (const [x, y] of quadToPoints(vp, q)) {
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        x0 = Math.min(x0, x);
      }
      const top = el.offsetTop + (y0 + y1) / 2 - root.clientHeight * 0.4;
      const left = el.offsetLeft + x0 - root.clientWidth * 0.3;
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      root.scrollTo({ top, left: root.scrollWidth > root.clientWidth ? left : 0, behavior: reduce ? 'auto' : 'smooth' });
    });
    return () => {
      cancelled = true;
    };
    // focusTick drives re-scrolling to the same match.
  }, [active, focusTick, scale]);

  // Ctrl/Cmd + wheel and pinch-trackpad zoom.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => {
        const cur = z === 'fit' ? fit : z;
        return Math.min(4, Math.max(0.25, cur * Math.exp(-e.deltaY * 0.0025)));
      });
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [fit]);

  const step = (dir: 1 | -1) => {
    const cur = scale;
    const list = dir > 0 ? ZOOMS.filter((z) => z > cur + 0.01) : ZOOMS.filter((z) => z < cur - 0.01).reverse();
    if (list[0]) setZoom(list[0]);
  };

  // Highlights belong to the find bar: closing it clears the marks from the pages.
  const byPage = useMemo(() => {
    const m = new Map<number, MatchInfo[]>();
    if (!s.findOpen) return m;
    for (const x of s.find.matches) m.set(x.page, [...(m.get(x.page) ?? []), x]);
    return m;
  }, [s.find.matches, s.findOpen]);

  return (
    <div className="viewer" ref={scroller} onClick={() => s.editing && editor.cancelEdit()}>
      <div className="pages">
        {s.pages.map((meta, i) => (
          <PageView
            key={i}
            index={i}
            meta={meta}
            scale={scale}
            rev={s.revs[i] ?? 0}
            mounted={near.has(i)}
            matches={byPage.get(i)}
            active={s.findOpen && active && active.page === i ? active : undefined}
            focusTick={focusTick}
            editing={s.editing && s.editing.match.page === i ? s.editing : null}
            strikes={s.strikes}
            ocr={s.ocr[i]}
          />
        ))}
      </div>
      <div className="dock" onClick={(e) => e.stopPropagation()}>
        <span className="page-indicator mono" aria-live="polite">
          {current + 1} / {s.pageCount}
        </span>
        <button className="btn btn-quiet btn-icon btn-sm" onClick={() => step(-1)} aria-label="Zoom out">
          <IconMinus size={16} />
        </button>
        <span className="zoom-val mono">{Math.round(scale * 100)}%</span>
        <button className="btn btn-quiet btn-icon btn-sm" onClick={() => step(1)} aria-label="Zoom in">
          <IconPlus size={16} />
        </button>
        <button className="btn btn-quiet btn-icon btn-sm toggle" aria-pressed={zoom === 'fit'} onClick={() => setZoom('fit')} aria-label="Fit width">
          <IconFit size={16} />
        </button>
      </div>
    </div>
  );
}

interface PageProps {
  index: number;
  meta: PageMeta;
  scale: number;
  rev: number;
  mounted: boolean;
  matches?: MatchInfo[];
  active?: MatchInfo;
  focusTick: number;
  editing: EditTarget | null;
  strikes: Strike[];
  ocr?: OcrStatus;
}

const PageView = memo(function PageView({ index, meta, scale, rev, mounted, matches, active, focusTick, editing, strikes, ocr }: PageProps) {
  const host = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState<PageViewport | null>(null);
  const [ready, setReady] = useState(false);
  const w = Math.round(meta.width * scale);
  const h = Math.round(meta.height * scale);

  useEffect(() => {
    if (!mounted) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const page = await editor.getPage(index);
        if (cancelled) return;
        setVp(page.getViewport({ scale: 1 }));
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        let s = scale * dpr;
        const px = meta.width * meta.height * s * s;
        if (px > MAX_CANVAS_PIXELS) s *= Math.sqrt(MAX_CANVAS_PIXELS / px);
        const viewport = page.getViewport({ scale: s });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.setAttribute('aria-hidden', 'true');
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        task = page.render({ canvas, canvasContext: ctx, viewport, background: '#ffffff' });
        await task.promise;
        if (cancelled || !host.current) return;
        // Swap only once the new render is complete so edits never flash.
        host.current.querySelectorAll('canvas').forEach((c) => c.remove());
        host.current.prepend(canvas);
        setReady(true);
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) setReady(false);
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [mounted, index, rev, scale, meta.width, meta.height]);

  useEffect(() => {
    if (!mounted && host.current) {
      host.current.querySelectorAll('canvas').forEach((c) => c.remove());
      setReady(false);
    }
  }, [mounted]);

  const toPdf = useCallback(
    (e: React.MouseEvent) => {
      if (!vp || !host.current) return null;
      const r = host.current.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * vp.width;
      const y = ((e.clientY - r.top) / r.height) * vp.height;
      return vp.convertToPdfPoint(x, y) as [number, number];
    },
    [vp],
  );

  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.getSelection()?.toString()) return;
    const p = toPdf(e);
    if (p) void editor.beginEdit(index, p[0], p[1], e.detail >= 2 ? 'line' : 'word');
  };

  const poly = (q: number[]) => (vp ? quadToPoints(vp, q).map((p) => p.join(',')).join(' ') : '');
  const myStrikes = strikes.filter((s) => s.page === index);

  const editBox: EditorBox | null = useMemo(() => {
    if (!editing || !vp) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of editing.match.quads) for (const [x, y] of quadToPoints(vp, q)) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return { left: x0 * scale, top: y0 * scale, width: (x1 - x0) * scale, height: (y1 - y0) * scale };
  }, [editing, vp, scale]);

  return (
    <div
      className="page"
      data-page={index}
      ref={host}
      style={{ width: w, height: h, containIntrinsicSize: `${w}px ${h}px` }}
      onClick={onClick}
      role="group"
      aria-label={`Page ${index + 1}`}
    >
      {!ready && (
        <div className="page-placeholder">
          <span>{index + 1}</span>
        </div>
      )}
      {vp && mounted && (
        <svg className="overlay" viewBox={`0 0 ${vp.width} ${vp.height}`} preserveAspectRatio="none">
          {matches?.map((m) =>
            m.quads.map((q, k) => <polygon key={`${m.id}-${k}`} className={m === active ? 'hl hl-active' : 'hl'} points={poly(q)} />),
          )}
          {active &&
            active.quads.map((q, k) => <polygon key={`p-${focusTick}-${k}`} className="hl-pulse" points={poly(q)} />)}
          {editing && editing.match.quads.map((q, k) => <polygon key={`e-${k}`} className="hl-edit" points={poly(q)} />)}
          {myStrikes.map((s) =>
            s.quads.map((q, k) => {
              const pts = quadToPoints(vp, q);
              const midL = [(pts[0][0] + pts[3][0]) / 2, (pts[0][1] + pts[3][1]) / 2];
              const midR = [(pts[1][0] + pts[2][0]) / 2, (pts[1][1] + pts[2][1]) / 2];
              return <line key={`s-${s.id}-${k}`} className="strike-line" pathLength={1} x1={midL[0]} y1={midL[1]} x2={midR[0]} y2={midR[1]} />;
            }),
          )}
        </svg>
      )}
      {(ocr === 'running' || ocr === 'queued') && (
        <div className="page-ocr">
          <span className="dot" />
          {ocr === 'running' ? 'Reading scanned text…' : 'Waiting to read'}
        </div>
      )}
      <AnimatePresence>
        {editing && editBox && (
          <InlineEditor
            key={editing.match.id + editing.match.start}
            target={editing}
            box={editBox}
            scale={scale}
            onCommit={(t) => void editor.commitEdit(t)}
            onCancel={() => editor.cancelEdit()}
          />
        )}
      </AnimatePresence>
      <span className="page-label">{String(index + 1).padStart(2, '0')}</span>
    </div>
  );
});
