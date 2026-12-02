import React from 'react';
import { Flame } from 'lucide-react';
import type { Track } from '../../types/peg';

export interface MistakeBooksPanelProps {
  mistakesByTrack: Record<Track, string[]>;
  leechesByTrack?: Record<Track, ReadonlySet<string>>;
  onEditPeg: (num: string) => void;
  onDrillTrack: (track: Track, nums: string[]) => void;
  onFilterLogs: (track: Track) => void;
}

const BUCKET_META: ReadonlyArray<{
  track: Track;
  title: string;
  cls: string;
  btnCls: string;
}> = [
  {
    track: 'zh',
    title: '中文错题',
    cls: 'border-amber-200/80 bg-amber-50/40 dark:border-amber-900/60 dark:bg-amber-950/20',
    btnCls: 'bg-amber-600 hover:bg-amber-700 text-white',
  },
  {
    track: 'en',
    title: 'Major System 错题',
    cls: 'border-indigo-200/80 bg-indigo-50/40 dark:border-indigo-900/60 dark:bg-indigo-950/20',
    btnCls: 'bg-indigo-600 hover:bg-indigo-700 text-white',
  },
  {
    track: 'both',
    title: '双语错题',
    cls: 'border-rose-200/80 bg-rose-50/40 dark:border-rose-900/60 dark:bg-rose-950/20',
    btnCls: 'bg-rose-600 hover:bg-rose-700 text-white',
  },
];

export const MistakeBooksPanel: React.FC<MistakeBooksPanelProps> = ({
  mistakesByTrack,
  leechesByTrack,
  onEditPeg,
  onDrillTrack,
  onFilterLogs,
}) => {
  if (
    mistakesByTrack.zh.length === 0 &&
    mistakesByTrack.en.length === 0 &&
    mistakesByTrack.both.length === 0
  ) {
    return null;
  }

  return (
    <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
      <div>
        <h3 className="text-sm font-bold flex items-center gap-1.5">
          <Flame className="w-4 h-4 text-rose-500" /> 分体系独立错题本
        </h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          中文、Major System、双语的记忆逻辑不同，错题与弱桩严格分开统计与专项重刷
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {BUCKET_META.map((bucket) => {
          const nums = mistakesByTrack[bucket.track];
          return (
            <div
              key={bucket.track}
              className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 ${bucket.cls}`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">{bucket.title}</span>
                  <span className="font-mono text-xs font-extrabold tabular-nums">
                    {nums.length} 桩
                  </span>
                </div>
                {nums.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {nums.slice(0, 8).map((n) => {
                      const isLeech = Boolean(leechesByTrack?.[bucket.track]?.has(n));
                      return (
                        <button
                          key={n}
                          type="button"
                          onClick={() => onEditPeg(n)}
                          title={
                            isLeech
                              ? `顽固弱桩 ${n}：点击补充画面配图或更换更顺手的桩词`
                              : `点击编辑数字桩 ${n}`
                          }
                          className={`touch-btn inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border font-mono text-[11px] font-bold hover:border-indigo-400 cursor-pointer tabular-nums ${
                            isLeech
                              ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300/90 dark:border-amber-700/80 text-amber-900 dark:text-amber-200'
                              : 'bg-white dark:bg-[#0b1120] border-slate-200/80 dark:border-slate-800'
                          }`}
                        >
                          {isLeech && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          {n}
                        </button>
                      );
                    })}
                    {nums.length > 8 && (
                      <span className="text-[11px] text-slate-400 px-1 tabular-nums">
                        +{nums.length - 8}
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">暂无错题，继续保持！</p>
                )}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={nums.length === 0}
                  onClick={() => onDrillTrack(bucket.track, nums)}
                  className={`touch-btn flex-1 py-1.5 px-2.5 rounded-xl text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer ${bucket.btnCls}`}
                >
                  专项重刷 →
                </button>
                <button
                  type="button"
                  onClick={() => onFilterLogs(bucket.track)}
                  className="touch-btn py-1.5 px-2.5 rounded-xl text-[11px] font-semibold bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-700 hover:border-indigo-400 transition-colors cursor-pointer"
                >
                  筛选流水
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
