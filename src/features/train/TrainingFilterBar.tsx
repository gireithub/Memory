import React, { useState } from 'react';
import { ChevronDown, ChevronUp, SlidersHorizontal } from 'lucide-react';
import {
  DirectionSegmentedControl,
  TrackSegmentedControl,
  type DirectionSelection,
} from '../../components/TrackDirectionBar';
import { PEG_GROUPS } from '../../core/pegParser';
import type { Track } from '../../types/peg';

export interface ScopeCounts {
  learned: number;
  unseen: number;
  due: number;
  weak: number;
  groupLearned: Record<string, number>;
}

export interface TrainingFilterBarProps {
  track: Track;
  dirMode: DirectionSelection;
  scope: string;
  scopeCounts: ScopeCounts;
  dailyNewLimit: number;
  onChange: (nextTrack: Track, nextDir: DirectionSelection, nextScope: string) => void;
}

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

const DIR_LABELS: Record<DirectionSelection, string> = {
  forward: '正向',
  reverse: '反向',
  mixed: '双向',
};

function getScopeSummaryLabel(scope: string): string {
  switch (scope) {
    case 'smart':
      return '智能排期';
    case 'unseen':
      return '仅未学';
    case 'learned':
      return '已学巩固';
    case 'weak':
      return '慢桩/弱桩';
    default:
      return `分组 ${scope}`;
  }
}

export const TrainingFilterBar: React.FC<TrainingFilterBarProps> = ({
  track,
  dirMode,
  scope,
  scopeCounts,
  dailyNewLimit,
  onChange,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <div className="shrink-0 space-y-2">
      {/* Compact single-row summary capsule */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="touch-btn inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer min-w-0"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="truncate">
            {TRACK_LABELS[track]}
            <span className="mx-1 text-slate-300 dark:text-slate-600">·</span>
            {DIR_LABELS[dirMode]}
            <span className="mx-1 text-slate-300 dark:text-slate-600">·</span>
            <span className="text-indigo-600 dark:text-indigo-400">
              {getScopeSummaryLabel(scope)}
            </span>
          </span>
          {open ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
        </button>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100/90 dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
          <span>已学 {scopeCounts.learned}/110</span>
          <span className="text-slate-300 dark:text-slate-600">·</span>
          <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
            未学 {scopeCounts.unseen}
          </span>
        </span>
      </div>

      {/* Collapsible hairline filter drawer */}
      {open && (
        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <TrackSegmentedControl
              value={track}
              onChange={(nextTrack) => onChange(nextTrack, dirMode, scope)}
              includeBoth
              size="sm"
            />
            <DirectionSegmentedControl
              value={dirMode}
              onChange={(nextDir) => onChange(track, nextDir, scope)}
              includeMixed
              size="sm"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              value={scope}
              onChange={(e) => {
                onChange(track, dirMode, e.target.value);
                e.currentTarget.blur();
              }}
              aria-label="筛选训练范围"
              className="flex-1 min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0b1120] px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
            >
              <option value="smart">
                智能排期（到期 {scopeCounts.due} + 新学 {Math.min(scopeCounts.unseen, dailyNewLimit)}）
              </option>
              <option value="unseen">
                仅未学新桩（剩余 {scopeCounts.unseen} 个 · 每次 {dailyNewLimit} 个）
              </option>
              <option value="learned">仅已学巩固（已学 {scopeCounts.learned} 个）</option>
              <option value="weak">
                仅【{TRACK_LABELS[track]}】慢桩/弱桩（{scopeCounts.weak} 个）
              </option>
              {PEG_GROUPS.map((g) => {
                const gCount = scopeCounts.groupLearned[g.id] ?? 0;
                const tag = gCount >= 10 ? '✓ 已学完' : gCount === 0 ? '未学' : `已学 ${gCount}/10`;
                return (
                  <option key={g.id} value={g.id}>
                    分组：{g.label}（{tag}）
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="touch-btn px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              收起
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
