import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { editor } from '../editor';
import { modKey, useEditor } from '../hooks';
import { IconClose, IconDown, IconReplace, IconSearch, IconUp } from './Icons';

export function FindBar({ onReplaceAll, focusSignal }: { onReplaceAll: (replacement: string) => void; focusSignal: number }) {
  const s = useEditor();
  const f = s.find;
  const [query, setQuery] = useState(f.query);
  const [replacement, setReplacement] = useState('');
  const findInput = useRef<HTMLInputElement>(null);
  const debounce = useRef<number>(0);

  useEffect(() => {
    findInput.current?.focus();
    findInput.current?.select();
  }, [focusSignal]);

  const run = (q: string, opts = f.opts) => {
    window.clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => editor.search(q, opts), q.length <= 2 ? 220 : 120);
  };

  useEffect(() => () => window.clearTimeout(debounce.current), []);

  const n = f.matches.length;
  const hasQuery = query.length > 0;
  const pct = s.pageCount ? Math.round((f.scanned / s.pageCount) * 100) : 0;
  const busy = !!s.busy;

  return (
    <motion.div
      className="findbar"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 38 }}
      style={{ overflow: 'hidden' }}
      role="search"
    >
      <div className="findbar-inner">
        <div className="field">
          <IconSearch size={17} />
          <input
            ref={findInput}
            value={query}
            placeholder="Find in document"
            aria-label="Find"
            spellCheck={false}
            autoComplete="off"
            enterKeyHint="search"
            onChange={(e) => {
              setQuery(e.target.value);
              run(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (f.query !== query) editor.search(query);
                else if (e.shiftKey) editor.prev();
                else editor.next();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                editor.setFindOpen(false);
              }
            }}
          />
          <div className="tail">
            {hasQuery && (
              <span className={`count mono ${n ? 'hit' : ''}`} aria-live="polite" data-testid="match-count" data-query={f.query} data-running={String(f.running)}>
                {n ? `${f.active + 1} / ${n}` : f.running ? '…' : 'none'}
                {f.running && <span className="scan" style={{ ['--p' as string]: `${pct}%` }} aria-label={`Searched ${pct}%`} />}
              </span>
            )}
            <div className="find-opts">
              <button
                className="opt"
                aria-pressed={f.opts.caseSensitive}
                title="Match case"
                aria-label="Match case"
                onClick={() => editor.search(query, { ...f.opts, caseSensitive: !f.opts.caseSensitive })}
              >
                Aa
              </button>
              <button
                className="opt"
                aria-pressed={f.opts.wholeWord}
                title="Whole words only"
                aria-label="Whole words only"
                onClick={() => editor.search(query, { ...f.opts, wholeWord: !f.opts.wholeWord })}
                style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}
              >
                ab
              </button>
            </div>
            <button className="btn btn-quiet btn-icon btn-sm" disabled={!n} onClick={() => editor.prev()} aria-label="Previous match" title="Previous (Shift+Enter)">
              <IconUp size={17} />
            </button>
            <button className="btn btn-quiet btn-icon btn-sm" disabled={!n} onClick={() => editor.next()} aria-label="Next match" title="Next (Enter)">
              <IconDown size={17} />
            </button>
          </div>
        </div>
        <div className="field field-replace">
          <IconReplace size={17} />
          <input
            value={replacement}
            placeholder="Replace with"
            aria-label="Replace with"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && n && !busy) {
                e.preventDefault();
                if (e.metaKey || e.ctrlKey) onReplaceAll(replacement);
                else void editor.replaceActive(replacement);
              } else if (e.key === 'Escape') editor.setFindOpen(false);
            }}
          />
        </div>
        <div className="find-actions">
          <button className="btn btn-line btn-sm" disabled={!n || busy} onClick={() => void editor.replaceActive(replacement)} title="Replace this match (Enter)">
            Replace
          </button>
          <button className="btn btn-line btn-sm" disabled={n < 2 || busy} onClick={() => void editor.replaceActive(replacement, 'next')} title="Skip to the next match and replace it">
            <span className="label-long">Replace </span>next
          </button>
          <button className="btn btn-primary btn-sm" disabled={!n || busy || f.running} onClick={() => onReplaceAll(replacement)} title={`Review and replace all (${modKey}+Enter)`}>
            All{n ? <span className="mono" style={{ opacity: 0.8 }}>&nbsp;{n}</span> : null}…
          </button>
          <button className="btn btn-quiet btn-icon btn-sm" onClick={() => editor.setFindOpen(false)} aria-label="Close find">
            <IconClose size={17} />
          </button>
        </div>
      </div>
    </motion.div>
  );
}
