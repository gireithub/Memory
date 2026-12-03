import React from 'react';
import { ArrowLeft, ArrowRight, RotateCcw, Star } from 'lucide-react';
import type { DailyQuestStage } from '../core/dailyQuests';
import type { NextDailyQuestTarget } from '../stores';
import type { DailyQuestCompletion, Track } from '../types/peg';

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

const TRACK_SHORT_LABELS: Record<Track, string> = {
  zh: '中文',
  en: '英文',
  both: '双语',
};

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

export const QuestInlineBadge: React.FC<{
  stage: DailyQuestStage;
  detail?: string;
  desktopTitle?: string;
  className?: string;
}> = ({ stage, detail, desktopTitle, className = '' }) => (
  <div className={`inline-flex items-center gap-1.5 min-w-0 ${className}`.trim()}>
    <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-indigo-600 text-white font-mono text-[11px] font-semibold tabular-nums leading-tight">
      第{stage.orderLabel}关
    </span>
    {detail && (
      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
        {detail}
      </span>
    )}
    {desktopTitle && (
      <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500 truncate">
        · {desktopTitle}
      </span>
    )}
  </div>
);

export const QuestActiveBanner: React.FC<{
  stage: DailyQuestStage;
  onBack: () => void;
}> = ({ stage, onBack }) => (
  <div className="shrink-0 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 px-3 py-1.5 flex items-center justify-between gap-2">
    <div className="flex items-center gap-1.5 min-w-0">
      <span className="px-1.5 py-0.5 rounded-md bg-indigo-600 text-white font-mono text-[11px] font-semibold tabular-nums leading-tight shrink-0">
        第{stage.orderLabel}关
      </span>
      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
        {TRACK_LABELS[stage.track]} · {stage.title}
      </span>
    </div>
    <button
      type="button"
      onClick={onBack}
      className="hidden md:inline-flex touch-btn items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer shrink-0"
    >
      <ArrowLeft className="w-3 h-3" /> 返回闯关
    </button>
  </div>
);

export const QuestCompletionCard: React.FC<{
  stage: DailyQuestStage;
  completion: DailyQuestCompletion | null;
  mistakeCount?: number;
  hasNextStage?: boolean;
  nextQuestTarget?: NextDailyQuestTarget | null;
  onNextStage: () => void;
  onBackToHub: () => void;
  onRetryMistakes?: () => void;
  onReplayStage?: () => void;
}> = ({
  stage,
  completion,
  mistakeCount = 0,
  hasNextStage = true,
  nextQuestTarget,
  onNextStage,
  onBackToHub,
  onRetryMistakes,
  onReplayStage,
}) => {
  const effectiveHasNext =
    nextQuestTarget !== undefined ? Boolean(nextQuestTarget) : hasNextStage;
  const isCrossTrack = Boolean(nextQuestTarget?.isCrossTrack);
  const nextStage = nextQuestTarget?.stage ?? null;

  const badgeText = !effectiveHasNext
    ? '今日三体系全部通关！'
    : isCrossTrack
      ? `今日【${TRACK_LABELS[stage.track]}】全部通关！`
      : `第 ${stage.orderLabel} 关已通关`;

  const nextButtonText =
    isCrossTrack && nextStage
      ? `继续下一体系（${TRACK_SHORT_LABELS[nextStage.track]}）第 ${nextStage.orderLabel} 关`
      : '进入下一关';

  return (
    <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 text-center">
      <div className="flex flex-col items-center gap-2">
        <div className="inline-flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-semibold tabular-nums">
            {badgeText}
          </span>
          {completion && <QuestStars stars={completion.stars} size="md" />}
        </div>
        <div className="text-base font-bold text-slate-900 dark:text-slate-100">{stage.title}</div>
        {completion && (
          <div className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 px-3 py-1 rounded-xl bg-slate-50 dark:bg-[#1e293b]/70 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            <span>
              正确率 <strong className="text-slate-900 dark:text-slate-100">{completion.accuracy}%</strong>
              （{completion.correctItems}/{completion.totalItems}）
            </span>
            {completion.medianMs != null && (
              <span>
                · 中位反应时{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {(completion.medianMs / 1000).toFixed(2)}s
                </strong>
              </span>
            )}
          </div>
        )}
        {isCrossTrack && nextStage && (
          <p className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">
            下一站：【{TRACK_LABELS[nextStage.track]}】第 {nextStage.orderLabel} 关 · {nextStage.title}
          </p>
        )}
        {!effectiveHasNext && (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            中文、英文、双语今日闯关已全部完成，可在路线页自由加学或巩固
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-center gap-2 pt-1">
        {effectiveHasNext ? (
          <button
            type="button"
            onClick={onNextStage}
            className="touch-btn inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors cursor-pointer"
          >
            {nextButtonText} <ArrowRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onBackToHub}
            className="touch-btn inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> 返回今日闯关
          </button>
        )}

        {mistakeCount > 0 && onRetryMistakes && (
          <button
            type="button"
            onClick={onRetryMistakes}
            className="touch-btn inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-50/80 text-rose-700 border border-rose-200/80 hover:bg-rose-100/80 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/70 dark:hover:bg-rose-950/70 text-xs sm:text-sm font-semibold tabular-nums transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重刷 {mistakeCount} 道错题
          </button>
        )}

        {onReplayStage && (
          <button
            type="button"
            onClick={onReplayStage}
            className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 再刷提分
          </button>
        )}

        {effectiveHasNext && (
          <button
            type="button"
            onClick={onBackToHub}
            className="touch-btn px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#1e293b]/70 border border-slate-200/80 dark:border-slate-800 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            返回今日闯关
          </button>
        )}
      </div>
    </div>
  );
};
