import { useCallback, useEffect, useRef } from 'react';

export interface PauseableTimerHandle {
  startedAtRef: React.RefObject<number>;
  pausedAtRef: React.RefObject<number | null>;
  resetTimer: () => void;
  readElapsedMs: () => number;
}

/**
 * High-precision stopwatch ref that automatically pauses whenever the browser tab
 * is hidden or the window loses focus (e.g. phone call / Cmd+Tab), preventing
 * distractions from corrupting reaction-time measurements.
 */
export function usePauseableTimer(active: boolean): PauseableTimerHandle {
  const startedAtRef = useRef<number>(performance.now());
  const pausedAtRef = useRef<number | null>(null);

  const resetTimer = useCallback(() => {
    const now = performance.now();
    startedAtRef.current = now;
    const isHidden =
      (typeof document !== 'undefined' && document.visibilityState === 'hidden') ||
      (typeof document !== 'undefined' && typeof document.hasFocus === 'function' && !document.hasFocus());
    pausedAtRef.current = isHidden ? now : null;
  }, []);

  const readElapsedMs = useCallback((): number => {
    const end = pausedAtRef.current ?? performance.now();
    return Math.max(50, Math.round(end - startedAtRef.current));
  }, []);

  useEffect(() => {
    if (!active) {
      pausedAtRef.current = null;
      return;
    }

    const pause = () => {
      if (pausedAtRef.current === null) {
        pausedAtRef.current = performance.now();
      }
    };

    const resume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (pausedAtRef.current !== null) {
        const pausedDuration = Math.max(0, performance.now() - pausedAtRef.current);
        startedAtRef.current += pausedDuration;
        pausedAtRef.current = null;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        pause();
      } else {
        resume();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', pause);
      window.addEventListener('focus', resume);
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', pause);
        window.removeEventListener('focus', resume);
      }
    };
  }, [active]);

  return { startedAtRef, pausedAtRef, resetTimer, readElapsedMs };
}
