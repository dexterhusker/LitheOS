import { useEffect, useState } from 'react';
import type { Topic } from '../ipc';

/** The live value of a topic from system/ (fallback until the first value arrives). */
export function useTopic<T>(topic: Topic<T> | undefined, fallback: T): T {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => topic?.subscribe(setValue), [topic]);
  return value;
}

/** Runs `cb` each time this surface is shown (popups, launcher, menu, dialog). */
export function useOnShown(cb: () => void): void {
  useEffect(() => window.lithe?.shell.onShown(cb), [cb]);
}

/** Closes this surface when Esc is pressed. */
export function useEscapeToClose(onEscape?: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (onEscape) onEscape();
      else window.lithe?.shell.close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onEscape]);
}

/** Current time, updated at the start of each minute. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, 60_000 - (Date.now() % 60_000) + 50);
    };
    schedule();
    // After sleep/resume the timer is late: catch up when the window becomes visible.
    const onVisible = () => setNow(new Date());
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return now;
}
