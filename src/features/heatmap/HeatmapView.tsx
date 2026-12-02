import React, { useMemo, useState } from 'react';
import { Flame, PencilLine } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { computePegMastery } from '../../core/fsrsEngine';
import type { Direction, MasteryStatus, Track } from '../../types/peg';

const STATUS_STYLE: Record<MasteryStatus, { label: string; cell: string; dot: string }> = {
  unseen: {
    label: '未学',
    cell: 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800/70 dark:text-slate-400 dark:border-slate-800',
    dot: 'bg-slate-300 dark:bg-slate-600',
  },
  weak: {
    label: '弱桩/易忘',
    cell: 'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950/80 dark:text-rose-200 dark:border-rose-800',
    dot: 'bg-rose-500',
  },
  slow: {
    label: '慢桩 (>3s)',
    cell: 'bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-950/70 dark:text-orange-200 dark:border-orange-800',
    dot: 'bg-orange-500',
  },
  familiar: {
    label: '基本熟练',
    cell: 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800',
    dot: 'bg-amber-400',
  },
  reflex: {
    label: '条件反射',
    cell: 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-800',
    dot: 'bg-emerald-500',
  },
};

export const HeatmapView: React.FC = () => {
  const { pegs, cards, reviewLogs, pegResetAt, settings, launchTrain, setEditingPegNum } = useApp();
  const [track, setTrack] = useState<Track>(settings.primaryTrack);
  const [direction, setDirection] = useState<Direction>('forward');

  const { singles, doubles, counts, weakSlowNums } = useMemo(() => {
    const now = Date.now();
    const countsMap: Record<MasteryStatus, number> = {
      unseen: 0,
      weak: 0,
      slow: 0,
      familiar: 0,
      reflex: 0,
    };
    const weakNums: string[] = [];

    const enriched = pegs.map((peg) => {
      const m = computePegMastery(
        peg.num,
        track,
        direction,
        cards,
        reviewLogs,
        settings.targetResponseMs,
        now,
        peg.flaggedWeakTracks[track],
        pegResetAt
      );
      countsMap[m.status] += 1;
      if (m.status === 'weak' || m.status === 'slow') {
        weakNums.push(peg.num);
      }
      return { peg, metrics: m };
    });

    return {
      singles: enriched.filter((e) => e.peg.num.length === 1),
      doubles: enriched.filter((e) => e.peg.num.length === 2),
      counts: countsMap,
      weakSlowNums: weakNums,
    };
  }, [cards, direction, pegResetAt, pegs, reviewLogs, settings.targetResponseMs, track]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-extrabold">0～9 & 00～99 反应时热力图</h2>
          <p className="text-xs text-slate-500">点击任意数字格子可查看/编辑个人画面笔记、配图或替换弱桩</p>
        </div>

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
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs sm:text-sm font-bold hover:bg-rose-700 cursor-pointer"
          >
            <Flame className="w-4 h-4" /> 轰炸全部红/橙慢桩 ({weakSlowNums.length})
          </button>
        )}
      </div>

      {/* Controls & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
            {[
              { id: 'zh', label: '中文' },
              { id: 'en', label: 'Major System' },
              { id: 'both', label: '双语' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTrack(t.id as Track)}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  track === t.id
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
            {[
              { id: 'forward', label: '正向' },
              { id: 'reverse', label: '反向' },
            ].map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDirection(d.id as Direction)}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  direction === d.id
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {(['reflex', 'familiar', 'slow', 'weak', 'unseen'] as MasteryStatus[]).map((st) => (
            <span key={st} className="inline-flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-full ${STATUS_STYLE[st].dot}`} />
              <span className="text-slate-600 dark:text-slate-300">
                {STATUS_STYLE[st].label} <strong className="tabular-nums">{counts[st]}</strong>
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* 0-9 Row */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 sm:p-4 space-y-2">
        <div className="text-xs font-bold text-slate-500">单位数 0～9</div>
        <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
          {singles.map(({ peg, metrics }) => (
            <button
              key={peg.num}
              type="button"
              onClick={() => setEditingPegNum(peg.num)}
              title={`${peg.num} ${peg.zhWord} / ${peg.enWord}`}
              className={`rounded-xl border p-1.5 sm:p-2 text-center transition hover:scale-[1.03] cursor-pointer ${
                STATUS_STYLE[metrics.status].cell
              }`}
            >
              <div className="font-mono font-extrabold text-sm sm:text-base leading-none tabular-nums">
                {peg.num}
              </div>
              <div className="text-[10px] truncate mt-1 opacity-85">
                {track === 'en' ? peg.enWord : peg.zhWord}
              </div>
              <div className="font-mono text-[10px] opacity-70 tabular-nums">
                {metrics.medianMs !== null ? `${(metrics.medianMs / 1000).toFixed(1)}s` : '—'}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* 00-99 10x10 Grid */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 sm:p-4 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-500">两位数 00～99 矩阵</span>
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
              title={`${peg.num} ${peg.zhWord} / ${peg.enWord} (${peg.enCode})`}
              className={`rounded-xl border p-1.5 sm:p-2 text-center transition hover:scale-[1.03] cursor-pointer ${
                STATUS_STYLE[metrics.status].cell
              }`}
            >
              <div className="font-mono font-extrabold text-xs sm:text-sm leading-none tabular-nums">
                {peg.num}
              </div>
              <div className="text-[10px] truncate mt-0.5 opacity-85">
                {track === 'en' ? peg.enWord : peg.zhWord}
              </div>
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
