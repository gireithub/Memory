import { describe, expect, it } from 'vitest';
import { makeCardKey } from './fsrsEngine';
import { createDefaultSettings } from './storage';
import { buildSyncBundle, mergeSyncBundles } from './syncEngine';

describe('syncEngine conflict-free merge', () => {
  it('merges disjoint offline review logs from Mac and iPhone without data loss and resolves overrides by updatedAt', () => {
    const baseSettings = createDefaultSettings();
    const k00 = makeCardKey('00', 'zh', 'forward');
    const k01 = makeCardKey('01', 'en', 'forward');

    const macBundle = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [
        { id: 'mac-1-1000', cardKey: k00, num: '00', track: 'zh', direction: 'forward', rating: 3, responseMs: 1800, mode: 'flashcard', ts: 1_700_000_000_000 },
      ],
      overrides: {
        '07': { num: '07', personalNote: '旧笔记', updatedAt: 1000 },
        '08': { num: '08', personalNote: 'Mac 新增笔记', updatedAt: 2000 },
      },
      settings: { ...baseSettings, dailyNewLimit: 10, updatedAt: 1000 },
    });

    const iphoneBundle = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [
        { id: 'iphone-17-2000', cardKey: k00, num: '00', track: 'zh', direction: 'forward', rating: 4, responseMs: 1100, mode: 'speed', ts: 1_700_000_060_000 },
        { id: 'iphone-17-3000', cardKey: k01, num: '01', track: 'en', direction: 'forward', rating: 3, responseMs: 1600, mode: 'flashcard', ts: 1_700_000_120_000 },
      ],
      overrides: {
        '07': { num: '07', personalNote: 'iPhone 新画面笔记', updatedAt: 3000 },
      },
      settings: { ...baseSettings, dailyNewLimit: 15, updatedAt: 3000 },
    });

    const { mergedBundle, rebuiltCards, summary } = mergeSyncBundles(macBundle, iphoneBundle);

    expect(summary.addedLogs).toBe(2);
    expect(summary.totalLogs).toBe(3);
    expect(summary.updatedOverrides).toBe(1);
    expect(summary.settingsUpdated).toBe(true);

    expect(mergedBundle.overrides['07'].personalNote).toBe('iPhone 新画面笔记');
    expect(mergedBundle.overrides['08'].personalNote).toBe('Mac 新增笔记');
    expect(mergedBundle.settings.dailyNewLimit).toBe(15);
    expect(rebuiltCards[k00].reps).toBe(2);
    expect(rebuiltCards[k01].reps).toBe(1);

    // Idempotency: importing the same iPhone bundle again adds 0 logs
    const second = mergeSyncBundles(mergedBundle, iphoneBundle);
    expect(second.summary.addedLogs).toBe(0);
    expect(second.summary.totalLogs).toBe(3);
  });

  it('preserves autoSaveEnabled default when merging older bundles missing that field', () => {
    const localSettings = createDefaultSettings();
    const legacyIncomingSettings = { ...localSettings, dailyNewLimit: 20, updatedAt: 5000 } as Record<string, unknown>;
    delete legacyIncomingSettings.autoSaveEnabled;

    const localBundle = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {},
      settings: { ...localSettings, autoSaveEnabled: true, updatedAt: 1000 },
    });

    const incomingBundle = buildSyncBundle({
      deviceId: 'iphone-legacy',
      reviewLogs: [],
      overrides: {},
      settings: legacyIncomingSettings as unknown as typeof localSettings,
    });

    const { mergedBundle } = mergeSyncBundles(localBundle, incomingBundle);
    expect(mergedBundle.settings.dailyNewLimit).toBe(20);
    expect(mergedBundle.settings.autoSaveEnabled).toBe(true);
  });

  it('syncs private pegsMarkdown by pegsMarkdownUpdatedAt and adopts it on empty devices', () => {
    const baseSettings = createDefaultSettings();
    const emptyPhone = buildSyncBundle({
      deviceId: 'iphone-new',
      reviewLogs: [],
      overrides: {},
      settings: { ...baseSettings, updatedAt: 100 },
    });

    const macWithPegs = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {},
      settings: { ...baseSettings, updatedAt: 200 },
      pegsMarkdown: '# demo\n- 0--示例--saw (锯子,/sɔ/,s)\n',
      pegsMarkdownUpdatedAt: 2000,
    });

    const firstMerge = mergeSyncBundles(emptyPhone, macWithPegs);
    expect(firstMerge.summary.pegsMarkdownUpdated).toBe(true);
    expect(firstMerge.mergedBundle.pegsMarkdown).toBe(macWithPegs.pegsMarkdown);

    // Newer markdown wins over older markdown
    const newerMac = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {},
      settings: { ...baseSettings, updatedAt: 300 },
      pegsMarkdown: '# demo v2\n- 0--示例二--sea (海,/si/,s)\n',
      pegsMarkdownUpdatedAt: 5000,
    });

    const secondMerge = mergeSyncBundles(firstMerge.mergedBundle, newerMac);
    expect(secondMerge.summary.pegsMarkdownUpdated).toBe(true);
    expect(secondMerge.mergedBundle.pegsMarkdown).toBe(newerMac.pegsMarkdown);
  });

  it('merges studySessions by set union and resolves dailyNotes by updatedAt', () => {
    const baseSettings = createDefaultSettings();
    const mac = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {},
      settings: baseSettings,
      studySessions: [
        { id: 'mac-s1', mode: 'warmup', ts: 1000, durationMs: 30_000, totalItems: 10, correctItems: 9, detail: '数字 → 辅音' },
      ],
      dailyNotes: {
        '2026-12-01': { date: '2026-12-01', content: 'Mac 旧笔记', updatedAt: 1000 },
        '2026-11-30': { date: '2026-11-30', content: 'Mac 昨日总结', updatedAt: 1500 },
      },
    });

    const iphone = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [],
      overrides: {},
      settings: baseSettings,
      studySessions: [
        { id: 'ios-s1', mode: 'practice', track: 'zh', ts: 2000, durationMs: 60_000, totalItems: 6, correctItems: 6, detail: '随机 12 位' },
      ],
      dailyNotes: {
        '2026-12-01': { date: '2026-12-01', content: 'iPhone 晚间最新复盘', updatedAt: 3000 },
      },
    });

    const { mergedBundle, summary } = mergeSyncBundles(mac, iphone);
    expect(summary.addedSessions).toBe(1);
    expect(summary.updatedDailyNotes).toBe(1);
    expect(mergedBundle.studySessions).toHaveLength(2);
    expect(mergedBundle.dailyNotes?.['2026-12-01'].content).toBe('iPhone 晚间最新复盘');
    expect(mergedBundle.dailyNotes?.['2026-11-30'].content).toBe('Mac 昨日总结');
  });

  it('merges dailyQuests completions across Mac and iPhone without losing stages', () => {
    const baseSettings = createDefaultSettings();
    const mac = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {},
      settings: baseSettings,
      dailyQuests: {
        '2026-12-01:zh:warmup-d2s': {
          key: '2026-12-01:zh:warmup-d2s',
          date: '2026-12-01',
          track: 'zh',
          questId: 'warmup-d2s',
          mode: 'warmup',
          title: '热身 1：数字 → 辅音',
          completedAt: 1000,
          totalItems: 10,
          correctItems: 8,
          accuracy: 80,
          stars: 2,
        },
      },
    });

    const iphone = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [],
      overrides: {},
      settings: baseSettings,
      dailyQuests: {
        '2026-12-01:zh:warmup-d2s': {
          key: '2026-12-01:zh:warmup-d2s',
          date: '2026-12-01',
          track: 'zh',
          questId: 'warmup-d2s',
          mode: 'warmup',
          title: '热身 1：数字 → 辅音',
          completedAt: 4000,
          totalItems: 10,
          correctItems: 10,
          accuracy: 100,
          stars: 3,
        },
        '2026-12-01:zh:speed-forward': {
          key: '2026-12-01:zh:speed-forward',
          date: '2026-12-01',
          track: 'zh',
          questId: 'speed-forward',
          mode: 'speed',
          title: '竞速 1：正向提速',
          completedAt: 5000,
          totalItems: 10,
          correctItems: 9,
          accuracy: 90,
          medianMs: 1300,
          stars: 3,
        },
      },
    });

    const { mergedBundle, summary } = mergeSyncBundles(mac, iphone);
    expect(summary.updatedDailyQuests).toBe(2);
    expect(mergedBundle.dailyQuests?.['2026-12-01:zh:warmup-d2s'].stars).toBe(3);
    expect(mergedBundle.dailyQuests?.['2026-12-01:zh:speed-forward'].accuracy).toBe(90);
  });
});
