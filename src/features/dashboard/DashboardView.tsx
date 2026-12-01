import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Brain,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Cloud,
  Flame,
  Hash,
  Zap,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getCurrentPlanDay, PLAN_21_DAYS } from '../../core/curriculum';
import { computeMedian, computePegMastery } from '../../core/fsrsEngine';
import type { Track } from '../../types/peg';

export const DashboardView: React.FC = () => {
  const {
    pegs,
    cards,
    reviewLogs,
    settings,
    lastSyncedAt,
    localBridge,
    launchTrain,
    setActiveTab,
    syncWithMacICloud,
    toast,
  } = useApp();

  const [inspectTrack, setInspectTrack] = useState<'zh' | 'en'>(settings.primaryTrack);
  const [showRoadmap, setShowRoadmap] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const planDay = getCurrentPlanDay(settings.planStartDate);
  const todayPlan = PLAN_21_DAYS[planDay - 1] ?? PLAN_21_DAYS[0];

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
        p.flaggedWeak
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
  }, [cards, inspectTrack, pegs, reviewLogs, settings.targetResponseMs]);

  const handleQuickSync = async () => {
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
  const todayTargetTrack: Track = todayPlan.useSecondaryTrack
    ? secondaryTrack
    : settings.primaryTrack;

  return (
    <div className="space-y-4">
      {/* Top welcome & sync pill */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">数字桩 21 天记忆路线</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            110 个数字 × 2 套编码（中文 + 英文 Major System）· 纯翻面条件反射训练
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
            ? '正在同步 iCloud…'
            : localBridge.available
              ? 'Mac 一键同步 iCloud'
              : lastSyncedAt
                ? `上次同步 ${new Date(lastSyncedAt).toLocaleDateString()}`
                : '配置 iCloud 同步'}
        </button>
      </div>

      {/* Today's 21-day Plan Hero Card */}
      <div className="rounded-3xl bg-gradient-to-br from-indigo-600 via-indigo-600 to-sky-600 text-white p-5 sm:p-6 shadow-md space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-white/20 text-xs font-bold">
              Day {todayPlan.day} / 21 · {todayPlan.phase}
            </span>
            <span className="text-xs text-white/80">
              今日已刷 <strong className="text-white tabular-nums">{stats.todayReviewCount}</strong> 次
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowRoadmap((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-white/90 hover:text-white cursor-pointer"
          >
            <CalendarDays className="w-3.5 h-3.5" />
            {showRoadmap ? '收起完整 21 天表' : '查看 21 天全表'}
            {showRoadmap ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div>
          <h3 className="text-lg sm:text-xl font-bold">{todayPlan.title}</h3>
          <p className="text-sm text-white/85 mt-1">{todayPlan.summary}</p>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() =>
              launchTrain({
                subTab: todayPlan.focusMode,
                track: todayTargetTrack,
                direction: todayPlan.direction,
                groupId: todayPlan.targetGroupId ?? 'smart',
              })
            }
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-white text-indigo-700 font-bold text-sm shadow-xs hover:bg-indigo-50 transition cursor-pointer"
          >
            开始今日主线任务 <ArrowRight className="w-4 h-4" />
          </button>

          {stats.dueCount > 0 && (
            <button
              type="button"
              onClick={() =>
                launchTrain({
                  subTab: 'flashcard',
                  track: inspectTrack,
                  direction: 'forward',
                  groupId: 'smart',
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white font-semibold text-sm transition cursor-pointer"
            >
              清空到期复习 ({stats.dueCount})
            </button>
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
                    <div className="text-xs text-slate-500 truncate">{item.phase} · {item.summary}</div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </div>
            );
          })}
        </div>
      )}

      {/* Mastery Gatekeeper Card */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className={`w-5 h-5 ${stats.passedGate ? 'text-emerald-500' : 'text-indigo-500'}`} />
            <h3 className="font-bold text-base">
              通关标准进度（110 桩 · ≥95% · ≤{(settings.targetResponseMs / 1000).toFixed(1)}s）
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
              英文 Major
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

      {/* 4-Stage Quick Launchers */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          {
            subTab: 'warmup' as const,
            title: '① 规则热身',
            desc: 'Major 辅音快闪',
            icon: BookOpen,
            color: 'text-sky-600 bg-sky-50 dark:bg-sky-950/60 dark:text-sky-400',
          },
          {
            subTab: 'flashcard' as const,
            title: '② FSRS 闪卡',
            desc: '分组建桩与复习',
            icon: Brain,
            color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 dark:text-indigo-400',
          },
          {
            subTab: 'speed' as const,
            title: '③ 反射竞速',
            desc: '1.5s 极速体检',
            icon: Zap,
            color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/60 dark:text-amber-400',
          },
          {
            subTab: 'practice' as const,
            title: '④ 数字串实战',
            desc: '长数字 & π 编故事',
            icon: Hash,
            color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-400',
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.subTab}
              type="button"
              onClick={() =>
                launchTrain({
                  subTab: card.subTab,
                  track: inspectTrack,
                  direction: 'forward',
                })
              }
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 text-left hover:border-indigo-400 dark:hover:border-indigo-600 transition cursor-pointer group"
            >
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${card.color}`}>
                <Icon className="w-5 h-5" />
              </div>
              <div className="font-bold text-sm group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                {card.title}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">{card.desc}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
