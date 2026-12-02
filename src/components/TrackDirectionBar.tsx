import React from 'react';
import { Check } from 'lucide-react';
import type { Direction, Track } from '../types/peg';

export type DirectionSelection = Direction | 'mixed';

export interface TrackSegmentedControlProps<T extends Track = Track> {
  value: T;
  onChange: (track: T) => void;
  includeBoth?: boolean;
  completedTracks?: Partial<Record<Track, boolean>>;
  size?: 'sm' | 'md';
  className?: string;
}

export interface DirectionSegmentedControlProps<T extends DirectionSelection = DirectionSelection> {
  value: T;
  onChange: (direction: T) => void;
  includeMixed?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

const TRACK_OPTIONS: ReadonlyArray<{ value: Track; label: string }> = [
  { value: 'zh', label: '中文' },
  { value: 'en', label: 'Major System' },
  { value: 'both', label: '双语' },
];

const DIRECTION_OPTIONS: ReadonlyArray<{ value: DirectionSelection; label: string }> = [
  { value: 'forward', label: '正向' },
  { value: 'reverse', label: '反向' },
  { value: 'mixed', label: '双向' },
];

export function TrackSegmentedControl<T extends Track = Track>({
  value,
  onChange,
  includeBoth = true,
  completedTracks,
  size = 'sm',
  className = '',
}: TrackSegmentedControlProps<T>): React.ReactElement {
  const options = includeBoth ? TRACK_OPTIONS : TRACK_OPTIONS.slice(0, 2);
  const padCls = size === 'md' ? 'px-3 py-1.5 text-xs sm:text-sm' : 'px-2.5 py-1 text-xs';

  return (
    <div
      role="tablist"
      aria-label="训练体系切换"
      className={`inline-flex items-center p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 ${className}`.trim()}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        const done = Boolean(completedTracks?.[opt.value]);
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value as T)}
            className={`touch-btn ${padCls} inline-flex items-center justify-center gap-1 rounded-[10px] font-semibold transition-colors whitespace-nowrap cursor-pointer border ${
              active
                ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {done && (
              <Check
                className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 shrink-0"
                aria-label="今日已通关"
              />
            )}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function DirectionSegmentedControl<T extends DirectionSelection = DirectionSelection>({
  value,
  onChange,
  includeMixed = false,
  size = 'sm',
  className = '',
}: DirectionSegmentedControlProps<T>): React.ReactElement {
  const options = includeMixed ? DIRECTION_OPTIONS : DIRECTION_OPTIONS.slice(0, 2);
  const padCls = size === 'md' ? 'px-3 py-1.5 text-xs sm:text-sm' : 'px-2.5 py-1 text-xs';

  return (
    <div
      role="tablist"
      aria-label="回忆方向切换"
      className={`inline-flex items-center p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 ${className}`.trim()}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value as T)}
            className={`touch-btn ${padCls} rounded-[10px] font-semibold transition-colors whitespace-nowrap cursor-pointer border ${
              active
                ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
