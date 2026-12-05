import { editor } from '../editor';
import { modKey, useEditor } from '../hooks';
import { LogoMark } from './Logo';
import { IconExport, IconMoon, IconOpen, IconRedo, IconSearch, IconSun, IconUndo } from './Icons';

export function TopBar({ theme, onTheme, onOpen, onFind, onExport }: { theme: 'light' | 'dark'; onTheme: () => void; onOpen: () => void; onFind: () => void; onExport: () => void }) {
  const s = useEditor();
  const ready = s.phase.kind === 'ready';
  return (
    <header className="topbar">
      <button className="brand" onClick={() => ready && editor.close()} aria-label="Erratum home" title="Close document">
        <LogoMark size={30} />
        <span className="brand-word">Erratum</span>
      </button>
      {ready && (
        <div className="doc">
          <span className="doc-name" title={s.fileName}>
            {s.fileName}
          </span>
          <span className="doc-meta mono">
            {s.pageCount} {s.pageCount === 1 ? 'page' : 'pages'}
            {s.busy ? ` · ${s.busy}…` : s.history.editCount ? ` · ${s.history.editCount} ${s.history.editCount === 1 ? 'edit' : 'edits'}` : ''}
          </span>
        </div>
      )}
      <span className="spacer" />
      {ready && (
        <>
          <div className="group">
            <button className="btn btn-quiet btn-icon" onClick={() => void editor.undo()} disabled={!s.history.canUndo || !!s.busy} aria-label="Undo" title={`Undo (${modKey}+Z)`}>
              <IconUndo />
            </button>
            <button className="btn btn-quiet btn-icon" onClick={() => void editor.redo()} disabled={!s.history.canRedo || !!s.busy} aria-label="Redo" title={`Redo (Shift+${modKey}+Z)`}>
              <IconRedo />
            </button>
          </div>
          <span className="sep" />
          <button className="btn btn-quiet btn-icon toggle" aria-pressed={s.findOpen} onClick={onFind} aria-label="Find and replace" title={`Find (${modKey}+F)`}>
            <IconSearch />
          </button>
          <button className="btn btn-quiet btn-icon hide-sm" onClick={onOpen} aria-label="Open another PDF" title={`Open (${modKey}+O)`}>
            <IconOpen />
          </button>
        </>
      )}
      <button className="btn btn-quiet btn-icon" onClick={onTheme} aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'} title="Theme">
        {theme === 'dark' ? <IconSun /> : <IconMoon />}
      </button>
      {ready && (
        <button className="btn btn-primary" onClick={onExport} style={{ marginLeft: 4 }} data-testid="export" title={`Export (${modKey}+S)`}>
          <IconExport size={17} />
          <span className="hide-sm">Export</span>
          {s.history.editCount > 0 && <span className="edits-badge">{s.history.editCount}</span>}
        </button>
      )}
    </header>
  );
}
