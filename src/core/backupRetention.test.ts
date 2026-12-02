import { describe, expect, it } from 'vitest';
import {
  formatLocalIsoWeek,
  formatLocalMonth,
  MAX_LOCAL_DAILY_SNAPSHOTS,
  MAX_LOCAL_MONTHLY_SNAPSHOTS,
  MAX_LOCAL_RECENT_SNAPSHOTS,
  MAX_LOCAL_SAFETY_SNAPSHOTS,
  MAX_LOCAL_WEEKLY_SNAPSHOTS,
  selectSnapshotIdsToPrune,
} from './storage';
import type { BackupTierKind, SnapshotMetaRecord } from '../types/peg';

function makeMeta(id: string, kind: BackupTierKind, savedAt: number): SnapshotMetaRecord {
  return {
    id,
    kind,
    savedAt,
    reviewLogsCount: 10,
    overridesCount: 2,
    sessionsCount: 1,
    dailyNotesCount: 1,
    hasPegsMarkdown: true,
  };
}

describe('browser/iPhone IndexedDB GFS snapshot retention', () => {
  it('formats ISO weeks and months deterministically', () => {
    expect(formatLocalIsoWeek(new Date(2026, 11, 2, 12, 0, 0))).toBe('2026-W49');
    expect(formatLocalIsoWeek(new Date(2026, 11, 31, 12, 0, 0))).toBe('2026-W53');
    expect(formatLocalIsoWeek(new Date(2027, 0, 1, 12, 0, 0))).toBe('2026-W53');
    expect(formatLocalIsoWeek(new Date(2027, 0, 4, 12, 0, 0))).toBe('2027-W01');
    expect(formatLocalMonth(new Date(2026, 11, 2, 12, 0, 0))).toBe('2026-12');
  });

  it('prunes each GFS tier independently and treats legacy pre-restore as safety', () => {
    const metas: SnapshotMetaRecord[] = [];
    const base = 1700000000000;

    // 8 recent -> prune 2 oldest (keep 6)
    for (let i = 0; i < MAX_LOCAL_RECENT_SNAPSHOTS + 2; i += 1) {
      metas.push(makeMeta(`recent-${i}`, 'recent', base + i * 1000));
    }
    // 16 daily -> prune 2 oldest (keep 14)
    for (let i = 0; i < MAX_LOCAL_DAILY_SNAPSHOTS + 2; i += 1) {
      metas.push(makeMeta(`daily-${i}`, 'daily', base + i * 1000));
    }
    // 6 weekly -> prune 2 oldest (keep 4)
    for (let i = 0; i < MAX_LOCAL_WEEKLY_SNAPSHOTS + 2; i += 1) {
      metas.push(makeMeta(`weekly-${i}`, 'weekly', base + i * 1000));
    }
    // 8 monthly -> prune 2 oldest (keep 6)
    for (let i = 0; i < MAX_LOCAL_MONTHLY_SNAPSHOTS + 2; i += 1) {
      metas.push(makeMeta(`monthly-${i}`, 'monthly', base + i * 1000));
    }
    // 3 legacy pre-restore + 4 safety = 7 total -> prune 2 oldest (keep 5)
    for (let i = 0; i < 3; i += 1) {
      metas.push(makeMeta(`pre-restore-${i}`, 'pre-restore', base + i * 1000));
    }
    for (let i = 0; i < 4; i += 1) {
      metas.push(makeMeta(`safety-${i}`, 'safety', base + (i + 10) * 1000));
    }

    const pruned = new Set(selectSnapshotIdsToPrune(metas));
    expect(pruned.size).toBe(10);

    expect(pruned.has('recent-0')).toBe(true);
    expect(pruned.has('recent-1')).toBe(true);
    expect(pruned.has('recent-2')).toBe(false);

    expect(pruned.has('daily-0')).toBe(true);
    expect(pruned.has('daily-1')).toBe(true);
    expect(pruned.has('daily-2')).toBe(false);

    expect(pruned.has('weekly-0')).toBe(true);
    expect(pruned.has('weekly-1')).toBe(true);
    expect(pruned.has('weekly-2')).toBe(false);

    expect(pruned.has('monthly-0')).toBe(true);
    expect(pruned.has('monthly-1')).toBe(true);
    expect(pruned.has('monthly-2')).toBe(false);

    // Oldest 2 combined safety/pre-restore are pre-restore-0 and pre-restore-1
    expect(pruned.has('pre-restore-0')).toBe(true);
    expect(pruned.has('pre-restore-1')).toBe(true);
    expect(pruned.has('pre-restore-2')).toBe(false);
    expect(MAX_LOCAL_SAFETY_SNAPSHOTS).toBe(5);
  });
});
