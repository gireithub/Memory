import React from 'react';
import { ArrowLeft, ArrowRight, RotateCcw, Star } from 'lucide-react';
import type { DailyQuestStage } from '../core/dailyQuests';
import type { DailyQuestCompletion } from '../types/peg';

export const QuestStars: React.FC<{ stars: 1 | 2 | 3; size?: 'sm' | 'md' }> = ({
  stars,
  size = 'sm',
}) => {
  const cls = size === 'md' ? 'w-5 h-5' : 'w-3.5 h-3.5';
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${stars} 星`}>
      {[1, 2, 3].map((n) => (
        <Star
          key={n}
          className={`${cls} ${
            n <= stars
              ? 'fill-amber-400 text-amber-400'
              : 'text-slate-300 dark:text-slate-700'
          }`}
        />
      ))}
    </span>
  );
};

export const QuestActiveBanner: React.FC<{
  stage: DailyQuestStage;
  onBack: () => void;
}> = ({ stage, onBack }) => (
  <div className="rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/80 dark:border-indigo-900 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
    <div className="flex items-center gap-2 min-w-0">
      <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white font-mono text-[11px] font-bold shrink-0">
        第 {stage.order} 关
      </span>
      <div className="min-w-0">
        <div className="text-xs sm:text-sm font-bold text-indigo-900 dark:text-indigo-200 truncate">
          {stage.title}
        </div>
        <div className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80 truncate">
          {stage.categoryLabel} · 本关 {stage.questionCount} 题
        </div>
      </div>
    </div>
    <button
      type="button"
      onClick={onBack}
      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/60 dark:hover:bg-indigo-950 cursor-pointer shrink-0"
    >
      <ArrowLeft className="w-3.5 h-3.5" /> 返回今日闯关
    </button>
  </div>
);

export const QuestCompletionCard: React.FC<{
  stage: DailyQuestStage;
  completion: DailyQuestCompletion | null;
  mistakeCount?: number;
  onNextStage: () => void;
  onBackToHub: () => void;
  onRetryMistakes?: () => void;
  onReplayStage?: () => void;
}> = ({
  stage,
  completion,
  mistakeCount = 0,
  onNextStage,
  onBackToHub,
  onRetryMistakes,
  onReplayStage,
}) => (
  <div className="rounded-2xl bg-gradient-to-br from-indigo-50 via-white to-emerald-50/70 dark:from-indigo-950/50 dark:via-slate-900 dark:to-emerald-950/30 border border-indigo-200/80 dark:border-indigo-900 p-4 space-y-3 text-center">
    <div className="flex flex-col items-center gap-1.5">
      <div className="inline-flex items-center gap-2">
        <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold">
          第 {stage.order} 关已通关
        </span>
        {completion && <QuestStars stars={completion.stars} size="md" />}
      </div>
      <div className="text-sm font-bold text-slate-800 dark:text-slate-100">{stage.title}</div>
      {completion && (
        <div className="text-xs text-slate-500">
          正确率 <strong>{completion.accuracy}%</strong>（{completion.correctItems}/{completion.totalItems}）
          {completion.medianMs != null && (
            <> · 中位反应时 <strong>{(completion.medianMs / 1000).toFixed(2)}s</strong></>
          )}
        </div>
      )}
    </div>

    <div className="flex flex-wrap justify-center gap-2 pt-1">
      <button
        type="button"
        onClick={onNextStage}
        className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 shadow-xs cursor-pointer"
      >
        进入下一关 <ArrowRight className="w-4 h-4" />
      </button>

      {mistakeCount > 0 && onRetryMistakes && (
        <button
          type="button"
          onClick={onRetryMistakes}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900 text-xs sm:text-sm font-semibold cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> 重刷 {mistakeCount} 道错题
        </button>
      )}

      {onReplayStage && (
        <button
          type="button"
          onClick={onReplayStage}
          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-semibold cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> 再刷提分
        </button>
      )}

      <button
        type="button"
        onClick={onBackToHub}
        className="px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
      >
        返回今日闯关
      </button>
    </div>
  </div>
);
