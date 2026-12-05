import { motion, useReducedMotion } from 'motion/react';
import { useMemo, useState } from 'react';
import { editor } from '../editor';
import { useEditor } from '../hooks';
import { IconCheck, IconClose } from './Icons';

/** Preview of every match with its context; each can be switched off before replacing. */
export function ReplaceAllSheet({ replacement, onClose }: { replacement: string; onClose: () => void }) {
  const s = useEditor();
  const matches = s.find.matches;
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const [striking, setStriking] = useState(false);
  const reduce = useReducedMotion();
  const chosen = matches.length - off.size;
  const pages = useMemo(() => new Set(matches.filter((m) => !off.has(m.id)).map((m) => m.page)).size, [matches, off]);
  const shown = matches.slice(0, 400);

  const toggle = (id: string) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const confirm = async () => {
    const ids = new Set(matches.filter((m) => !off.has(m.id)).map((m) => m.id));
    setStriking(true);
    // Let the pen-strike sweep play while the engine works.
    const wait = new Promise((r) => setTimeout(r, reduce ? 0 : Math.min(900, 380 + Math.min(shown.length, 12) * 45)));
    const ok = await editor.replaceMany(ids, replacement);
    await wait;
    if (ok) onClose();
    else setStriking(false);
  };

  return (
    <>
      <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => !striking && onClose()} />
      <motion.section
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ra-title"
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 30 }}
        transition={{ type: 'spring', stiffness: 380, damping: 36 }}
        onKeyDown={(e) => e.key === 'Escape' && !striking && onClose()}
      >
        <header className="sheet-head">
          <div className="eyebrow">Replace all</div>
          <h2 id="ra-title">
            {chosen} of {matches.length} {matches.length === 1 ? 'match' : 'matches'}
          </h2>
          <p>
            “{s.find.query}” → <em style={{ color: 'var(--red-ink)', fontFamily: 'var(--serif)' }}>{replacement === '' ? '(delete)' : `“${replacement}”`}</em> across {pages}{' '}
            {pages === 1 ? 'page' : 'pages'}. Untick any you want to keep.
          </p>
          <button className="btn btn-quiet btn-icon btn-sm close-x" onClick={onClose} aria-label="Close" disabled={striking}>
            <IconClose size={17} />
          </button>
        </header>
        <div className="sheet-tools">
          <button className="link" onClick={() => setOff(new Set())} disabled={striking}>
            Select all
          </button>
          <span>·</span>
          <button className="link" onClick={() => setOff(new Set(matches.map((m) => m.id)))} disabled={striking}>
            None
          </button>
        </div>
        <div className="sheet-body" data-testid="replace-list">
          {shown.map((m, i) => {
            const on = !off.has(m.id);
            return (
              <div
                key={m.id + m.page}
                className={`match-row ${on ? '' : 'off'}`}
                role="checkbox"
                aria-checked={on}
                tabIndex={0}
                onClick={() => !striking && toggle(m.id)}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    if (!striking) toggle(m.id);
                  }
                }}
              >
                <span className={`check ${on ? 'on' : ''}`}>
                  <IconCheck size={13} />
                </span>
                <div>
                  <div className="where mono">p. {m.page + 1}</div>
                  <div className="ctx">
                    {m.before && <span>…{m.before}</span>}
                    <span className="old">
                      {m.text}
                      {striking && on && (
                        <motion.span
                          className="pen"
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: 1 }}
                          transition={{ duration: reduce ? 0 : 0.32, delay: reduce ? 0 : Math.min(i, 12) * 0.045, ease: [0.2, 0.8, 0.2, 1] }}
                        />
                      )}
                    </span>
                    {on && replacement !== '' && <span className="new">{replacement}</span>}
                    {m.after && <span>{m.after}…</span>}
                  </div>
                </div>
              </div>
            );
          })}
          {matches.length > shown.length && (
            <p style={{ padding: '14px 22px', color: 'var(--graphite)', fontSize: 13 }}>
              and {matches.length - shown.length} more, also included.
            </p>
          )}
        </div>
        <footer className="sheet-foot">
          <button className="btn btn-quiet" onClick={onClose} disabled={striking}>
            Cancel
          </button>
          <span className="grow" />
          <button className="btn btn-primary" onClick={() => void confirm()} disabled={!chosen || striking} data-testid="confirm-replace-all">
            {striking ? 'Correcting…' : `Replace ${chosen}`}
          </button>
        </footer>
      </motion.section>
    </>
  );
}
