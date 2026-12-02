import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Brain,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Flame,
  Hash,
  Play,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import { QuestStars } from '../../components/QuestStageChrome';
import { useApp } from '../../context/AppContext';
import { formatLocalDate, getCurrentPlanDay, PLAN_21_DAYS } from '../../core/curriculum';
import {
  generateDailyQuests,
  makeDailyQuestKey,
  type DailyQuestStage,
} from '../../core/dailyQuests';
import { computeMedian, computePegMastery } from '../../core/fsrsEngine';
import type { DrillMode, Track } from '../../types/peg';

const CATEGORY_META: readonly {
  id: DrillMode;
  label: string;
  badgeCls: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: 'warmup',
    label: '① 规则热身',
    badgeCls: 'text-sky-600 bg-sky-50 dark:bg-sky-950/60 dark:text-sky-400',
    icon: BookOpen,
  },
  {
    id: 'flashcard',
    label: '② FSRS 闪卡',
    badgeCls: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 dark:text-indigo-400',
    icon: Brain,
  },
  {
    id: 'speed',
    label: '③ 反射竞速',
    badgeCls: 'text-amber-600 bg-amber-50 dark:bg-amber-950/60 dark:text-amber-400',
    icon: Zap,
  },
  {
    id: 'practice',
    label: '④ 数字串实战',
    badgeCls: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-400',
    icon: Hash,
  },
];

export const DashboardView: React.FC = () => {
  const {
    pegs,
    cards,
    reviewLogs,
    dailyQuests,
    pegResetAt,
    settings,
    lastSyncedAt,
    localBridge,
    gistConfig,
    launchTrain,
    launchQuestStage,
    setActiveTab,
    syncWithMacICloud,
    syncWithGitHubGist,
    toast,
  } = useApp();

  const [questTrack, setQuestTrack] = useState<Track>(settings.primaryTrack);
  const [inspectTrack, setInspectTrack] = useState<'zh' | 'en'>(settings.primaryTrack);
  const [showRoadmap, setShowRoadmap] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // Manual expand/collapse overrides keyed by `${questTrack}:${cat.id}:${isAllDone}`
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, boolean>>({});

  const todayStr = formatLocalDate(new Date());
  const planDay = getCurrentPlanDay(settings.planStartDate);
  const todayPlan = PLAN_21_DAYS[planDay - 1] ?? PLAN_21_DAYS[0];

  // Generate today's complete 10-question-per-stage quest list
  const todayStages = useMemo(
    () =>
      generateDailyQuests({
        date: todayStr,
        track: questTrack,
        pegs,
        cards,
        reviewLogs,
        settings,
        dailyQuests,
        pegResetAt,
      }),
    [cards, dailyQuests, pegResetAt, pegs, questTrack, reviewLogs, settings, todayStr]
  );

  // Learned / unseen counts for the active questTrack (so after clearing quests, user can immediately learn new pegs)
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
        pegResetAt
      );
      if (m.reps > 0) learned += 1;
      else unseen += 1;
    }
    return { learned, unseen };
  }, [cards, pegResetAt, pegs, questTrack, reviewLogs, settings.targetResponseMs]);

  const questSummary = useMemo(() => {
    let completedCount = 0;
    let totalStars = 0;
    let nextStage: DailyQuestStage | null = null;

    for (const s of todayStages) {
      const done = dailyQuests[makeDailyQuestKey(todayStr, questTrack, s.id)];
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
  }, [dailyQuests, questTrack, todayStages, todayStr]);

  const stats = useMemo(() => {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayLogs = reviewLogs.filter((l) => l.ts >= startOfToday.getTime());

    const metrics = pegs.map((p) =>
      computePegMastery(
        p.num,
        inspectTrack,
        'forward',
        cards,
        reviewLogs,
        settings.targetResponseMs,
        now,
        p.flaggedWeakTracks[inspectTrack],
        pegResetAt
      )
    );

    const learned = metrics.filter((m) => m.reps > 0);
    const dueCount = metrics.filter((m) => m.isDue).length;
    const reflexCount = metrics.filter((m) => m.status === 'reflex').length;
    const weakOrSlow = metrics.filter((m) => m.status === 'weak' || m.status === 'slow');
    const medians = learned.map((m) => m.medianMs).filter((v): v is number => v !== null);
    const overallMedianMs = computeMedian(medians);

    const trackLogs = reviewLogs.filter(
      (l) => l.track === inspectTrack && l.direction === 'forward'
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
      todayReviewCount: todayLogs.length,
      learnedCount: learned.length,
      dueCount,
      reflexCount,
      weakSlowNums: weakOrSlow.map((m) => m.num),
      overallMedianMs,
      accuracy,
      passedGate,
    };
  }, [cards, inspectTrack, pegResetAt, pegs, reviewLogs, settings.targetResponseMs]);

  const handleQuickSync = async () => {
    if (gistConfig.token.trim()) {
      setSyncing(true);
      try {
        await syncWithGitHubGist({ silent: false, reason: 'manual' });
        if (localBridge.available) {
          await syncWithMacICloud();
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : '同步失败', 'error');
      } finally {
        setSyncing(false);
      }
      return;
    }
    if (!localBridge.available) {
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

  const secondaryTrack: Track = settings.primaryTrack === 'zh' ? 'en' : 'zh';

  return (
    <div className="space-y-5">
      {/* Top welcome & sync pill */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">每日闯关任务</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            每小关 10 题 · 热身 / 闪卡 / 竞速 / 实战全覆盖 · 约 1～2 分钟一关轻松刷完
          </p>
        </div>

        <button
          type="button"
          disabled={syncing}
          onClick={handleQuickSync}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 transition cursor-pointer"
        >
          <Cloud className="w-3.5 h-3.5 text-sky-500" />
          {syncing
            ? '正在同步…'
            : gistConfig.token.trim()
              ? '立即云同步 Gist'
              : localBridge.available
                ? 'Mac 立即同步 iCloud'
                : lastSyncedAt
                  ? `上次同步 ${new Date(lastSyncedAt).toLocaleDateString()}`
                  : '配置跨端同步'}
        </button>
      </div>

      {/* Daily Quest Hero Card */}
      <div className="rounded-3xl bg-gradient-to-br from-indigo-600 via-indigo-600 to-sky-600 text-white p-5 sm:p-6 shadow-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-1 rounded-full bg-white/20 text-xs font-bold">
              Day {todayPlan.day} / 21 · {todayPlan.phase}
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className="text-xs text-white/85 hover:text-white underline decoration-white/40 underline-offset-2 cursor-pointer"
            >
              今日已刷 <strong className="text-white tabular-nums">{stats.todayReviewCount}</strong> 次 →
            </button>
          </div>

          {/* Track Switcher */}
          <div className="inline-flex rounded-xl bg-black/20 p-0.5 text-xs">
            {[
              { id: 'zh', label: '中文桩' },
              { id: 'en', label: 'Major System' },
              { id: 'both', label: '双语' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  const nextTrack = t.id as Track;
                  setQuestTrack(nextTrack);
                  if (nextTrack === 'zh' || nextTrack === 'en') {
                    setInspectTrack(nextTrack);
                  }
                }}
                className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  questTrack === t.id
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Quest Progress Summary */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <div className="text-xs text-white/80">
                今日进度（共 {questSummary.totalCount} 小关 · {questSummary.totalQuestions} 题）
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-0.5 tabular-nums">
                已完成 {questSummary.completedCount} / {questSummary.totalCount} 关
                <span className="text-sm font-semibold text-white/80 ml-2">
                  ★ {questSummary.totalStars} / {questSummary.maxStars}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowRoadmap((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-white/90 hover:text-white cursor-pointer"
            >
              <CalendarDays className="w-3.5 h-3.5" />
              {showRoadmap ? '收起 21 天总表' : '查看 21 天总表'}
              {showRoadmap ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="h-2.5 w-full rounded-full bg-white/20 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-300 transition-all duration-300"
              style={{ width: `${questSummary.pct}%` }}
            />
          </div>
        </div>

        {/* Primary Action CTA */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {questSummary.nextStage ? (
            <>
              <button
                type="button"
                onClick={() => launchQuestStage(questSummary.nextStage!)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-white text-indigo-700 font-bold text-sm shadow-xs hover:bg-indigo-50 transition cursor-pointer"
              >
                <Play className="w-4 h-4 fill-indigo-700" />
                {questSummary.completedCount > 0 ? '继续下一关：' : '开始第 1 关：'}
                {questSummary.nextStage.title}
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-xs text-white/80 ml-1 tabular-nums">
                已学 {questTrackProgress.learned}/110 · 未学 {questTrackProgress.unseen}
              </span>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-emerald-400/25 border border-emerald-300/40 text-white font-bold text-sm">
                <Trophy className="w-4 h-4 text-amber-300" />
                今日全部 {questSummary.totalCount} 关已通关！
              </span>
              {questTrackProgress.unseen > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    launchTrain({
                      subTab: 'flashcard',
                      track: questTrack,
                      direction: 'forward',
                      groupId: 'unseen',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-white text-indigo-700 font-bold text-sm hover:bg-indigo-50 shadow-xs cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" /> 加学新桩（剩 {questTrackProgress.unseen} 个）
                </button>
              )}
              {questTrackProgress.learned > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    launchTrain({
                      subTab: 'speed',
                      track: questTrack,
                      direction: 'forward',
                      groupId: 'learned',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-white/15 border border-white/30 text-white font-bold text-sm hover:bg-white/25 cursor-pointer"
                >
                  <Zap className="w-4 h-4" /> 已学桩竞速巩固（{questTrackProgress.learned}）
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-white/15 border border-white/25 text-white font-semibold text-xs hover:bg-white/25 cursor-pointer"
              >
                写今日复盘笔记 →
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Collapsible 21-Day Roadmap */}
      {showRoadmap && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2 max-h-80 overflow-y-auto">
          {PLAN_21_DAYS.map((item) => {
            const isToday = item.day === planDay;
            const isPast = item.day < planDay;
            return (
              <div
                key={item.day}
                onClick={() =>
                  launchTrain({
                    subTab: item.focusMode,
                    track: item.useSecondaryTrack ? secondaryTrack : settings.primaryTrack,
                    direction: item.direction,
                    groupId: item.targetGroupId ?? 'smart',
                  })
                }
                className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm cursor-pointer transition ${
                  isToday
                    ? 'bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-12 shrink-0 text-center font-mono text-xs font-bold py-1 rounded-lg ${
                      isToday
                        ? 'bg-indigo-600 text-white'
                        : isPast
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    D{item.day}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{item.title}</div>
                    <div className="text-xs text-slate-500 truncate">
                      {item.phase} · {item.summary}
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </div>
            );
          })}
        </div>
      )}

      {/* All 4 Categories Daily 10-Question Quest Board (auto-collapse all-done categories) */}
      <div className="space-y-3.5">
        {CATEGORY_META.map((cat) => {
          const catStages = todayStages.filter((s) => s.category === cat.id);
          if (catStages.length === 0) return null;
          const Icon = cat.icon;
          const catDone = catStages.filter((s) =>
            Boolean(dailyQuests[makeDailyQuestKey(todayStr, questTrack, s.id)])
          ).length;
          const catStars = catStages.reduce((acc, s) => {
            const done = dailyQuests[makeDailyQuestKey(todayStr, questTrack, s.id)];
            return acc + (done ? done.stars : 0);
          }, 0);
          const isAllDone = catDone === catStages.length;
          const collapseKey = `${questTrack}:${cat.id}:${isAllDone ? 'done' : 'open'}`;
          const isExpanded = categoryOverrides[collapseKey] ?? !isAllDone;

          return (
            <section
              key={cat.id}
              className={`rounded-3xl bg-white dark:bg-slate-900 border transition ${
                isAllDone
                  ? 'border-emerald-200/80 dark:border-emerald-900/60'
                  : 'border-slate-200 dark:border-slate-800'
              } overflow-hidden`}
            >
              <button
                type="button"
                onClick={() =>
                  setCategoryOverrides((prev) => ({ ...prev, [collapseKey]: !isExpanded }))
                }
                className="w-full px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${cat.badgeCls}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm sm:text-base truncate">{cat.label}</h3>
                    {isAllDone && !isExpanded && (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                        已全部完成 · ★ {catStars}/{catStages.length * 3} · 点击展开可重刷
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold ${
                      isAllDone
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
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
                <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {catStages.map((stage) => {
                    const done = dailyQuests[makeDailyQuestKey(todayStr, questTrack, stage.id)];
                    const isNext = questSummary.nextStage?.id === stage.id;

                    return (
                      <button
                        key={stage.id}
                        type="button"
                        onClick={() => launchQuestStage(stage)}
                        className={`group text-left rounded-2xl border p-3.5 transition cursor-pointer flex flex-col justify-between gap-2.5 ${
                          done
                            ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-900/70 hover:border-emerald-400'
                            : isNext
                              ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-600 ring-1 ring-indigo-300 dark:ring-indigo-800'
                              : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-800 hover:border-indigo-400'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] font-bold ${
                                done
                                  ? 'bg-emerald-600 text-white'
                                  : isNext
                                    ? 'bg-indigo-600 text-white'
                                    : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {done && <CheckCircle2 className="w-3 h-3" />}
                              第 {stage.order} 关{isNext ? ' · 推荐下一关' : ''}
                            </span>
                            <span className="font-mono text-[11px] font-semibold text-slate-500">
                              {stage.questionCount} 题
                            </span>
                          </div>
                          <div className="font-bold text-sm text-slate-900 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                            {stage.title}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                            {stage.subtitle}
                          </p>
                        </div>

                        <div className="flex items-center justify-between pt-1 border-t border-slate-200/60 dark:border-slate-800/80 text-xs">
                          {done ? (
                            <>
                              <div className="flex items-center gap-1.5">
                                <QuestStars stars={done.stars} />
                                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                  {done.accuracy}%
                                </span>
                                {done.medianMs != null && (
                                  <span className="font-mono text-[11px] text-slate-400">
                                    {(done.medianMs / 1000).toFixed(2)}s
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] font-semibold text-slate-400 group-hover:text-indigo-600">
                                再刷 →
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="text-[11px] text-slate-400">
                                {isNext ? '点击立即开刷' : '随时可挑战'}
                              </span>
                              <span className="inline-flex items-center gap-0.5 font-bold text-indigo-600 dark:text-indigo-400">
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
      </div>

      {/* Mastery Gatekeeper Card */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className={`w-5 h-5 ${stats.passedGate ? 'text-emerald-500' : 'text-indigo-500'}`} />
            <h3 className="font-bold text-base">
              110 桩通关标准（≥95% · ≤{(settings.targetResponseMs / 1000).toFixed(1)}s）
            </h3>
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setInspectTrack('zh')}
              className={`px-3 py-1 rounded-lg font-semibold cursor-pointer ${
                inspectTrack === 'zh'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              中文桩
            </button>
            <button
              type="button"
              onClick={() => setInspectTrack('en')}
              className={`px-3 py-1 rounded-lg font-semibold cursor-pointer ${
                inspectTrack === 'en'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Major System
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5">
            <div className="text-xs text-slate-500">已点亮数字桩</div>
            <div className="text-2xl font-mono font-extrabold mt-1 tabular-nums">
              {stats.learnedCount}
              <span className="text-sm font-normal text-slate-400"> / 110</span>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5">
            <div className="text-xs text-slate-500">条件反射绿灯</div>
            <div className="text-2xl font-mono font-extrabold mt-1 text-emerald-600 dark:text-emerald-400 tabular-nums">
              {stats.reflexCount}
              <span className="text-sm font-normal text-slate-400"> / 110</span>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5">
            <div className="text-xs text-slate-500">近期正确率</div>
            <div className="text-2xl font-mono font-extrabold mt-1 text-indigo-600 dark:text-indigo-400 tabular-nums">
              {stats.accuracy !== null ? `${stats.accuracy}%` : '--'}
            </div>
          </div>

          <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5">
            <div className="text-xs text-slate-500">中位反应时</div>
            <div
              className={`text-2xl font-mono font-extrabold mt-1 tabular-nums ${
                stats.overallMedianMs !== null && stats.overallMedianMs <= settings.targetResponseMs
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {stats.overallMedianMs !== null ? `${(stats.overallMedianMs / 1000).toFixed(2)}s` : '--'}
            </div>
          </div>
        </div>

        {stats.weakSlowNums.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200/70 dark:border-rose-900 px-4 py-3">
            <div className="flex items-center gap-2 text-sm text-rose-800 dark:text-rose-200">
              <Flame className="w-4 h-4 text-rose-500 shrink-0" />
              <span>
                发现 <strong>{stats.weakSlowNums.length}</strong> 个红/橙慢桩或弱桩，优先消灭它们提速最快！
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                launchTrain({
                  subTab: 'speed',
                  track: inspectTrack,
                  direction: 'forward',
                  specificNums: stats.weakSlowNums,
                })
              }
              className="px-3.5 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 cursor-pointer"
            >
              专项轰炸 →
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
