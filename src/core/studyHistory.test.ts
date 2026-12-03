import { describe, expect, it } from 'vitest';
import { makeCardKey } from './fsrsEngine';
import {
  buildCalendarHeatmap,
  buildDailyHistory,
  computeStreakStats,
  formatDurationShort,
} from './studyHistory';
import type { DailyStudyNote, ReviewLogEvent, StudySessionEvent } from '../types/peg';

describe('studyHistory analytics', () => {
  it('computes current and longest streaks accurately (including yesterday grace window)', () => {
    const res1 = computeStreakStats(['2026-11-25', '2026-11-26', '2026-11-29', '2026-11-30', '2026-12-01'], '2026-12-01');
    expect(res1.currentStreak).toBe(3);
    expect(res1.longestStreak).toBe(3);
    expect(res1.totalStudyDays).toBe(5);

    // If user hasn't studied yet today, streak ending yesterday stays alive
    const res2 = computeStreakStats(['2026-11-28', '2026-11-29', '2026-11-30'], '2026-12-01');
    expect(res2.currentStreak).toBe(3);
    expect(res2.longestStreak).toBe(3);

    // Gap breaks current streak while preserving longest
    const res3 = computeStreakStats(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'], '2026-12-01');
    expect(res3.currentStreak).toBe(0);
    expect(res3.longestStreak).toBe(4);
  });

  it('groups review logs, warmup/practice sessions, and daily notes into daily summaries and calendar cells', () => {
    const day1Ts = new Date(2026, 11, 1, 10, 0, 0).getTime(); // 2026-12-01
    const day2Ts = new Date(2026, 10, 30, 21, 0, 0).getTime(); // 2026-11-30

    const logs: ReviewLogEvent[] = [
      {
        id: 'l1',
        cardKey: makeCardKey('00', 'zh', 'forward'),
        num: '00',
        track: 'zh',
        direction: 'forward',
        rating: 4,
        responseMs: 1100,
        mode: 'flashcard',
        ts: day1Ts,
      },
      {
        id: 'l2',
        cardKey: makeCardKey('01', 'zh', 'forward'),
        num: '01',
        track: 'zh',
        direction: 'forward',
        rating: 1,
        responseMs: 3200,
        mode: 'speed',
        ts: day1Ts + 5000,
      },
    ];

    const sessions: StudySessionEvent[] = [
      {
        id: 's1',
        mode: 'practice',
        track: 'zh',
        ts: day2Ts,
        durationMs: 45_000,
        totalItems: 6,
        correctItems: 5,
        detail: '随机 12 位',
      },
    ];

    const notes: Record<string, DailyStudyNote> = {
      '2026-12-01': { date: '2026-12-01', content: '今天 01 稍微卡壳，明天加强', updatedAt: day1Ts + 10_000 },
    };

    const days = buildDailyHistory(logs, sessions, notes);
    expect(days).toHaveLength(2);
    expect(days[0].date).toBe('2026-12-01');
    expect(days[0].reviewCount).toBe(2);
    expect(days[0].accuracy).toBe(50);
    expect(days[0].note?.content).toContain('01');

    expect(days[1].date).toBe('2026-11-30');
    expect(days[1].sessionCount).toBe(1);
    expect(days[1].totalActivity).toBe(6);
    expect(days[1].accuracy).toBe(83);

    const dayMap = new Map(days.map((d) => [d.date, d]));
    const cells = buildCalendarHeatmap(dayMap, 7, new Date(2026, 11, 1));
    expect(cells).toHaveLength(7);
    const dec1 = cells.find((c) => c.date === '2026-12-01');
    expect(dec1?.count).toBe(2);
    expect(dec1?.level).toBe(1);
    expect(dec1?.hasNote).toBe(true);
  });

  it('formats study duration cleanly', () => {
    expect(formatDurationShort(0)).toBe('0 分钟');
    expect(formatDurationShort(42_000)).toBe('42 秒');
    expect(formatDurationShort(185_000)).toBe('3 分钟');
    expect(formatDurationShort(3_900_000)).toBe('1 小时 5 分');
  });

  it('excludes isRetry verification logs from daily accuracy calculation', () => {
    const dayTs = new Date(2026, 11, 2, 10, 0, 0).getTime();
    const k01 = makeCardKey('01', 'zh', 'forward');
    const logs: ReviewLogEvent[] = [
      {
        id: 'first-miss',
        cardKey: k01,
        num: '01',
        track: 'zh',
        direction: 'forward',
        rating: 1,
        responseMs: 3500,
        mode: 'flashcard',
        ts: dayTs,
      },
      {
        id: 'retry-pass',
        cardKey: k01,
        num: '01',
        track: 'zh',
        direction: 'forward',
        rating: 3,
        responseMs: 1100,
        mode: 'flashcard',
        ts: dayTs + 5000,
        isRetry: true,
      },
    ];
    const days = buildDailyHistory(logs, [], {});
    expect(days).toHaveLength(1);
    expect(days[0].accuracy).toBe(0);
  });
});
