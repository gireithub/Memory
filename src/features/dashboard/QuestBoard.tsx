import React, { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Hash,
  Sparkles,
  Zap,
} from 'lucide-react';
import { QuestStars } from '../../components/QuestStageChrome';
import { makeDailyQuestKey, type DailyQuestStage } from '../../core/dailyQuests';
import type { DailyQuestCompletion, DrillMode, Track } from '../../types/peg';

const CATEGORY_META: readonly {
  id: DrillMode;
  label: string;
  badgeCls: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: 'warmup',
    label: 'Major 规则热身',
    badgeCls:
      'text-sky-600 bg-sky-50 border-sky-200/70 dark:bg-sky-950/50 dark:text-sky-400 dark:border-sky-900/60',
    icon: BookOpen,
  },
  {
    id: 'flashcard',
    label: 'FSRS 闪卡',
    badgeCls:
      'text-indigo-600 bg-indigo-50 border-indigo-200/70 dark:bg-indigo-950/50 dark:text-indigo-400 dark:border-indigo-900/60',
    icon: Brain,
  },
  {
    id: 'speed',
    label: '反射竞速',
    badgeCls:
      'text-amber-600 bg-amber-50 border-amber-200/70 dark:bg-amber-950/50 dark:text-amber-400 dark:border-amber-900/60',
    icon: Zap,
  },
  {
    id: 'practice',
    label: '数字串实战',
    badgeCls:
      'text-emerald-600 bg-emerald-50 border-emerald-200/70 dark:bg-emerald-950/50 dark:text-emerald-400 dark:border-emerald-900/60',
    icon: Hash,
  },
];

export interface QuestBoardProps {
  todayStages: DailyQuestStage[];
  todayStr: string;
  questTrack: Track;
  dailyQuests: Record<string, DailyQuestCompletion>;
  progressResetAt: number;
  nextStageId: string | null;
  learnedCount?: number;
  onLaunchStage: (stage: DailyQuestStage) => void;
}

export const QuestBoard: React.FC<QuestBoardProps> = ({
  todayStages,
  todayStr,
  questTrack,
  dailyQuests,
  progressResetAt,
  nextStageId,
  learnedCount,
  onLaunchStage,
}) => {
  // Manual expand/collapse overrides keyed by `${questTrack}:${cat.id}:${isAllDone}`
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, boolean>>({});

  const getValidCompletion = (stageId: string): DailyQuestCompletion | undefined => {
    const rec = dailyQuests[makeDailyQuestKey(todayStr, questTrack, stageId)];
    if (!rec) return undefined;
    if (progressResetAt > 0 && rec.completedAt < progressResetAt) return undefined;
    return rec;
  };

  return (
    <div className="space-y-3">
      {CATEGORY_META.map((cat) => {
        const catStages = todayStages.filter((s) => s.category === cat.id);
        if (catStages.length === 0) return null;
        const Icon = cat.icon;
        let catDone = 0;
        let catStars = 0;
        for (const s of catStages) {
          const done = getValidCompletion(s.id);
          if (done) {
            catDone += 1;
            catStars += done.stars;
          }
        }
        const isAllDone = catDone === catStages.length;
        const collapseKey = `${questTrack}:${cat.id}:${isAllDone ? 'done' : 'open'}`;
        const isExpanded = categoryOverrides[collapseKey] ?? !isAllDone;

        return (
          <section
            key={cat.id}
            className={`rounded-2xl bg-white dark:bg-[#111827] border overflow-hidden transition-colors ${
              isAllDone
                ? 'border-emerald-200/80 dark:border-emerald-900/60'
                : 'border-slate-200/80 dark:border-slate-800'
            }`}
          >
            <button
              type="button"
              onClick={() =>
                setCategoryOverrides((prev) => ({ ...prev, [collapseKey]: !isExpanded }))
              }
              className="touch-btn w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 dark:hover:bg-[#1e293b]/40 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${cat.badgeCls}`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-sm sm:text-base text-slate-900 dark:text-slate-100 truncate">
                    {cat.label}
                  </h3>
                  {isAllDone && !isExpanded && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400 tabular-nums">
                      已全部完成 · ★ {catStars}/{catStages.length * 3} · 点击展开可重刷
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-mono font-semibold tabular-nums border ${
                    isAllDone
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900/70'
                      : 'bg-slate-50 text-slate-600 border-slate-200/80 dark:bg-[#1e293b] dark:text-slate-400 dark:border-slate-700/80'
                  }`}
                >
                  {isAllDone && <CheckCircle2 className="w-3.5 h-3.5" />}
                  {catDone} / {catStages.length} 关
                </span>
                {isExpanded ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                )}
              </div>
            </button>

            {isExpanded && (
              <div className="px-4 sm:px-5 pb-4 pt-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {catStages.map((stage) => {
                  const done = getValidCompletion(stage.id);
                  const isNext = nextStageId === stage.id;

                  return (
                    <button
                      key={stage.id}
                      type="button"
                      onClick={() => onLaunchStage(stage)}
                      className={`touch-btn group text-left rounded-xl border p-3.5 transition-colors cursor-pointer flex flex-col justify-between gap-2.5 ${
                        done
                          ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-900/60 hover:border-emerald-400'
                          : isNext
                            ? 'bg-indigo-50/60 dark:bg-indigo-950/35 border-indigo-400 dark:border-indigo-500'
                            : 'bg-slate-50/60 dark:bg-[#1e293b]/50 border-slate-200/80 dark:border-slate-800 hover:border-indigo-400'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold tabular-nums ${
                              done
                                ? 'bg-emerald-600 text-white'
                                : isNext
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {done && <CheckCircle2 className="w-3 h-3" />}
                            第 {stage.orderLabel} 关{isNext ? ' · 推荐下一关' : ''}
                          </span>
                          <span className="font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                            {stage.questionCount} 题
                          </span>
                        </div>
                        <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                          {stage.title}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                          {stage.subtitle}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs">
                        {done ? (
                          <>
                            <div className="flex items-center gap-1.5 tabular-nums">
                              <QuestStars stars={done.stars} />
                              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                                {done.accuracy}%
                              </span>
                              {done.medianMs != null && (
                                <span className="font-mono text-[11px] text-slate-400">
                                  {(done.medianMs / 1000).toFixed(2)}s
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] font-semibold text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                              再刷 →
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="text-[11px] text-slate-400">
                              {isNext ? '点击立即开刷' : '随时可挑战'}
                            </span>
                            <span className="inline-flex items-center gap-0.5 font-semibold text-indigo-600 dark:text-indigo-400">
                              开始 <ArrowRight className="w-3.5 h-3.5" />
                            </span>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}

      {learnedCount === 0 && (
        <div className="rounded-2xl bg-slate-50/90 dark:bg-[#111827]/80 border border-dashed border-slate-200/90 dark:border-slate-800 px-4 py-3 flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
          <Sparkles className="w-4 h-4 text-indigo-500 shrink-0" />
          <span>
            完成今日新学后，将自动解锁反向巩固、反射竞速与数字串实战（仅抽已学桩，绝不混入未学数字）
          </span>
        </div>
      )}
    </div>
  );
};
