import { AnimatePresence, motion } from 'motion/react';
import { editor } from '../editor';
import { useEditor } from '../hooks';
import { IconCheck, IconClose, IconInfo, IconWarn } from './Icons';

export function Toasts() {
  const { toasts } = useEditor();
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            className={`toast ${t.tone}`}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97, transition: { duration: 0.15 } }}
            transition={{ type: 'spring', stiffness: 500, damping: 34 }}
          >
            <span className="t-ic">{t.tone === 'done' ? <IconCheck size={16} /> : t.tone === 'info' ? <IconInfo size={16} /> : <IconWarn size={16} />}</span>
            <div>
              <div>{t.text}</div>
              {t.detail && <div className="t-detail">{t.detail}</div>}
            </div>
            <button className="btn btn-icon btn-sm" style={{ color: 'inherit', opacity: 0.6, ['--h' as string]: '22px', width: 22 }} onClick={() => editor.dismissToast(t.id)} aria-label="Dismiss">
              <IconClose size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
