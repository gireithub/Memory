import React, { useMemo, useState } from 'react';
import { Cloud, Loader2 } from 'lucide-react';
import {
  formatLocalDate,
  getCurrentPlanDay,
  getPlan21Days,
  type CurriculumDay,
} from '../../core/curriculum';
import {
  generateDailyQuestPlan,
  getDailyQuestCycleOrder,
  getValidDailyQuestCompletion,
  isDailyQuestTrackAllDone,
  resolveDefaultDailyQuestTrack,
  type DailyQuestStage,
  type DailyQuestTrackPlan,
} from '../../core/dailyQuests';
import { computeMedian, computePegMastery } from '../../core/fsrsEngine';
import { usePegStore, useProgressStore, useSyncStore, useUiStore } from '../../stores';
import type { Direction, Track } from '../../types/peg';
import { MasteryGateCard } from './MasteryGateCard';
import { QuestBoard } from './QuestBoard';
import { QuestHeroCard } from './QuestHeroCard';
import { RoadmapDrawer } from './RoadmapDrawer';

export const DashboardView: React.FC = () => {
  const pegs = usePegStore((s) => s.pegs);

  const cards = useProgressStore((s) => s.cards);
  const reviewLogs = useProgressStore((s) => s.reviewLogs);
  const cardLogIndex = useProgressStore((s) => s.cardLogIndex);
  const dailyQuests = useProgressStore((s) => s.dailyQuests);
  const pegResetAt = useProgressStore((s) => s.pegResetAt);
  const progressResetAt = useProgressStore((s) => s.progressResetAt);

  const settings = useSyncStore((s) => s.settings);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const localBridgeAvailable = useSyncStore((s) => s.localBridge.available);
  const gistToken = useSyncStore((s) => s.gistConfig.token);
  const syncWithMacICloud = useSyncStore((s) => s.syncWithMacICloud);
  const syncWithGitHubGist = useSyncStore((s) => s.syncWithGitHubGist);

  const selectedQuestTrack = useUiStore((s) => s.selectedQuestTrack);
  const setSelectedQuestTrack = useUiStore((s) => s.setSelectedQuestTrack);
  const launchTrain = useUiStore((s) => s.launchTrain);
  const launchQuestStage = useUiStore((s) => s.launchQuestStage);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const toast = useUiStore((s) => s.toast);

  const [manualInspectTrack, setManualInspectTrack] = useState<Track | null>(null);
  const [inspectDirection, setInspectDirection] = useState<Direction>('forward');
  const [showRoadmap, setShowRoadmap] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const todayStr = formatLocalDate(new Date());
  const planDays = useMemo(() => getPlan21Days(settings.primaryTrack), [settings.primaryTrack]);
  const planDay = getCurrentPlanDay(settings.planStartDate);
  const todayPlan = planDays[planDay - 1] ?? planDays[0];

  // Generate today's complete 10-question-per-stage quest plan for all 3 tracks (O(1) via cardLogIndex)
  const planByTrack = useMemo<Record<Track, DailyQuestTrackPlan>>(() => {
    const build = (track: Track) =>
      generateDailyQuestPlan({
        date: todayStr,
        track,
        pegs,
        cards,
        reviewLogs,
        cardLogIndex,
        settings,
        dailyQuests,
        pegResetAt,
        progressResetAt,
      });
    return {
      zh: build('zh'),
      en: build('en'),
      both: build('both'),
    };
  }, [
    cardLogIndex,
    cards,
    dailyQuests,
    pegResetAt,
    pegs,
    progressResetAt,
    reviewLogs,
    settings,
    todayStr,
  ]);

  const trackAllDone = useMemo<Record<Track, boolean>>(
    () => ({
      zh: isDailyQuestTrackAllDone(
        planByTrack.zh.stages,
        dailyQuests,
        todayStr,
        'zh',
        progressResetAt
      ),
      en: isDailyQuestTrackAllDone(
        planByTrack.en.stages,
        dailyQuests,
        todayStr,
        'en',
        progressResetAt
      ),
      both: isDailyQuestTrackAllDone(
        planByTrack.both.stages,
        dailyQuests,
        todayStr,
        'both',
        progressResetAt
      ),
    }),
    [dailyQuests, planByTrack, progressResetAt, todayStr]
  );

  const recommendedQuestTrack = useMemo(
    () => resolveDefaultDailyQuestTrack(settings.primaryTrack, trackAllDone),
    [settings.primaryTrack, trackAllDone]
  );

  const questTrack: Track = selectedQuestTrack ?? recommendedQuestTrack;
  const inspectTrack: Track = manualInspectTrack ?? questTrack;
  const activeTrackPlan = planByTrack[questTrack];
  const todayStages = activeTrackPlan.stages;

  const nextCrossTrackStage = useMemo<DailyQuestStage | null>(() => {
    const otherTracks = getDailyQuestCycleOrder(settings.primaryTrack, questTrack);
    for (const nextTrack of otherTracks) {
      const candidate = planByTrack[nextTrack].stages.find(
        (s) => !getValidDailyQuestCompletion(dailyQuests, todayStr, nextTrack, s.id, progressResetAt)
      );
      if (candidate) return candidate;
    }
    return null;
  }, [dailyQuests, planByTrack, progressResetAt, questTrack, settings.primaryTrack, todayStr]);

  // Learned / unseen counts for the active questTrack using O(1) logIndex lookup
  const questTrackProgress = useMemo(() => {
    const now = Date.now();
    let learned = 0;
    let unseen = 0;
    for (const p of pegs) {
      const m = computePegMastery(
        p.num,
        questTrack,
        'forward',
        cards,
        reviewLogs,
        settings.targetResponseMs,
        now,
        p.flaggedWeakTracks[questTrack],
        pegResetAt,
        cardLogIndex,
        progressResetAt,
        settings.targetRetention
      );
      if (m.reps > 0) learned += 1;
      else unseen += 1;
    }
    return { learned, unseen };
  }, [
    cardLogIndex,
    cards,
    pegResetAt,
    pegs,
    progressResetAt,
    questTrack,
    reviewLogs,
    settings.targetResponseMs,
    settings.targetRetention,
  ]);

  const questSummary = useMemo(() => {
    let completedCount = 0;
    let totalStars = 0;
    let nextStage: DailyQuestStage | null = null;

    for (const s of todayStages) {
      const done = getValidDailyQuestCompletion(
        dailyQuests,
        todayStr,
        questTrack,
        s.id,
        progressResetAt
      );
      if (done) {
        completedCount += 1;
        totalStars += done.stars;
      } else if (!nextStage) {
        nextStage = s;
      }
    }

    const totalQuestions = todayStages.reduce((acc, s) => acc + s.questionCount, 0);
    const pct =
      todayStages.length > 0 ? Math.round((completedCount / todayStages.length) * 100) : 0;

    return {
      completedCount,
      totalCount: todayStages.length,
      totalStars,
      maxStars: todayStages.length * 3,
      totalQuestions,
      pct,
      nextStage,
      allDone: todayStages.length > 0 && completedCount === todayStages.length,
    };
  }, [dailyQuests, progressResetAt, questTrack, todayStages, todayStr]);

  const stats = useMemo(() => {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayCutoff = Math.max(startOfToday.getTime(), progressResetAt);
    const todayReviewCount = reviewLogs.filter(
      (l) => !l.isContextFeedback && l.ts >= todayCutoff
    ).length;

    const metrics = pegs.map((p) =>
      computePegMastery(
        p.num,
        inspectTrack,
        inspectDirection,
        cards,
        reviewLogs,
        settings.targetResponseMs,
        now,
        p.flaggedWeakTracks[inspectTrack],
        pegResetAt,
        cardLogIndex,
        progressResetAt,
        settings.targetRetention
      )
    );

    const learned = metrics.filter((m) => m.reps > 0);
    const reflexCount = metrics.filter((m) => m.status === 'reflex').length;
    const weakOrSlow = metrics.filter((m) => m.status === 'weak' || m.status === 'slow');
    const medians = learned.map((m) => m.medianMs).filter((v): v is number => v !== null);
    const overallMedianMs = computeMedian(medians);

    const trackLogs = reviewLogs.filter(
      (l) =>
        !l.isContextFeedback &&
        !l.isRetry &&
        l.track === inspectTrack &&
        l.direction === inspectDirection &&
        (progressResetAt <= 0 || l.ts >= progressResetAt)
    );
    const recentTrackLogs = trackLogs.slice(-200);
    const accuracy =
      recentTrackLogs.length > 0
        ? Math.round(
            (recentTrackLogs.filter((l) => l.rating >= 2).length / recentTrackLogs.length) * 100
          )
        : null;

    const passedGate =
      learned.length >= 110 &&
      accuracy !== null &&
      accuracy >= 95 &&
      overallMedianMs !== null &&
      overallMedianMs <= settings.targetResponseMs;

    return {
      todayReviewCount,
      learnedCount: learned.length,
      reflexCount,
      weakSlowNums: weakOrSlow.map((m) => m.num),
      overallMedianMs,
      accuracy,
      passedGate,
    };
  }, [
    cardLogIndex,
    cards,
    inspectDirection,
    inspectTrack,
    pegResetAt,
    pegs,
    progressResetAt,
    reviewLogs,
    settings.targetResponseMs,
    settings.targetRetention,
  ]);

  const handleQuickSync = async () => {
    if (gistToken.trim()) {
      setSyncing(true);
      try {
        await syncWithGitHubGist({ silent: false, reason: 'manual' });
        if (localBridgeAvailable) {
          await syncWithMacICloud();
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : '同步失败', 'error');
      } finally {
        setSyncing(false);
      }
      return;
    }
    if (!localBridgeAvailable) {
      setActiveTab('settings');
      return;
    }
    setSyncing(true);
    try {
      await syncWithMacICloud();
    } catch (err) {
      toast(err instanceof Error ? err.message : '同步失败', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleQuestTrackChange = (nextTrack: Track) => {
    setSelectedQuestTrack(nextTrack);
    setManualInspectTrack(nextTrack);
  };

  const secondaryTrack: Track = settings.primaryTrack === 'zh' ? 'en' : 'zh';

  const handleSelectPlanDay = (item: CurriculumDay) => {
    launchTrain({
      subTab: item.focusMode,
      track: item.useSecondaryTrack ? secondaryTrack : settings.primaryTrack,
      direction: item.direction,
      groupId: item.targetGroupId ?? 'smart',
    });
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Header & Quick Sync Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            每日闯关任务
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            每小关约 10 题 · 按体系与掌握进度智能编排 · 约 1～2 分钟一关轻松刷完
          </p>
        </div>

        <button
          type="button"
          disabled={syncing}
          onClick={() => void handleQuickSync()}
          className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-400 disabled:opacity-60 transition-colors cursor-pointer"
        >
          {syncing ? (
            <Loader2 className="w-3.5 h-3.5 text-indigo-500 animate-spin" />
          ) : (
            <Cloud className="w-3.5 h-3.5 text-sky-500" />
          )}
          <span>
            {syncing
              ? '正在同步…'
              : gistToken.trim()
                ? '立即云同步 Gist'
                : localBridgeAvailable
                  ? 'Mac 立即保存 sync.json'
                  : lastSyncedAt
                    ? `上次同步 ${new Date(lastSyncedAt).toLocaleDateString()}`
                    : '配置跨端同步'}
          </span>
        </button>
      </div>

      {/* Focus Cockpit Hero Card */}
      <QuestHeroCard
        planDay={todayPlan.day}
        planPhase={todayPlan.phase}
        todayReviewCount={stats.todayReviewCount}
        questTrack={questTrack}
        completedTracks={trackAllDone}
        onQuestTrackChange={handleQuestTrackChange}
        questSummary={questSummary}
        questTrackProgress={questTrackProgress}
        newPlanSummary={activeTrackPlan.summary}
        nextCrossTrackStage={nextCrossTrackStage}
        showRoadmap={showRoadmap}
        onToggleRoadmap={() => setShowRoadmap((v) => !v)}
        onLaunchQuestStage={launchQuestStage}
        onLaunchTrain={launchTrain}
        onOpenHistory={() => setActiveTab('history')}
      />

      {/* Collapsible 21-Day Roadmap */}
      {showRoadmap && (
        <RoadmapDrawer planDay={planDay} planDays={planDays} onSelectDay={handleSelectPlanDay} />
      )}

      {/* Daily 10-Question Quest Board */}
      <QuestBoard
        todayStages={todayStages}
        todayStr={todayStr}
        questTrack={questTrack}
        dailyQuests={dailyQuests}
        progressResetAt={progressResetAt}
        nextStageId={questSummary.nextStage?.id ?? null}
        learnedCount={activeTrackPlan.summary.learnedCount}
        onLaunchStage={launchQuestStage}
      />

      {/* Mastery Gatekeeper Card */}
      <MasteryGateCard
        inspectTrack={inspectTrack}
        onInspectTrackChange={setManualInspectTrack}
        inspectDirection={inspectDirection}
        onInspectDirectionChange={setInspectDirection}
        targetResponseMs={settings.targetResponseMs}
        stats={stats}
        onBombardWeak={() =>
          launchTrain({
            subTab: 'speed',
            track: inspectTrack,
            direction: inspectDirection,
            specificNums: stats.weakSlowNums,
          })
        }
      />
    </div>
  );
};
