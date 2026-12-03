import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  Hash,
  NotebookPen,
  Sparkles,
  Target,
  Zap,
} from 'lucide-react';
import { formatLocalDate } from '../../core/curriculum';
import { computeMedian, computePegMastery, getPegResetTimestamp } from '../../core/fsrsEngine';
import {
  buildCalendarHeatmap,
  buildDailyHistory,
  computeStreakStats,
  estimateStudyDurationMs,
  formatDurationShort,
  type DayStudySummary,
} from '../../core/studyHistory';
import { usePegStore, useProgressStore, useSyncStore, useUiStore } from '../../stores';
import type { DrillMode, RatingLevel, Track } from '../../types/peg';
import { ActivityCalendar } from './ActivityCalendar';
import { DailyNoteEditor } from './DailyNoteEditor';
import { MistakeBooksPanel } from './MistakeBooksPanel';

type TrackFilter = 'all' | Track;
type ModeFilter = 'all' | DrillMode;

const RATING_LABELS: Record<RatingLevel, { text: string; cls: string }> = {
  1: { text: '忘了', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300' },
  2: { text: '卡顿', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300' },
  3: { text: '想起', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300' },
  4: { text: '秒出', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300' },
};

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

const MODE_LABELS: Record<DrillMode, string> = {
  flashcard: '闪卡',
  speed: '竞速',
  warmup: '热身',
  practice: '实战',
};

function formatClock(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatDayHeading(dateStr: string, todayStr: string): string {
  if (dateStr === todayStr) return `${dateStr} · 今天`;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dt.getDay()];
  return `${dateStr} · ${weekday}`;
}

export const HistoryView: React.FC = () => {
  const pegs = usePegStore((s) => s.pegs);
  const pegMap = usePegStore((s) => s.pegMap);

  const cards = useProgressStore((s) => s.cards);
  const cardLogIndex = useProgressStore((s) => s.cardLogIndex);
  const rawReviewLogs = useProgressStore((s) => s.reviewLogs);
  const rawStudySessions = useProgressStore((s) => s.studySessions);
  const dailyNotes = useProgressStore((s) => s.dailyNotes);
  const pegResetAt = useProgressStore((s) => s.pegResetAt);
  const progressResetAt = useProgressStore((s) => s.progressResetAt);
  const saveDailyStudyNote = useProgressStore((s) => s.saveDailyStudyNote);

  const targetResponseMs = useSyncStore((s) => s.settings.targetResponseMs);
  const targetRetention = useSyncStore((s) => s.settings.targetRetention);

  const setEditingPegNum = useUiStore((s) => s.setEditingPegNum);
  const launchTrain = useUiStore((s) => s.launchTrain);

  const todayStr = formatLocalDate(new Date());

  const [trackFilter, setTrackFilter] = useState<TrackFilter>('all');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [mistakesOnly, setMistakesOnly] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>(() => ({
    [todayStr]: true,
  }));

  // Respect global progressResetAt watermark and exclude silent context-only feedback logs
  const reviewLogs = useMemo(
    () =>
      rawReviewLogs.filter(
        (l) => !l.isContextFeedback && (progressResetAt <= 0 || l.ts >= progressResetAt)
      ),
    [progressResetAt, rawReviewLogs]
  );

  const studySessions = useMemo(
    () =>
      progressResetAt > 0
        ? rawStudySessions.filter((s) => s.ts >= progressResetAt)
        : rawStudySessions,
    [progressResetAt, rawStudySessions]
  );

  const allDays = useMemo(
    () => buildDailyHistory(reviewLogs, studySessions, dailyNotes),
    [dailyNotes, reviewLogs, studySessions]
  );

  const dayMap = useMemo(() => new Map(allDays.map((d) => [d.date, d])), [allDays]);

  const activeDates = useMemo(
    () => allDays.filter((d) => d.totalActivity > 0).map((d) => d.date),
    [allDays]
  );

  const streak = useMemo(() => computeStreakStats(activeDates, todayStr), [activeDates, todayStr]);

  const calendarCells = useMemo(() => buildCalendarHeatmap(dayMap, 91), [dayMap]);

  const overallStats = useMemo(() => {
    const primaryLogs = reviewLogs.filter((l) => !l.isRetry);
    const totalReviews = reviewLogs.length;
    const passed = primaryLogs.filter((l) => l.rating >= 2).length;
    const accuracy = primaryLogs.length > 0 ? Math.round((passed / primaryLogs.length) * 100) : null;
    const validTimes = primaryLogs.filter((l) => l.responseMs <= 15_000).map((l) => l.responseMs);
    const medianMs = computeMedian(
      validTimes.length > 0 ? validTimes : reviewLogs.map((l) => l.responseMs)
    );
    const durationMs = estimateStudyDurationMs(reviewLogs, studySessions);
    return {
      totalReviews,
      totalSessions: studySessions.length,
      accuracy,
      medianMs,
      durationMs,
    };
  }, [reviewLogs, studySessions]);

  // Independent mistake buckets + leech sets per track
  const { mistakesByTrack, leechesByTrack } = useMemo(() => {
    const now = Date.now();
    const sets: Record<Track, Set<string>> = {
      zh: new Set<string>(),
      en: new Set<string>(),
      both: new Set<string>(),
    };
    const leeches: Record<Track, Set<string>> = {
      zh: new Set<string>(),
      en: new Set<string>(),
      both: new Set<string>(),
    };
    for (const peg of pegs) {
      for (const t of ['zh', 'en', 'both'] as const) {
        if (peg.flaggedWeakTracks[t]) sets[t].add(peg.num);
        const fM = computePegMastery(
          peg.num,
          t,
          'forward',
          cards,
          rawReviewLogs,
          targetResponseMs,
          now,
          peg.flaggedWeakTracks[t],
          pegResetAt,
          cardLogIndex,
          progressResetAt,
          targetRetention
        );
        const rM = computePegMastery(
          peg.num,
          t,
          'reverse',
          cards,
          rawReviewLogs,
          targetResponseMs,
          now,
          peg.flaggedWeakTracks[t],
          pegResetAt,
          cardLogIndex,
          progressResetAt,
          targetRetention
        );
        if (fM.isLeech || rM.isLeech) {
          leeches[t].add(peg.num);
          sets[t].add(peg.num);
        }
      }
    }
    for (const log of reviewLogs) {
      if (log.rating !== 1) continue;
      const resetTs = getPegResetTimestamp(pegResetAt, log.num, log.track);
      const effectiveReset = Math.max(resetTs, progressResetAt);
      if (effectiveReset > 0 && log.ts < effectiveReset) continue;
      sets[log.track].add(log.num);
    }
    const sortByLeechFirst = (set: Set<string>, leechSet: Set<string>) =>
      Array.from(set).sort((a, b) => {
        const aL = leechSet.has(a) ? 0 : 1;
        const bL = leechSet.has(b) ? 0 : 1;
        return aL - bL || a.localeCompare(b);
      });
    return {
      mistakesByTrack: {
        zh: sortByLeechFirst(sets.zh, leeches.zh),
        en: sortByLeechFirst(sets.en, leeches.en),
        both: sortByLeechFirst(sets.both, leeches.both),
      },
      leechesByTrack: leeches,
    };
  }, [
    cardLogIndex,
    cards,
    pegResetAt,
    pegs,
    progressResetAt,
    rawReviewLogs,
    reviewLogs,
    targetResponseMs,
    targetRetention,
  ]);

  const filteredDays = useMemo(() => {
    const filteredLogs = reviewLogs.filter((log) => {
      if (trackFilter !== 'all' && log.track !== trackFilter) return false;
      if (modeFilter !== 'all' && log.mode !== modeFilter) return false;
      if (mistakesOnly && log.rating !== 1) return false;
      return true;
    });

    const filteredSessions = studySessions.filter((s) => {
      if (mistakesOnly && s.correctItems >= s.totalItems) return false;
      if (modeFilter !== 'all' && s.mode !== modeFilter) return false;
      if (trackFilter !== 'all') {
        const sessionTrack: Track | undefined = s.track ?? (s.mode === 'warmup' ? 'en' : undefined);
        if (sessionTrack !== trackFilter) return false;
      }
      return true;
    });

    const hasActiveFilter = trackFilter !== 'all' || modeFilter !== 'all' || mistakesOnly;
    const notesForBuild = hasActiveFilter ? {} : dailyNotes;
    const built = buildDailyHistory(filteredLogs, filteredSessions, notesForBuild);

    if (!hasActiveFilter && !built.some((d) => d.date === todayStr)) {
      built.unshift({
        date: todayStr,
        logs: [],
        sessions: [],
        note: dailyNotes[todayStr],
        reviewCount: 0,
        sessionCount: 0,
        totalActivity: 0,
        uniqueNumsCount: 0,
        accuracy: null,
        medianMs: null,
        durationMs: 0,
        modeCounts: { flashcard: 0, speed: 0, warmup: 0, practice: 0 },
      });
    }

    if (selectedDate) {
      return built.filter((d) => d.date === selectedDate);
    }
    return built;
  }, [
    dailyNotes,
    mistakesOnly,
    modeFilter,
    reviewLogs,
    selectedDate,
    studySessions,
    todayStr,
    trackFilter,
  ]);

  const toggleExpand = (date: string) => {
    setExpandedDates((prev) => ({ ...prev, [date]: !prev[date] }));
  };

  const handleCalendarClick = (date: string) => {
    if (selectedDate === date) {
      setSelectedDate(null);
    } else {
      setSelectedDate(date);
      setExpandedDates((prev) => ({ ...prev, [date]: true }));
    }
  };

  const notesCount = useMemo(
    () => Object.values(dailyNotes).filter((n) => n.content.trim()).length,
    [dailyNotes]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight">学习记录与复盘</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            记录每一次闪卡、竞速、规则热身与长数字实战，并支持每日复盘笔记跨端同步
          </p>
        </div>
        {selectedDate && (
          <button
            type="button"
            onClick={() => setSelectedDate(null)}
            className="touch-btn px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-900/60 text-xs font-semibold cursor-pointer tabular-nums"
          >
            仅看 {selectedDate} · 点击恢复全部
          </button>
        )}
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Flame className="w-3.5 h-3.5 text-amber-500" /> 连续打卡
          </div>
          <div className="text-2xl font-mono font-extrabold mt-1 tabular-nums">
            {streak.currentStreak}
            <span className="text-xs font-normal text-slate-400 ml-1">天</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            最长 {streak.longestStreak} 天 · 累计 {streak.totalStudyDays} 天
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" /> 累计刷卡
          </div>
          <div className="text-2xl font-mono font-extrabold mt-1 tabular-nums">
            {overallStats.totalReviews}
            <span className="text-xs font-normal text-slate-400 ml-1">次</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            另含 {overallStats.totalSessions} 轮热身/实战
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Clock className="w-3.5 h-3.5 text-sky-500" /> 有效训练时长
          </div>
          <div className="text-xl sm:text-2xl font-mono font-extrabold mt-1 tabular-nums">
            {formatDurationShort(overallStats.durationMs)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            中位反应时{' '}
            {overallStats.medianMs !== null
              ? `${(overallStats.medianMs / 1000).toFixed(2)}s`
              : '--'}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Target className="w-3.5 h-3.5 text-emerald-500" /> 总体正确率
          </div>
          <div className="text-2xl font-mono font-extrabold mt-1 text-emerald-600 dark:text-emerald-400 tabular-nums">
            {overallStats.accuracy !== null ? `${overallStats.accuracy}%` : '--'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            已写 {notesCount} 篇复盘笔记
          </div>
        </div>
      </div>

      {/* 91-day Calendar Heatmap */}
      <ActivityCalendar
        cells={calendarCells}
        selectedDate={selectedDate}
        onSelectDate={handleCalendarClick}
      />

      {/* Per-Track Independent Mistake Books */}
      <MistakeBooksPanel
        mistakesByTrack={mistakesByTrack}
        leechesByTrack={leechesByTrack}
        onEditPeg={setEditingPegNum}
        onDrillTrack={(track, nums) =>
          launchTrain({
            subTab: 'flashcard',
            track,
            direction: 'forward',
            specificNums: nums,
          })
        }
        onFilterLogs={(track) => {
          setTrackFilter(track);
          setMistakesOnly(true);
        }}
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 text-xs">
          {[
            { id: 'all', label: '全部体系' },
            { id: 'zh', label: '中文' },
            { id: 'en', label: 'Major System' },
            { id: 'both', label: '双语' },
          ].map((item) => {
            const active = trackFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTrackFilter(item.id as TrackFilter)}
                className={`touch-btn px-2.5 py-1 rounded-[10px] font-semibold transition-colors cursor-pointer border ${
                  active
                    ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800 text-xs">
          {[
            { id: 'all', label: '全部模式' },
            { id: 'flashcard', label: '闪卡' },
            { id: 'speed', label: '竞速' },
            { id: 'warmup', label: '热身' },
            { id: 'practice', label: '实战' },
          ].map((item) => {
            const active = modeFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setModeFilter(item.id as ModeFilter)}
                className={`touch-btn px-2.5 py-1 rounded-[10px] font-semibold transition-colors cursor-pointer border ${
                  active
                    ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <label className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-xs font-semibold cursor-pointer">
          <input
            type="checkbox"
            checked={mistakesOnly}
            onChange={(e) => setMistakesOnly(e.target.checked)}
            className="w-3.5 h-3.5 accent-rose-600"
          />
          <span>仅看错题 / 未满分</span>
        </label>
      </div>

      {/* Daily Timeline Cards */}
      <div className="space-y-3">
        {filteredDays.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-8 text-center space-y-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">当前筛选条件下暂无学习记录。</p>
            <button
              type="button"
              onClick={() => launchTrain({ subTab: 'flashcard' })}
              className="touch-btn px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition-colors cursor-pointer"
            >
              去刷一组数字桩 →
            </button>
          </div>
        ) : (
          filteredDays.map((day: DayStudySummary) => {
            const expanded = Boolean(expandedDates[day.date]);
            const noteText = dailyNotes[day.date]?.content ?? '';
            return (
              <div
                key={day.date}
                className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleExpand(day.date)}
                  className="touch-btn w-full px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-[#1e293b]/40 transition-colors cursor-pointer"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm sm:text-base tabular-nums">
                        {formatDayHeading(day.date, todayStr)}
                      </span>
                      {noteText.trim() && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-900/60 text-[10px] font-semibold">
                          <NotebookPen className="w-3 h-3" /> 有复盘笔记
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>刷卡 {day.reviewCount} 次</span>
                      {day.sessionCount > 0 && <span>· 热身/实战 {day.sessionCount} 轮</span>}
                      {day.uniqueNumsCount > 0 && <span>· 涉及 {day.uniqueNumsCount} 桩</span>}
                      {day.durationMs > 0 && <span>· 约 {formatDurationShort(day.durationMs)}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 tabular-nums">
                    {day.accuracy !== null && (
                      <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {day.accuracy}%
                      </span>
                    )}
                    {day.medianMs !== null && (
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {(day.medianMs / 1000).toFixed(2)}s
                      </span>
                    )}
                    {expanded ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                </button>

                {expanded && (
                  <div className="px-4 pb-4 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3.5">
                    <DailyNoteEditor
                      key={day.date}
                      date={day.date}
                      initialContent={noteText}
                      onSave={saveDailyStudyNote}
                    />

                    {/* Warmup & Digit Practice Sessions */}
                    {day.sessions.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                          规则热身与长数字实战（{day.sessions.length} 轮）
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {day.sessions.map((s) => {
                            const pct =
                              s.totalItems > 0
                                ? Math.round((s.correctItems / s.totalItems) * 100)
                                : 100;
                            return (
                              <div
                                key={s.id}
                                className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-[#0b1120] border border-slate-200/70 dark:border-slate-800 px-3 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  {s.mode === 'warmup' ? (
                                    <BookOpen className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                                  ) : (
                                    <Hash className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate flex items-center gap-1.5">
                                      <span className="truncate">
                                        {MODE_LABELS[s.mode]} · {s.detail}
                                      </span>
                                      {(s.track ?? (s.mode === 'warmup' ? 'en' : undefined)) && (
                                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-700/80 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                                          {
                                            TRACK_LABELS[
                                              (s.track ?? 'en') as Track
                                            ]
                                          }
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-400 tabular-nums">
                                      {formatClock(s.ts)} · {formatDurationShort(s.durationMs)}
                                    </div>
                                  </div>
                                </div>
                                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 shrink-0 tabular-nums">
                                  {s.correctItems}/{s.totalItems} ({pct}%)
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Detailed High-Density Review Log Table */}
                    {day.logs.length > 0 ? (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                          闪卡与竞速流水（{day.logs.length} 条，点击任意行编辑桩词/笔记）
                        </div>
                        <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
                          <table className="w-full text-left border-collapse">
                            <thead className="sticky top-0 bg-slate-50 dark:bg-[#0b1120] border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              <tr>
                                <th className="py-1.5 pl-3 pr-2 w-14">时间</th>
                                <th className="py-1.5 px-2 w-14">数字</th>
                                <th className="py-1.5 px-2">桩词</th>
                                <th className="py-1.5 px-2 hidden sm:table-cell w-32">体系 · 方向</th>
                                <th className="py-1.5 px-2 hidden md:table-cell w-16">模式</th>
                                <th className="py-1.5 px-2 w-16 text-right">耗时</th>
                                <th className="py-1.5 pl-2 pr-3 w-16 text-right">评级</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                              {day.logs.slice(0, 120).map((log) => {
                                const peg = pegMap.get(log.num);
                                const ratingStyle = RATING_LABELS[log.rating];
                                return (
                                  <tr
                                    key={log.id}
                                    tabIndex={0}
                                    role="button"
                                    aria-label={`编辑数字桩 ${log.num}`}
                                    onClick={() => setEditingPegNum(log.num)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        setEditingPegNum(log.num);
                                      }
                                    }}
                                    className="hover:bg-slate-50 dark:hover:bg-[#1e293b]/50 focus:outline-none focus:bg-indigo-50/60 dark:focus:bg-indigo-950/40 transition-colors cursor-pointer"
                                  >
                                    <td className="py-1.5 pl-3 pr-2 font-mono text-[11px] text-slate-400 tabular-nums">
                                      {formatClock(log.ts)}
                                    </td>
                                    <td className="py-1.5 px-2">
                                      <span className="inline-flex items-center justify-center min-w-[2rem] px-1 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-mono font-extrabold text-[11px] tabular-nums">
                                        {log.num}
                                      </span>
                                    </td>
                                    <td className="py-1.5 px-2 font-medium max-w-[10rem] truncate">
                                      {peg
                                        ? log.track === 'en'
                                          ? `${peg.enWord} (${peg.enMeaning})`
                                          : log.track === 'both'
                                            ? `${peg.zhWord} / ${peg.enWord}`
                                            : peg.zhWord
                                        : `数字 ${log.num}`}
                                    </td>
                                    <td className="py-1.5 px-2 hidden sm:table-cell text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                      {TRACK_LABELS[log.track]} ·{' '}
                                      {log.direction === 'forward' ? '正向' : '反向'}
                                    </td>
                                    <td className="py-1.5 px-2 hidden md:table-cell text-[11px] text-slate-400 whitespace-nowrap">
                                      <span className="inline-flex items-center gap-0.5">
                                        {log.mode === 'speed' && (
                                          <Zap className="w-3 h-3 text-amber-500" />
                                        )}
                                        {MODE_LABELS[log.mode]}
                                      </span>
                                    </td>
                                    <td className="py-1.5 px-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 text-right tabular-nums">
                                      {(log.responseMs / 1000).toFixed(2)}s
                                    </td>
                                    <td className="py-1.5 pl-2 pr-3 text-right">
                                      <span
                                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${ratingStyle.cls}`}
                                      >
                                        {ratingStyle.text}
                                      </span>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                          {day.logs.length > 120 && (
                            <div className="px-3 py-2 text-center text-[11px] text-slate-400 border-t border-slate-100 dark:border-slate-800 tabular-nums">
                              仅显示当日最新 120 条（共 {day.logs.length} 条）
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      day.sessions.length === 0 && (
                        <p className="text-xs text-slate-400">
                          今天还没有训练流水，刷几张卡片后会自动汇总在这里。
                        </p>
                      )
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
