import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Check,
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
import { useApp } from '../../context/AppContext';
import { formatLocalDate } from '../../core/curriculum';
import { computeMedian, getPegResetTimestamp } from '../../core/fsrsEngine';
import {
  buildCalendarHeatmap,
  buildDailyHistory,
  computeStreakStats,
  estimateStudyDurationMs,
  formatDurationShort,
  type DayStudySummary,
} from '../../core/studyHistory';
import type { DrillMode, RatingLevel, Track } from '../../types/peg';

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

const LEVEL_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-slate-100 dark:bg-slate-800/80',
  1: 'bg-emerald-200 dark:bg-emerald-900/70',
  2: 'bg-emerald-400 dark:bg-emerald-700',
  3: 'bg-emerald-500 dark:bg-emerald-500',
  4: 'bg-emerald-600 dark:bg-emerald-400',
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

const DailyNoteEditor: React.FC<{
  date: string;
  initialContent: string;
  onSave: (date: string, content: string) => Promise<void>;
}> = ({ date, initialContent, onSave }) => {
  const [draft, setDraft] = useState(initialContent);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saving, setSaving] = useState(false);

  const isDirty = draft.trim() !== initialContent.trim();

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(date, draft);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/60 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
          <NotebookPen className="w-3.5 h-3.5" /> 当日复盘笔记（随 sync.json 跨端同步）
        </span>
        {savedNotice && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
            <Check className="w-3 h-3" /> 已保存
          </span>
        )}
      </div>
      <textarea
        rows={2}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="记录今天哪些数字桩容易卡壳、想到的画面联想或明日计划…"
        className="w-full rounded-xl border border-indigo-200/80 dark:border-indigo-900 bg-white dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
      />
      <div className="flex justify-end">
        <button
          type="button"
          disabled={!isDirty || saving}
          onClick={() => void handleSave()}
          className="px-3.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
        >
          {saving ? '保存中…' : '保存当日笔记'}
        </button>
      </div>
    </div>
  );
};

export const HistoryView: React.FC = () => {
  const {
    reviewLogs,
    studySessions,
    dailyNotes,
    pegResetAt,
    pegs,
    pegMap,
    saveDailyStudyNote,
    setEditingPegNum,
    launchTrain,
  } = useApp();

  const todayStr = formatLocalDate(new Date());

  const [trackFilter, setTrackFilter] = useState<TrackFilter>('all');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [mistakesOnly, setMistakesOnly] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>(() => ({
    [todayStr]: true,
  }));

  // Global stats across all records (unfiltered)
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
    const totalReviews = reviewLogs.length;
    const passed = reviewLogs.filter((l) => l.rating >= 2).length;
    const accuracy = totalReviews > 0 ? Math.round((passed / totalReviews) * 100) : null;
    const medianMs = computeMedian(reviewLogs.map((l) => l.responseMs));
    const durationMs = estimateStudyDurationMs(reviewLogs, studySessions);
    return {
      totalReviews,
      totalSessions: studySessions.length,
      accuracy,
      medianMs,
      durationMs,
    };
  }, [reviewLogs, studySessions]);

  // Independent mistake buckets per track (zh / en / both strictly separated, respecting pegResetAt)
  const mistakesByTrack = useMemo(() => {
    const sets: Record<Track, Set<string>> = {
      zh: new Set<string>(),
      en: new Set<string>(),
      both: new Set<string>(),
    };
    for (const peg of pegs) {
      if (peg.flaggedWeakTracks.zh) sets.zh.add(peg.num);
      if (peg.flaggedWeakTracks.en) sets.en.add(peg.num);
      if (peg.flaggedWeakTracks.both) sets.both.add(peg.num);
    }
    for (const log of reviewLogs) {
      if (log.rating !== 1) continue;
      const resetTs = getPegResetTimestamp(pegResetAt, log.num, log.track);
      if (resetTs > 0 && log.ts < resetTs) continue;
      sets[log.track].add(log.num);
    }
    return {
      zh: Array.from(sets.zh).sort(),
      en: Array.from(sets.en).sort(),
      both: Array.from(sets.both).sort(),
    };
  }, [pegResetAt, pegs, reviewLogs]);

  // Filtered view for timeline cards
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
      if (trackFilter !== 'all' && s.track && s.track !== trackFilter) return false;
      return true;
    });

    const hasActiveFilter = trackFilter !== 'all' || modeFilter !== 'all' || mistakesOnly;
    const notesForBuild = hasActiveFilter ? {} : dailyNotes;
    const built = buildDailyHistory(filteredLogs, filteredSessions, notesForBuild);

    // Ensure today's card is always accessible for writing a daily reflection note when unfiltered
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-extrabold">学习记录与复盘</h2>
          <p className="text-xs text-slate-500">
            记录每一次闪卡、竞速、规则热身与长数字实战，并支持每日复盘笔记跨端同步
          </p>
        </div>
        {selectedDate && (
          <button
            type="button"
            onClick={() => setSelectedDate(null)}
            className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-xs font-semibold cursor-pointer"
          >
            仅看 {selectedDate} · 点击恢复全部
          </button>
        )}
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Flame className="w-3.5 h-3.5 text-amber-500" /> 连续打卡
          </div>
          <div className="text-2xl font-mono font-extrabold mt-1 tabular-nums">
            {streak.currentStreak}
            <span className="text-xs font-normal text-slate-400 ml-1">天</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            最长 {streak.longestStreak} 天 · 累计 {streak.totalStudyDays} 天
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" /> 累计刷卡
          </div>
          <div className="text-2xl font-mono font-extrabold mt-1 tabular-nums">
            {overallStats.totalReviews}
            <span className="text-xs font-normal text-slate-400 ml-1">次</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            另含 {overallStats.totalSessions} 轮热身/实战
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Clock className="w-3.5 h-3.5 text-sky-500" /> 有效训练时长
          </div>
          <div className="text-xl sm:text-2xl font-mono font-extrabold mt-1 tabular-nums">
            {formatDurationShort(overallStats.durationMs)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            中位反应时{' '}
            {overallStats.medianMs !== null
              ? `${(overallStats.medianMs / 1000).toFixed(2)}s`
              : '--'}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Target className="w-3.5 h-3.5 text-emerald-500" /> 总体正确率
          </div>
          <div className="text-2xl font-mono font-extrabold mt-1 text-emerald-600 dark:text-emerald-400 tabular-nums">
            {overallStats.accuracy !== null ? `${overallStats.accuracy}%` : '--'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            已写 {Object.values(dailyNotes).filter((n) => n.content.trim()).length} 篇复盘笔记
          </div>
        </div>
      </div>

      {/* 91-day Calendar Heatmap */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Calendar className="w-4 h-4 text-emerald-500" /> 近 91 天打卡热力图
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <span>少</span>
            {([0, 1, 2, 3, 4] as const).map((lv) => (
              <span key={lv} className={`w-3 h-3 rounded-xs ${LEVEL_COLORS[lv]}`} />
            ))}
            <span>多</span>
            <span className="ml-2 text-indigo-500">• 蓝点 = 有笔记</span>
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="grid grid-rows-7 grid-flow-col gap-1.5 w-max">
            {calendarCells.map((cell) => {
              const isSelected = selectedDate === cell.date;
              return (
                <button
                  key={cell.date}
                  type="button"
                  onClick={() => handleCalendarClick(cell.date)}
                  title={`${cell.date}：${cell.count} 次训练${cell.hasNote ? '（有复盘笔记）' : ''}`}
                  className={`relative w-4 h-4 sm:w-4.5 sm:h-4.5 rounded-sm transition cursor-pointer ${LEVEL_COLORS[cell.level]} ${
                    isSelected
                      ? 'ring-2 ring-indigo-600 ring-offset-1 dark:ring-offset-slate-900'
                      : 'hover:ring-1 hover:ring-slate-400'
                  }`}
                >
                  {cell.hasNote && (
                    <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-indigo-500" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Separate Mistake Books per Track (zh / Major System / both) */}
      {(mistakesByTrack.zh.length > 0 ||
        mistakesByTrack.en.length > 0 ||
        mistakesByTrack.both.length > 0) && (
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-rose-500" /> 分体系独立错题本
              </h3>
              <p className="text-[11px] text-slate-500">
                中文、Major System、双语的记忆逻辑不同，错题与弱桩严格分开统计与专项重刷
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                {
                  track: 'zh' as Track,
                  title: '中文错题',
                  nums: mistakesByTrack.zh,
                  cls: 'border-amber-200/80 bg-amber-50/50 dark:border-amber-900/60 dark:bg-amber-950/25',
                  btnCls: 'bg-amber-600 hover:bg-amber-700 text-white',
                },
                {
                  track: 'en' as Track,
                  title: 'Major System 错题',
                  nums: mistakesByTrack.en,
                  cls: 'border-indigo-200/80 bg-indigo-50/50 dark:border-indigo-900/60 dark:bg-indigo-950/25',
                  btnCls: 'bg-indigo-600 hover:bg-indigo-700 text-white',
                },
                {
                  track: 'both' as Track,
                  title: '双语错题',
                  nums: mistakesByTrack.both,
                  cls: 'border-rose-200/80 bg-rose-50/50 dark:border-rose-900/60 dark:bg-rose-950/25',
                  btnCls: 'bg-rose-600 hover:bg-rose-700 text-white',
                },
              ]
            ).map((bucket) => (
              <div
                key={bucket.track}
                className={`rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5 ${bucket.cls}`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{bucket.title}</span>
                    <span className="font-mono text-xs font-extrabold tabular-nums">
                      {bucket.nums.length} 桩
                    </span>
                  </div>
                  {bucket.nums.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {bucket.nums.slice(0, 8).map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setEditingPegNum(n)}
                          className="px-1.5 py-0.5 rounded-md bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-700 font-mono text-[11px] font-bold hover:border-indigo-400 cursor-pointer"
                        >
                          {n}
                        </button>
                      ))}
                      {bucket.nums.length > 8 && (
                        <span className="text-[11px] text-slate-400 px-1">
                          +{bucket.nums.length - 8}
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
                    disabled={bucket.nums.length === 0}
                    onClick={() =>
                      launchTrain({
                        subTab: 'flashcard',
                        track: bucket.track,
                        direction: 'forward',
                        specificNums: bucket.nums,
                      })
                    }
                    className={`flex-1 py-1.5 px-2.5 rounded-xl text-xs font-bold transition disabled:opacity-40 cursor-pointer ${bucket.btnCls}`}
                  >
                    专项重刷 →
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTrackFilter(bucket.track);
                      setMistakesOnly(true);
                    }}
                    className="py-1.5 px-2.5 rounded-xl text-[11px] font-semibold bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    筛选流水
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-0.5 text-xs">
          {[
            { id: 'all', label: '全部体系' },
            { id: 'zh', label: '中文' },
            { id: 'en', label: 'Major System' },
            { id: 'both', label: '双语' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTrackFilter(item.id as TrackFilter)}
              className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer ${
                trackFilter === item.id
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-0.5 text-xs">
          {[
            { id: 'all', label: '全部模式' },
            { id: 'flashcard', label: '闪卡' },
            { id: 'speed', label: '竞速' },
            { id: 'warmup', label: '热身' },
            { id: 'practice', label: '实战' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setModeFilter(item.id as ModeFilter)}
              className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer ${
                modeFilter === item.id
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold cursor-pointer">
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
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
            <p className="text-sm text-slate-500">当前筛选条件下暂无学习记录。</p>
            <button
              type="button"
              onClick={() => launchTrain({ subTab: 'flashcard' })}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 cursor-pointer"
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
                className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleExpand(day.date)}
                  className="w-full px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition cursor-pointer"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm sm:text-base">
                        {formatDayHeading(day.date, todayStr)}
                      </span>
                      {noteText.trim() && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-[10px] font-semibold">
                          <NotebookPen className="w-3 h-3" /> 有复盘笔记
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>刷卡 {day.reviewCount} 次</span>
                      {day.sessionCount > 0 && <span>· 热身/实战 {day.sessionCount} 轮</span>}
                      {day.uniqueNumsCount > 0 && <span>· 涉及 {day.uniqueNumsCount} 桩</span>}
                      {day.durationMs > 0 && <span>· 约 {formatDurationShort(day.durationMs)}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {day.accuracy !== null && (
                      <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {day.accuracy}%
                      </span>
                    )}
                    {day.medianMs !== null && (
                      <span className="text-xs font-mono text-slate-500">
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
                  <div className="px-5 pb-5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4">
                    {/* Daily Reflection Note */}
                    <DailyNoteEditor
                      key={`${day.date}-${dailyNotes[day.date]?.updatedAt ?? 0}`}
                      date={day.date}
                      initialContent={noteText}
                      onSave={saveDailyStudyNote}
                    />

                    {/* Warmup & Digit Practice Sessions */}
                    {day.sessions.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-slate-500">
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
                                className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  {s.mode === 'warmup' ? (
                                    <BookOpen className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                                  ) : (
                                    <Hash className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate">
                                      {MODE_LABELS[s.mode]} · {s.detail}
                                    </div>
                                    <div className="text-[11px] text-slate-400">
                                      {formatClock(s.ts)} · {formatDurationShort(s.durationMs)}
                                    </div>
                                  </div>
                                </div>
                                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                                  {s.correctItems}/{s.totalItems} ({pct}%)
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Detailed Card Review Log List */}
                    {day.logs.length > 0 ? (
                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-slate-500">
                          闪卡与竞速流水（{day.logs.length} 条，点击任意桩可编辑笔记）
                        </div>
                        <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 rounded-2xl border border-slate-100 dark:border-slate-800">
                          {day.logs.slice(0, 120).map((log) => {
                            const peg = pegMap.get(log.num);
                            const ratingStyle = RATING_LABELS[log.rating];
                            return (
                              <div
                                key={log.id}
                                onClick={() => setEditingPegNum(log.num)}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                    {formatClock(log.ts)}
                                  </span>
                                  <span className="w-8 text-center font-mono font-extrabold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 rounded-lg py-0.5 shrink-0">
                                    {log.num}
                                  </span>
                                  <span className="font-medium truncate">
                                    {peg
                                      ? log.track === 'en'
                                        ? `${peg.enWord} (${peg.enMeaning})`
                                        : log.track === 'both'
                                          ? `${peg.zhWord} / ${peg.enWord}`
                                          : peg.zhWord
                                      : `数字 ${log.num}`}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="hidden sm:inline px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-500">
                                    {TRACK_LABELS[log.track]} · {log.direction === 'forward' ? '正' : '反'}
                                  </span>
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                                    {log.mode === 'speed' && <Zap className="w-3 h-3 text-amber-500" />}
                                    {MODE_LABELS[log.mode]}
                                  </span>
                                  <span className="font-mono text-[11px] text-slate-500 w-11 text-right">
                                    {(log.responseMs / 1000).toFixed(2)}s
                                  </span>
                                  <span className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${ratingStyle.cls}`}>
                                    {ratingStyle.text}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                          {day.logs.length > 120 && (
                            <div className="px-3 py-2 text-center text-[11px] text-slate-400">
                              仅显示当日最新 120 条（共 {day.logs.length} 条）
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      day.sessions.length === 0 && (
                        <p className="text-xs text-slate-400">今天还没有训练流水，刷几张卡片后会自动汇总在这里。</p>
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
