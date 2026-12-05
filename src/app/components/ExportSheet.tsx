import { motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { editor } from '../editor';
import { useEditor } from '../hooks';
import { IconClose, IconDownload, IconInfo, IconShare } from './Icons';

function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function ExportSheet({ onClose }: { onClose: () => void }) {
  const s = useEditor();
  const [keep, setKeep] = useState(true);
  const [last, setLast] = useState<{ size: number } | null>(null);
  const locked = s.encrypted && editor.hasPassword();
  const canShare = useMemo(() => {
    try {
      const probe = new File([new Uint8Array(1)], 'x.pdf', { type: 'application/pdf' });
      return typeof navigator.canShare === 'function' && navigator.canShare({ files: [probe] });
    } catch {
      return false;
    }
  }, []);
  const fallback = s.history.fallbackPages;

  const run = async (how: 'download' | 'share') => {
    const out = await editor.exportFile(locked && keep);
    if (!out) return;
    setLast({ size: out.file.size });
    if (how === 'share') {
      try {
        await navigator.share({ files: [out.file], title: out.file.name });
        editor.toast('done', 'Shared');
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        download(out.file);
      }
    } else {
      download(out.file);
      editor.toast('done', `Saved ${out.file.name}`);
    }
  };

  return (
    <>
      <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.section
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ex-title"
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 30 }}
        transition={{ type: 'spring', stiffness: 380, damping: 36 }}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        style={{ height: 'auto', bottom: 'auto' }}
      >
        <header className="sheet-head">
          <div className="eyebrow">Export</div>
          <h2 id="ex-title">Take it with you</h2>
          <p>
            {s.history.editCount
              ? `${s.history.editCount} ${s.history.editCount === 1 ? 'correction' : 'corrections'} on ${s.history.editedPages.length} ${s.history.editedPages.length === 1 ? 'page' : 'pages'}, written into the PDF itself.`
              : 'No corrections yet. The export will match the original.'}
          </p>
          <button className="btn btn-quiet btn-icon btn-sm close-x" onClick={onClose} aria-label="Close">
            <IconClose size={17} />
          </button>
        </header>
        <div className="export-body">
          <div className="file-card">
            <span className="ic" />
            <div style={{ minWidth: 0 }}>
              <div className="name" data-testid="export-name">{editor.exportName}</div>
              <div className="sub">Vector pages · searchable text{last ? ` · ${kb(last.size)}` : ''}</div>
            </div>
          </div>
          {locked && (
            <div className="switch-row" role="switch" aria-checked={keep} tabIndex={0} onClick={() => setKeep(!keep)} onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), setKeep(!keep))}>
              <span className="switch" aria-checked={keep} />
              <span>
                Keep the password
                <br />
                <span style={{ color: 'var(--graphite)', fontSize: 13 }}>{keep ? 'The copy opens with the same password.' : 'The copy opens without a password.'}</span>
              </span>
            </div>
          )}
          {fallback.length > 0 && (
            <div className="note" data-testid="fallback-note">
              <IconInfo size={17} />
              <div>
                <b>
                  {fallback.length === 1 ? `Page ${fallback[0].page + 1} was` : `${fallback.length} pages were`} corrected by covering and redrawing.
                </b>{' '}
                They look the same and the new text is searchable, but the old words may still be found by tools that read hidden layers.
                <ul>
                  {fallback.slice(0, 6).map((f) => (
                    <li key={f.page}>
                      p. {f.page + 1}: {f.reason}
                    </li>
                  ))}
                  {fallback.length > 6 && <li>and {fallback.length - 6} more</li>}
                </ul>
              </div>
            </div>
          )}
        </div>
        <footer className="sheet-foot">
          {canShare && (
            <button className="btn btn-line" disabled={!!s.busy} onClick={() => void run('share')}>
              <IconShare size={17} /> Share
            </button>
          )}
          <span className="grow" />
          <button className="btn btn-primary" disabled={!!s.busy} onClick={() => void run('download')} data-testid="download">
            <IconDownload size={17} /> {s.busy === 'Preparing PDF' ? 'Preparing…' : 'Download PDF'}
          </button>
        </footer>
      </motion.section>
    </>
  );
}
