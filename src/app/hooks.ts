import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { editor, type Snapshot } from './editor';

export function useEditor(): Snapshot {
  return useSyncExternalStore(editor.subscribe, editor.getSnapshot, editor.getSnapshot);
}

export type ThemePref = 'light' | 'dark' | 'system';
const KEY = 'erratum.theme';

function systemDark(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches;
}

export function useTheme(): { pref: ThemePref; resolved: 'light' | 'dark'; toggle: () => void } {
  const [pref, setPref] = useState<ThemePref>(() => {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    return v === 'light' || v === 'dark' ? v : 'system';
  });
  const [sys, setSys] = useState(systemDark);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => setSys(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const resolved = pref === 'system' ? (sys ? 'dark' : 'light') : pref;
  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#161513' : '#F4F0E8');
  }, [resolved]);
  const toggle = useCallback(() => {
    const next = resolved === 'dark' ? 'light' : 'dark';
    setPref(next);
    localStorage.setItem(KEY, next);
  }, [resolved]);
  return { pref, resolved, toggle };
}

export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    on();
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? '⌘' : 'Ctrl';
