import React from 'react';
import { Award, CheckCircle2, Flame } from 'lucide-react';
import {
  DirectionSegmentedControl,
  TrackSegmentedControl,
} from '../../components/TrackDirectionBar';
import type { Direction, Track } from '../../types/peg';

export interface MasteryGateStats {
  learnedCount: number;
  reflexCount: number;
  accuracy: number | null;
  overallMedianMs: number | null;
  weakSlowNums: string[];
  passedGate: boolean;
}

export interface MasteryGateCardProps {
  inspectTrack: Track;
  onInspectTrackChange: (track: Track) => void;
  inspectDirection: Direction;
  onInspectDirectionChange: (direction: Direction) => void;
  targetResponseMs: number;
  stats: MasteryGateStats;
  onBombardWeak: () => void;
}

export const MasteryGateCard: React.FC<MasteryGateCardProps> = ({
  inspectTrack,
  onInspectTrackChange,
  inspectDirection,
  onInspectDirectionChange,
  targetResponseMs,
  stats,
  onBombardWeak,
}) => {
  return (
    <section className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Award
            className={`w-5 h-5 shrink-0 ${
              stats.passedGate ? 'text-emerald-500' : 'text-indigo-500'
            }`}
          />
          <h3 className="font-semibold text-base text-slate-900 dark:text-slate-100 tabular-nums">
            110 桩通关标准（≥95% · ≤{(targetResponseMs / 1000).toFixed(1)}s）
          </h3>
          {stats.passedGate && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-900/70 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
              <CheckCircle2 className="w-3 h-3" /> 已达标
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <TrackSegmentedControl
            value={inspectTrack}
            onChange={onInspectTrackChange}
            includeBoth
            size="sm"
          />
          <DirectionSegmentedControl
            value={inspectDirection}
            onChange={onInspectDirectionChange}
            includeMixed={false}
            size="sm"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/60 border border-slate-200/80 dark:border-slate-800 p-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">已点亮数字桩</div>
          <div className="text-2xl font-mono font-bold mt-1 text-slate-900 dark:text-slate-100 tabular-nums">
            {stats.learnedCount}
            <span className="text-sm font-normal text-slate-400"> / 110</span>
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/60 border border-slate-200/80 dark:border-slate-800 p-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">条件反射绿灯</div>
          <div className="text-2xl font-mono font-bold mt-1 text-emerald-600 dark:text-emerald-400 tabular-nums">
            {stats.reflexCount}
            <span className="text-sm font-normal text-slate-400"> / 110</span>
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/60 border border-slate-200/80 dark:border-slate-800 p-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">近期正确率</div>
          <div className="text-2xl font-mono font-bold mt-1 text-indigo-600 dark:text-indigo-400 tabular-nums">
            {stats.accuracy !== null ? `${stats.accuracy}%` : '--'}
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/60 border border-slate-200/80 dark:border-slate-800 p-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">中位反应时</div>
          <div
            className={`text-2xl font-mono font-bold mt-1 tabular-nums ${
              stats.overallMedianMs !== null && stats.overallMedianMs <= targetResponseMs
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {stats.overallMedianMs !== null ? `${(stats.overallMedianMs / 1000).toFixed(2)}s` : '--'}
          </div>
        </div>
      </div>

      {stats.weakSlowNums.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50/70 dark:bg-rose-950/35 border border-rose-200/80 dark:border-rose-900/70 px-4 py-3">
          <div className="flex items-center gap-2 text-xs sm:text-sm text-rose-800 dark:text-rose-200">
            <Flame className="w-4 h-4 text-rose-500 shrink-0" />
            <span>
              发现 <strong className="tabular-nums">{stats.weakSlowNums.length}</strong>{' '}
              个红/橙慢桩或弱桩，优先消灭它们提速最快！
            </span>
          </div>
          <button
            type="button"
            onClick={onBombardWeak}
            className="touch-btn px-3.5 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors cursor-pointer"
          >
            专项轰炸 →
          </button>
        </div>
      )}
    </section>
  );
};
