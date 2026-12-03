import { describe, expect, it } from 'vitest';
import { formatLocalDate, getCurrentPlanDay, getPlan21Days } from './curriculum';

describe('curriculum', () => {
  it('computes 21-day plan day accurately across DST spring-forward transitions', () => {
    // 2026-03-08 is US DST spring-forward (23-hour day)
    const start = '2026-03-07';
    expect(getCurrentPlanDay(start, new Date(2026, 2, 7, 12, 0, 0))).toBe(1);
    expect(getCurrentPlanDay(start, new Date(2026, 2, 8, 12, 0, 0))).toBe(2);
    expect(getCurrentPlanDay(start, new Date(2026, 2, 9, 12, 0, 0))).toBe(3);
    expect(getCurrentPlanDay(start, new Date(2026, 2, 27, 12, 0, 0))).toBe(21);
    // Clamped to [1, 21]
    expect(getCurrentPlanDay(start, new Date(2026, 2, 1, 12, 0, 0))).toBe(1);
    expect(getCurrentPlanDay(start, new Date(2026, 3, 15, 12, 0, 0))).toBe(21);
  });

  it('builds 21 days for both primary tracks and formats local dates', () => {
    expect(getPlan21Days('zh')).toHaveLength(21);
    expect(getPlan21Days('en')).toHaveLength(21);
    expect(formatLocalDate(new Date(2026, 11, 3, 23, 59, 0))).toBe('2026-12-03');
  });
});
