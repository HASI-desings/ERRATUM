import { AnimatePresence, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { editor } from './app/editor';
import { useEditor, useTheme } from './app/hooks';
import { takeSharedFiles } from './app/lib/idb';
import { EmptyState } from './app/components/EmptyState';
import { ExportSheet } from './app/components/ExportSheet';
import { FindBar } from './app/components/FindBar';
import { ReplaceAllSheet } from './app/components/ReplaceAllSheet';
import { ErrorStage, LoadingStage, PasswordStage } from './app/components/Stages';
import { Toasts } from './app/components/Toasts';
import { TopBar } from './app/components/TopBar';
import { Viewer } from './app/components/Viewer';

export function App() {
  const s = useEditor();
  const theme = useTheme();
  const fileInput = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<{ kind: 'replaceAll'; replacement: string } | { kind: 'export' } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [findFocus, setFindFocus] = useState(0);
  const ready = s.phase.kind === 'ready';

  const pick = useCallback(() => fileInput.current?.click(), []);
  const openFind = useCallback(() => {
    editor.setFindOpen(true);
    setFindFocus((n) => n + 1);
  }, []);

  // Files shared to the installed app (Android share target) or opened via file handlers.
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.has('shared')) {
      history.replaceState(null, '', url.pathname);
      void takeSharedFiles().then((files) => {
        const f = files[0];
        if (f) void editor.openFile(f.blob, f.name);
        else editor.toast('warn', 'The shared file did not arrive', 'Try sharing it again, or open it from here.');
      });
    }
    const lq = (window as Window & { launchQueue?: { setConsumer: (fn: (p: { files: FileSystemFileHandle[] }) => void) => void } }).launchQueue;
    lq?.setConsumer(async (params) => {
      const h = params.files[0];
      if (h) {
        const file = await h.getFile();
        void editor.openFile(file, file.name);
      }
    });
  }, []);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const k = e.key.toLowerCase();
      if (mod && k === 'o') {
        e.preventDefault();
        pick();
        return;
      }
      if (!ready) return;
      if (mod && k === 'f') {
        e.preventDefault();
        openFind();
      } else if (mod && k === 's') {
        e.preventDefault();
        setSheet({ kind: 'export' });
      } else if (mod && ((k === 'z' && e.shiftKey) || k === 'y')) {
        if (typing) return;
        e.preventDefault();
        void editor.redo();
      } else if (mod && k === 'z') {
        if (typing) return;
        e.preventDefault();
        void editor.undo();
      } else if (k === 'escape' && !typing) {
        if (editor.getSnapshot().editing) editor.cancelEdit();
        else if (editor.getSnapshot().findOpen) editor.setFindOpen(false);
      } else if (k === 'f3' || (mod && k === 'g')) {
        e.preventDefault();
        if (e.shiftKey) editor.prev();
        else editor.next();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ready, pick, openFind]);

  // Drag and drop anywhere.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const f = files.find((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name)) ?? files[0];
      if (f) void editor.openFile(f, f.name);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="shell">
        <TopBar theme={theme.resolved} onTheme={theme.toggle} onOpen={pick} onFind={() => (s.findOpen ? editor.setFindOpen(false) : openFind())} onExport={() => setSheet({ kind: 'export' })} />
        <main className="workspace" style={ready ? undefined : { display: 'grid', gridTemplateRows: '1fr' }}>
          {s.phase.kind === 'empty' && <EmptyState onPick={pick} dragging={dragging} />}
          {s.phase.kind === 'loading' && <LoadingStage name={s.phase.name} step={s.phase.step} />}
          {s.phase.kind === 'password' && <PasswordStage name={s.phase.name} incorrect={s.phase.incorrect} onCancel={() => editor.close()} />}
          {s.phase.kind === 'error' && <ErrorStage title={s.phase.title} detail={s.phase.detail} onRetry={pick} />}
          {ready && (
            <>
              <AnimatePresence initial={false}>
                {s.findOpen ? (
                  <FindBar key="find" focusSignal={findFocus} onReplaceAll={(replacement) => setSheet({ kind: 'replaceAll', replacement })} />
                ) : (
                  <div key="nofind" />
                )}
              </AnimatePresence>
              <Viewer />
            </>
          )}
        </main>
      </div>
      <AnimatePresence>
        {ready && sheet?.kind === 'replaceAll' && <ReplaceAllSheet key="ra" replacement={sheet.replacement} onClose={() => setSheet(null)} />}
        {ready && sheet?.kind === 'export' && <ExportSheet key="ex" onClose={() => setSheet(null)} />}
      </AnimatePresence>
      <Toasts />
      {dragging && ready && (
        <div className="drag-veil">
          <div className="inner">Drop to open</div>
        </div>
      )}
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        data-testid="file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void editor.openFile(f, f.name);
        }}
      />
    </MotionConfig>
  );
}
