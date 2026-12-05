import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { editor } from '../editor';
import { listRecents, removeRecent, type RecentFile } from '../lib/idb';
import { IconClose, IconDevice, IconOpen, IconSearch, IconType } from './Icons';

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
};

function DropArt() {
  return (
    <svg className="drop-art" viewBox="0 0 120 92" aria-hidden>
      <rect x="30" y="4" width="62" height="80" rx="3" fill="var(--paper-2)" transform="rotate(-6 60 44)" />
      <rect x="28" y="6" width="62" height="80" rx="3" fill="#fff" stroke="var(--rule-strong)" />
      <path d="M38 22h40M38 32h34M38 42h42M38 52h26M38 62h36" stroke="#cfc9be" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M35 43.5 83 40" stroke="var(--red)" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M86 34l4-7 4 7" stroke="var(--red)" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <text x="95" y="26" fontFamily="Newsreader, serif" fontStyle="italic" fontSize="12" fill="var(--red)">
        sp.
      </text>
    </svg>
  );
}

export function EmptyState({ onPick, dragging }: { onPick: () => void; dragging: boolean }) {
  const [recents, setRecents] = useState<RecentFile[]>([]);
  const reduce = useReducedMotion();
  useEffect(() => {
    listRecents()
      .then(setRecents)
      .catch(() => setRecents([]));
  }, []);

  const rise = (d: number) => ({
    initial: { opacity: 0, y: reduce ? 0 : 18 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.6, delay: reduce ? 0 : d, ease: [0.2, 0.8, 0.2, 1] as const },
  });

  return (
    <div className="desk">
      <div className="desk-inner">
        <div className="hero">
          <motion.div className="eyebrow" {...rise(0)}>
            A PDF text editor that leaves no trace
          </motion.div>
          <motion.h1 {...rise(0.06)}>
            Correct any{' '}
            <span className="struck">
              misteak
              <svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden>
                <motion.path
                  d="M2 12 C 30 6, 70 14, 98 7"
                  stroke="var(--red)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                  initial={{ pathLength: reduce ? 1 : 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.55, delay: reduce ? 0 : 0.7, ease: [0.6, 0, 0.2, 1] }}
                />
              </svg>
            </span>
            <br />
            <motion.span
              className="caret-word"
              initial={{ opacity: 0, y: reduce ? 0 : -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: reduce ? 0 : 1.15, type: 'spring', stiffness: 300, damping: 18 }}
            >
              mistake
            </motion.span>{' '}
            in a PDF.
          </motion.h1>
          <motion.p className="lede" {...rise(0.14)}>
            Click a word and type. Find and replace across hundreds of pages. Your edits take the original font, size and colour, so no one can tell.
          </motion.p>
          <motion.ul className="promises" {...rise(0.22)}>
            <li>
              <IconDevice size={18} /> Your file never leaves this device. No uploads, no account.
            </li>
            <li>
              <IconType size={18} /> Reuses the document’s own fonts, and fills in any missing letters.
            </li>
            <li>
              <IconSearch size={18} /> Scanned pages are read on your device so they can be searched too.
            </li>
          </motion.ul>
        </div>

        <motion.div
          className={`drop ${dragging ? 'over' : ''}`}
          initial={{ opacity: 0, y: reduce ? 0 : 30, rotate: reduce ? 0.6 : 3 }}
          animate={{ opacity: 1, y: 0, rotate: 0.6 }}
          transition={{ type: 'spring', stiffness: 120, damping: 18, delay: reduce ? 0 : 0.18 }}
        >
          <span className="margin-note">proof № 1</span>
          <DropArt />
          <h2>Drop a PDF here</h2>
          <p>or choose one from your device</p>
          <button className="btn btn-primary" onClick={onPick} data-testid="open-file">
            <IconOpen size={18} /> Open PDF
          </button>
          <p style={{ fontSize: 12.5 }}>Works offline once loaded · locked files welcome</p>
        </motion.div>

        {recents.length > 0 && (
          <motion.section className="recents" {...rise(0.3)} aria-label="Recent files">
            <div className="recents-head">
              <h3>On your desk</h3>
              <span>Kept in this browser only</span>
            </div>
            <div className="recent-grid">
              {recents.map((r) => (
                <div key={r.id} className="recent">
                  <button
                    className="recent-open"
                    style={{ display: 'grid', gap: 8, textAlign: 'left' }}
                    onClick={() => void editor.openFile(r.blob, r.name)}
                    aria-label={`Open ${r.name}`}
                  >
                    <span className="thumb" style={{ backgroundImage: `url(${r.thumb})` }} />
                    <span className="r-name">{r.name}</span>
                    <span className="r-meta mono">
                      {r.pages} pp · {ago(r.openedAt)}
                    </span>
                  </button>
                  <button
                    className="btn btn-quiet btn-icon btn-sm forget"
                    aria-label={`Remove ${r.name} from recents`}
                    onClick={() => {
                      void removeRecent(r.id).then(() => setRecents((list) => list.filter((x) => x.id !== r.id)));
                    }}
                  >
                    <IconClose size={14} />
                  </button>
                </div>
              ))}
            </div>
          </motion.section>
        )}
      </div>
    </div>
  );
}
