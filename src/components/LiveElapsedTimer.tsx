import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

export interface LiveElapsedTimerProps {
  running: boolean;
  startedAtRef: React.RefObject<number>;
  pausedAtRef?: React.RefObject<number | null>;
  frozenMs?: number;
  targetMs?: number;
  className?: string;
  showIcon?: boolean;
  colorByTarget?: boolean;
}

const THROTTLE_MS = 60;
const EPOCH_THRESHOLD = 1_000_000_000_000;

function readElapsedMs(
  startedAt: number | null | undefined,
  pausedAt?: number | null
): number {
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt) || startedAt <= 0) {
    return 0;
  }
  const now =
    typeof pausedAt === 'number' && Number.isFinite(pausedAt)
      ? pausedAt
      : startedAt > EPOCH_THRESHOLD
        ? Date.now()
        : performance.now();
  return Math.max(0, Math.round(now - startedAt));
}

/**
 * Self-contained leaf timer component that updates only itself via ~60ms throttled
 * requestAnimationFrame while `running` is true, preventing parent training views
 * from re-rendering while the user thinks.
 */
export const LiveElapsedTimer: React.FC<LiveElapsedTimerProps> = React.memo(
  ({
    running,
    startedAtRef,
    pausedAtRef,
    frozenMs = 0,
    targetMs,
    className = '',
    showIcon = false,
    colorByTarget = false,
  }) => {
    const [liveMs, setLiveMs] = useState<number>(() =>
      running ? readElapsedMs(startedAtRef.current, pausedAtRef?.current) : frozenMs
    );

    useEffect(() => {
      if (!running) {
        setLiveMs(0);
        return;
      }

      setLiveMs(readElapsedMs(startedAtRef.current, pausedAtRef?.current));

      let rafId = 0;
      let lastUpdate = performance.now();

      const tick = (frameNow: number) => {
        if (frameNow - lastUpdate >= THROTTLE_MS) {
          lastUpdate = frameNow;
          setLiveMs(readElapsedMs(startedAtRef.current, pausedAtRef?.current));
        }
        rafId = window.requestAnimationFrame(tick);
      };

      rafId = window.requestAnimationFrame(tick);
      return () => {
        window.cancelAnimationFrame(rafId);
      };
    }, [pausedAtRef, running, startedAtRef]);

    const displayMs = running ? liveMs : frozenMs;

    let colorCls = '';
    if (colorByTarget && targetMs !== undefined && targetMs > 0) {
      if (displayMs > targetMs * 2) {
        colorCls = 'text-rose-600 dark:text-rose-400';
      } else if (displayMs > targetMs) {
        colorCls = 'text-amber-600 dark:text-amber-400';
      } else {
        colorCls = 'text-emerald-600 dark:text-emerald-400';
      }
    }

    return (
      <span
        className={`inline-flex items-center gap-1 font-mono tabular-nums ${colorCls} ${className}`.trim()}
      >
        {showIcon && <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
        {(displayMs / 1000).toFixed(2)}s
      </span>
    );
  }
);

LiveElapsedTimer.displayName = 'LiveElapsedTimer';
