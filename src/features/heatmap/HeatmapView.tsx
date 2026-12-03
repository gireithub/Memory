import React, { useMemo, useState } from 'react';
import { Clock, Flame, PencilLine } from 'lucide-react';
import {
  DirectionSegmentedControl,
  TrackSegmentedControl,
} from '../../components/TrackDirectionBar';
import { computePegMastery } from '../../core/fsrsEngine';
import { usePegStore, useProgressStore, useSyncStore, useUiStore } from '../../stores';
import type { Direction, MasteryStatus, PegMasteryMetrics, Track } from '../../types/peg';

const STATUS_STYLE: Record<MasteryStatus, { label: string; cell: string; dot: string }> = {
  unseen: {
    label: '未学',
    cell: 'bg-slate-50 text-slate-500 border-slate-200/80 hover:border-slate-300 dark:bg-[#0b1120] dark:text-slate-400 dark:border-slate-800 dark:hover:border-slate-700',
    dot: 'bg-slate-300 dark:bg-slate-600',
  },
  weak: {
    label: '弱桩/易忘',
    cell: 'bg-rose-50/90 text-rose-900 border-rose-200/90 hover:border-rose-400 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800/80 dark:hover:border-rose-700',
    dot: 'bg-rose-500',
  },
  slow: {
    label: '慢桩 (>3s)',
    cell: 'bg-orange-50/90 text-orange-900 border-orange-200/90 hover:border-orange-400 dark:bg-orange-950/55 dark:text-orange-200 dark:border-orange-800/80 dark:hover:border-orange-700',
    dot: 'bg-orange-500',
  },
  stale: {
    label: '久未复习',
    cell: 'bg-indigo-50/90 text-indigo-900 border-indigo-200/90 hover:border-indigo-400 dark:bg-indigo-950/55 dark:text-indigo-200 dark:border-indigo-800/80 dark:hover:border-indigo-700',
    dot: 'bg-indigo-500',
  },
  familiar: {
    label: '基本熟练',
    cell: 'bg-amber-50/90 text-amber-900 border-amber-200/90 hover:border-amber-400 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800/80 dark:hover:border-amber-700',
    dot: 'bg-amber-400',
  },
  reflex: {
    label: '条件反射',
    cell: 'bg-emerald-50/90 text-emerald-900 border-emerald-200/90 hover:border-emerald-400 dark:bg-emerald-950/55 dark:text-emerald-200 dark:border-emerald-800/80 dark:hover:border-emerald-700',
    dot: 'bg-emerald-500',
  },
};

function formatCellTooltip(
  num: string,
  zhWord: string,
  enWord: string,
  metrics: PegMasteryMetrics
): string {
  const parts = [`${num} ${zhWord} / ${enWord}`];
  if (metrics.retrievability !== null) {
    parts.push(`保持率 ${Math.round(metrics.retrievability * 100)}%`);
  }
  if (metrics.daysSinceReview !== null && metrics.daysSinceReview >= 1) {
    parts.push(`${Math.floor(metrics.daysSinceReview)}天前复习`);
  }
  if (metrics.isLeech) {
    parts.push('顽固桩');
  }
  return parts.join(' · ');
}

export const HeatmapView: React.FC = () => {
  const pegs = usePegStore((s) => s.pegs);
  const cards = useProgressStore((s) => s.cards);
  const reviewLogs = useProgressStore((s) => s.reviewLogs);
  const cardLogIndex = useProgressStore((s) => s.cardLogIndex);
  const pegResetAt = useProgressStore((s) => s.pegResetAt);
  const progressResetAt = useProgressStore((s) => s.progressResetAt);
  const primaryTrack = useSyncStore((s) => s.settings.primaryTrack);
  const targetResponseMs = useSyncStore((s) => s.settings.targetResponseMs);
  const targetRetention = useSyncStore((s) => s.settings.targetRetention);
  const launchTrain = useUiStore((s) => s.launchTrain);
  const setEditingPegNum = useUiStore((s) => s.setEditingPegNum);

  const [track, setTrack] = useState<Track>(primaryTrack);
  const [direction, setDirection] = useState<Direction>('forward');

  const { singles, doubles, counts, weakSlowNums, staleNums } = useMemo(() => {
    const now = Date.now();
    const countsMap: Record<MasteryStatus, number> = {
      unseen: 0,
      weak: 0,
      slow: 0,
      stale: 0,
      familiar: 0,
      reflex: 0,
    };
    const weakNums: string[] = [];
    const staleList: Array<{ num: string; r: number }> = [];

    const enriched = pegs.map((peg) => {
      const m = computePegMastery(
        peg.num,
        track,
        direction,
        cards,
        reviewLogs,
        targetResponseMs,
        now,
        peg.flaggedWeakTracks[track],
        pegResetAt,
        cardLogIndex,
        progressResetAt,
        targetRetention
      );
      countsMap[m.status] += 1;
      if (m.status === 'weak' || m.status === 'slow') {
        weakNums.push(peg.num);
      } else if (m.status === 'stale') {
        staleList.push({ num: peg.num, r: m.retrievability ?? 0.5 });
      }
      return { peg, metrics: m };
    });

    staleList.sort((a, b) => a.r - b.r);

    return {
      singles: enriched.filter((e) => e.peg.num.length === 1),
      doubles: enriched.filter((e) => e.peg.num.length === 2),
      counts: countsMap,
      weakSlowNums: weakNums,
      staleNums: staleList.map((s) => s.num),
    };
  }, [
    cardLogIndex,
    cards,
    direction,
    pegResetAt,
    pegs,
    progressResetAt,
    reviewLogs,
    targetResponseMs,
    targetRetention,
    track,
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight">1～9, 0 &amp; 01～99, 00 反应时热力图</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            点击任意数字格子可查看/编辑个人画面笔记、配图或替换弱桩
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {staleNums.length > 0 && (
            <button
              type="button"
              onClick={() =>
                launchTrain({
                  subTab: 'flashcard',
                  track,
                  direction,
                  specificNums: staleNums,
                })
              }
              className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-bold hover:bg-indigo-700 transition-colors cursor-pointer tabular-nums"
            >
              <Clock className="w-4 h-4" /> 召回久未复习桩 ({staleNums.length})
            </button>
          )}
          {weakSlowNums.length > 0 && (
            <button
              type="button"
              onClick={() =>
                launchTrain({
                  subTab: 'speed',
                  track,
                  direction,
                  specificNums: weakSlowNums,
                })
              }
              className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs sm:text-sm font-bold hover:bg-rose-700 transition-colors cursor-pointer tabular-nums"
            >
              <Flame className="w-4 h-4" /> 轰炸全部红/橙慢桩 ({weakSlowNums.length})
            </button>
          )}
        </div>
      </div>

      {/* Controls & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <TrackSegmentedControl value={track} onChange={setTrack} includeBoth size="sm" />
          <DirectionSegmentedControl
            value={direction}
            onChange={setDirection}
            includeMixed={false}
            size="sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs">
          {(['reflex', 'familiar', 'stale', 'slow', 'weak', 'unseen'] as MasteryStatus[]).map((st) => (
            <span key={st} className="inline-flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${STATUS_STYLE[st].dot}`} />
              <span className="text-slate-600 dark:text-slate-300">
                {STATUS_STYLE[st].label}{' '}
                <strong className="font-mono tabular-nums">{counts[st]}</strong>
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* 1-9, 0 Row */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3 sm:p-4 space-y-2">
        <div className="text-xs font-bold text-slate-500 dark:text-slate-400">单位数 1～9, 0</div>
        <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
          {singles.map(({ peg, metrics }) => (
            <button
              key={peg.num}
              type="button"
              onClick={() => setEditingPegNum(peg.num)}
              title={formatCellTooltip(peg.num, peg.zhWord, peg.enWord, metrics)}
              className={`touch-btn rounded-xl border p-1.5 sm:p-2 text-center transition-colors cursor-pointer ${
                STATUS_STYLE[metrics.status].cell
              }`}
            >
              <div className="font-mono font-extrabold text-sm sm:text-base leading-none tabular-nums">
                {peg.num}
              </div>
              <div className="text-[10px] truncate mt-1 opacity-85">
                {track === 'en' ? peg.enWord : peg.zhWord}
              </div>
              {track === 'both' && (
                <div className="text-[9px] truncate opacity-70 leading-tight">{peg.enWord}</div>
              )}
              <div className="font-mono text-[10px] opacity-70 tabular-nums">
                {metrics.medianMs !== null ? `${(metrics.medianMs / 1000).toFixed(1)}s` : '—'}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* 01-99, 00 10x10 Grid */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3 sm:p-4 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
            两位数 01～99, 00 矩阵
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
            <PencilLine className="w-3 h-3" /> 点击格子编辑笔记/配图
          </span>
        </div>
        <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
          {doubles.map(({ peg, metrics }) => (
            <button
              key={peg.num}
              type="button"
              onClick={() => setEditingPegNum(peg.num)}
              title={formatCellTooltip(peg.num, peg.zhWord, `${peg.enWord} (${peg.enCode})`, metrics)}
              className={`touch-btn rounded-xl border p-1.5 sm:p-2 text-center transition-colors cursor-pointer ${
                STATUS_STYLE[metrics.status].cell
              }`}
            >
              <div className="font-mono font-extrabold text-xs sm:text-sm leading-none tabular-nums">
                {peg.num}
              </div>
              <div className="text-[10px] truncate mt-0.5 opacity-85">
                {track === 'en' ? peg.enWord : peg.zhWord}
              </div>
              {track === 'both' && (
                <div className="text-[9px] truncate opacity-70 leading-tight">{peg.enWord}</div>
              )}
              <div className="font-mono text-[9px] opacity-70 tabular-nums">
                {metrics.medianMs !== null ? `${(metrics.medianMs / 1000).toFixed(1)}s` : '—'}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
