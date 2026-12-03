import { formatLocalDate } from './curriculum';
import { computeMedian } from './fsrsEngine';
import type { DailyStudyNote, ReviewLogEvent, StudySessionEvent } from '../types/peg';

export interface DayStudySummary {
  date: string; // YYYY-MM-DD
  logs: ReviewLogEvent[];
  sessions: StudySessionEvent[];
  note?: DailyStudyNote;
  reviewCount: number;
  sessionCount: number;
  totalActivity: number; // review logs + session item counts
  uniqueNumsCount: number;
  accuracy: number | null;
  medianMs: number | null;
  durationMs: number;
  modeCounts: {
    flashcard: number;
    speed: number;
    warmup: number;
    practice: number;
  };
}

export interface StreakStats {
  currentStreak: number;
  longestStreak: number;
  totalStudyDays: number;
}

export interface CalendarCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  hasNote: boolean;
}

export function estimateStudyDurationMs(
  logs: ReviewLogEvent[],
  sessions: StudySessionEvent[]
): number {
  let total = 0;
  for (const log of logs) {
    total += Math.min(Math.max(log.responseMs, 500), 15_000) + 1200;
  }
  for (const s of sessions) {
    total += Math.min(Math.max(s.durationMs, 1000), 30 * 60_000);
  }
  return total;
}

export function formatDurationShort(ms: number): string {
  if (ms <= 0) return '0 分钟';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec} 秒`;
  const mins = Math.floor(totalSec / 60);
  if (mins < 60) return `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours} 小时 ${remMins} 分` : `${hours} 小时`;
}

export function buildDailyHistory(
  reviewLogs: ReviewLogEvent[],
  studySessions: StudySessionEvent[],
  dailyNotes: Record<string, DailyStudyNote>
): DayStudySummary[] {
  const byDate = new Map<
    string,
    { logs: ReviewLogEvent[]; sessions: StudySessionEvent[]; note?: DailyStudyNote }
  >();

  const ensure = (date: string) => {
    let bucket = byDate.get(date);
    if (!bucket) {
      bucket = { logs: [], sessions: [] };
      byDate.set(date, bucket);
    }
    return bucket;
  };

  for (const log of reviewLogs) {
    if (log.isContextFeedback) continue;
    const date = formatLocalDate(new Date(log.ts));
    ensure(date).logs.push(log);
  }

  for (const session of studySessions) {
    const date = formatLocalDate(new Date(session.ts));
    ensure(date).sessions.push(session);
  }

  for (const [date, note] of Object.entries(dailyNotes)) {
    if (note.content.trim()) {
      ensure(date).note = note;
    }
  }

  const summaries: DayStudySummary[] = [];

  for (const [date, bucket] of byDate.entries()) {
    const sortedLogs = [...bucket.logs].sort((a, b) => b.ts - a.ts);
    const sortedSessions = [...bucket.sessions].sort((a, b) => b.ts - a.ts);

    const uniqueNums = new Set(sortedLogs.map((l) => l.num));
    const modeCounts = { flashcard: 0, speed: 0, warmup: 0, practice: 0 };
    let passed = 0;
    let totalChecked = 0;

    for (const log of sortedLogs) {
      modeCounts[log.mode] += 1;
      if (!log.isRetry) {
        totalChecked += 1;
        if (log.rating >= 2) passed += 1;
      }
    }

    let sessionItems = 0;
    for (const s of sortedSessions) {
      modeCounts[s.mode] += 1;
      sessionItems += s.totalItems;
      totalChecked += s.totalItems;
      passed += s.correctItems;
    }

    const validTimes = sortedLogs
      .filter((l) => !l.isRetry && l.responseMs <= 15_000)
      .map((l) => l.responseMs);
    const medianMs = computeMedian(
      validTimes.length > 0 ? validTimes : sortedLogs.map((l) => l.responseMs)
    );
    const accuracy = totalChecked > 0 ? Math.round((passed / totalChecked) * 100) : null;

    summaries.push({
      date,
      logs: sortedLogs,
      sessions: sortedSessions,
      note: bucket.note,
      reviewCount: sortedLogs.length,
      sessionCount: sortedSessions.length,
      totalActivity: sortedLogs.length + sessionItems,
      uniqueNumsCount: uniqueNums.size,
      accuracy,
      medianMs,
      durationMs: estimateStudyDurationMs(sortedLogs, sortedSessions),
      modeCounts,
    });
  }

  return summaries.sort((a, b) => b.date.localeCompare(a.date));
}

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return formatLocalDate(dt);
}

export function computeStreakStats(activeDates: string[], todayStr: string): StreakStats {
  const uniqueSorted = Array.from(new Set(activeDates)).sort();
  if (uniqueSorted.length === 0) {
    return { currentStreak: 0, longestStreak: 0, totalStudyDays: 0 };
  }

  const dateSet = new Set(uniqueSorted);

  let longest = 1;
  let running = 1;
  for (let i = 1; i < uniqueSorted.length; i += 1) {
    if (addDays(uniqueSorted[i - 1], 1) === uniqueSorted[i]) {
      running += 1;
      if (running > longest) longest = running;
    } else {
      running = 1;
    }
  }

  let current = 0;
  let cursor = dateSet.has(todayStr) ? todayStr : addDays(todayStr, -1);
  while (dateSet.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }

  return {
    currentStreak: current,
    longestStreak: longest,
    totalStudyDays: uniqueSorted.length,
  };
}

export function buildCalendarHeatmap(
  dayMap: Map<string, DayStudySummary>,
  days = 91,
  today = new Date()
): CalendarCell[] {
  const cells: CalendarCell[] = [];
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate() - offset);
    const date = formatLocalDate(dt);
    const summary = dayMap.get(date);
    const count = summary?.totalActivity ?? 0;
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (count >= 80) level = 4;
    else if (count >= 40) level = 3;
    else if (count >= 15) level = 2;
    else if (count > 0) level = 1;

    cells.push({
      date,
      count,
      level,
      hasNote: Boolean(summary?.note?.content.trim()),
    });
  }
  return cells;
}
