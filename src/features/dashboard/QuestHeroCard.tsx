import React from 'react';
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Play,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import { TrackSegmentedControl } from '../../components/TrackDirectionBar';
import type { DailyQuestNewPlanSummary, DailyQuestStage } from '../../core/dailyQuests';
import { formatPegSequenceNum } from '../../core/pegParser';
import type { TrainLaunchIntent } from '../../stores';
import type { Track } from '../../types/peg';

const TRACK_SHORT_LABELS: Record<Track, string> = {
  zh: '中文',
  en: '英文',
  both: '双语',
};

export interface QuestSummaryStats {
  completedCount: number;
  totalCount: number;
  totalStars: number;
  maxStars: number;
  totalQuestions: number;
  pct: number;
  nextStage: DailyQuestStage | null;
  allDone: boolean;
}

export interface QuestHeroCardProps {
  planDay: number;
  planPhase: string;
  todayReviewCount: number;
  questTrack: Track;
  completedTracks?: Partial<Record<Track, boolean>>;
  onQuestTrackChange: (track: Track) => void;
  questSummary: QuestSummaryStats;
  questTrackProgress: { learned: number; unseen: number };
  newPlanSummary: DailyQuestNewPlanSummary;
  nextCrossTrackStage?: DailyQuestStage | null;
  showRoadmap: boolean;
  onToggleRoadmap: () => void;
  onLaunchQuestStage: (stage: DailyQuestStage) => void;
  onLaunchTrain: (intent: Omit<TrainLaunchIntent, 'nonce'>) => void;
  onOpenHistory: () => void;
}

export const QuestHeroCard: React.FC<QuestHeroCardProps> = ({
  planDay,
  planPhase,
  todayReviewCount,
  questTrack,
  completedTracks,
  onQuestTrackChange,
  questSummary,
  questTrackProgress,
  newPlanSummary,
  nextCrossTrackStage = null,
  showRoadmap,
  onToggleRoadmap,
  onLaunchQuestStage,
  onLaunchTrain,
  onOpenHistory,
}) => {
  const newQuotaLabel = newPlanSummary.isBacklogPaused
    ? '积压保护 · 今日暂缓新学'
    : newPlanSummary.unseenCount === 0
      ? '110 桩已全部点亮'
      : newPlanSummary.isBacklogActive
        ? `积压减负 · 今日新学 ${newPlanSummary.targetNewBudget} 桩`
        : `今日新学 ${Math.min(newPlanSummary.completedNewCount, newPlanSummary.targetNewBudget)}/${newPlanSummary.targetNewBudget} 桩`;
  return (
    <section className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 border-t-2 border-t-indigo-600 dark:border-t-indigo-500 p-5 sm:p-6 space-y-4">
      {/* Row 1: Day badge + today review count + Track selector */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex items-center gap-2.5 flex-wrap">
          <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/70 dark:border-indigo-900/70 text-indigo-700 dark:text-indigo-300 text-xs font-semibold tabular-nums">
            Day {formatPegSequenceNum(planDay, 21)} / 21 · {planPhase}
          </span>
          <button
            type="button"
            onClick={onOpenHistory}
            className="touch-btn text-xs text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 underline decoration-slate-300 dark:decoration-slate-700 underline-offset-2 transition-colors cursor-pointer"
          >
            今日已刷{' '}
            <strong className="text-slate-900 dark:text-slate-100 tabular-nums">
              {todayReviewCount}
            </strong>{' '}
            次 →
          </button>
        </div>

        <TrackSegmentedControl
          value={questTrack}
          onChange={onQuestTrackChange}
          includeBoth
          completedTracks={completedTracks}
          size="sm"
        />
      </div>

      {/* Row 2: Quest progress cockpit */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              今日闯关进度（共 {questSummary.totalCount} 小关 · {questSummary.totalQuestions} 题）
            </div>
            <div className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span>
                已完成 {questSummary.completedCount} / {questSummary.totalCount} 关
              </span>
              <span className="text-sm font-semibold text-amber-600 dark:text-amber-400">
                ★ {questSummary.totalStars} / {questSummary.maxStars}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleRoadmap}
            className="touch-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-[#1e293b]/70 border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
          >
            <CalendarDays className="w-3.5 h-3.5 text-indigo-500" />
            <span>{showRoadmap ? '收起 21 天总表' : '查看 21 天总表'}</span>
            {showRoadmap ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-[#1e293b] border border-slate-200/60 dark:border-slate-800 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              questSummary.allDone ? 'bg-emerald-500' : 'bg-indigo-600 dark:bg-indigo-500'
            }`}
            style={{ width: `${questSummary.pct}%` }}
          />
        </div>
      </div>

      {/* Row 3: Primary CTA & inline learned/unseen pill */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
        {questSummary.nextStage ? (
          <>
            <button
              type="button"
              onClick={() => onLaunchQuestStage(questSummary.nextStage!)}
              className="touch-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 transition-colors cursor-pointer"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>
                {questSummary.completedCount > 0
                  ? '继续下一关：'
                  : `开始第 ${questSummary.nextStage.orderLabel} 关：`}
                {questSummary.nextStage.title}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-[#1e293b]/70 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              <span
                className={
                  newPlanSummary.isBacklogPaused || newPlanSummary.isBacklogActive
                    ? 'font-semibold text-amber-700 dark:text-amber-300'
                    : 'font-semibold text-indigo-600 dark:text-indigo-400'
                }
              >
                {newQuotaLabel}
              </span>
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <span>
                已学 <strong className="text-slate-900 dark:text-slate-100">{questTrackProgress.learned}</strong>/110
              </span>
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <span>
                未学 <strong className="text-slate-900 dark:text-slate-100">{questTrackProgress.unseen}</strong>
              </span>
            </span>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2 w-full">
            <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-900/70 text-emerald-700 dark:text-emerald-300 font-semibold text-sm tabular-nums">
              <Trophy className="w-4 h-4 text-amber-500" />
              {nextCrossTrackStage
                ? `今日【${TRACK_SHORT_LABELS[questTrack]}】全部 ${questSummary.totalCount} 关已通关！`
                : '今日三体系全部通关！'}
            </span>

            {nextCrossTrackStage && (
              <button
                type="button"
                onClick={() => onLaunchQuestStage(nextCrossTrackStage)}
                className="touch-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 transition-colors tabular-nums cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>
                  继续下一体系（{TRACK_SHORT_LABELS[nextCrossTrackStage.track]}）第 {nextCrossTrackStage.orderLabel} 关
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            {questTrackProgress.unseen > 0 && (
              <button
                type="button"
                onClick={() =>
                  onLaunchTrain({
                    subTab: 'flashcard',
                    track: questTrack,
                    direction: 'forward',
                    groupId: 'unseen',
                  })
                }
                className={`touch-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-semibold text-sm transition-colors tabular-nums cursor-pointer ${
                  nextCrossTrackStage
                    ? 'bg-slate-50 dark:bg-[#1e293b]/80 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:border-indigo-400'
                    : 'bg-indigo-600 text-white hover:bg-indigo-700'
                }`}
              >
                <Sparkles className="w-4 h-4" /> 加学新桩（剩 {questTrackProgress.unseen} 个）
              </button>
            )}

            {questTrackProgress.learned > 0 && (
              <button
                type="button"
                onClick={() =>
                  onLaunchTrain({
                    subTab: 'speed',
                    track: questTrack,
                    direction: 'forward',
                    groupId: 'learned',
                  })
                }
                className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#1e293b]/80 border border-slate-200/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-xs sm:text-sm hover:border-indigo-400 transition-colors tabular-nums cursor-pointer"
              >
                <Zap className="w-4 h-4 text-amber-500" /> 已学桩竞速巩固（{questTrackProgress.learned}）
              </button>
            )}

            <button
              type="button"
              onClick={onOpenHistory}
              className="touch-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-semibold text-xs hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
            >
              写今日复盘笔记 →
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
