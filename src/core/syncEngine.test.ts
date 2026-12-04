import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeCardKey } from './fsrsEngine';
import {
  fetchGistMediaFile,
  GIST_MEDIA_FILENAME,
  GIST_SYNC_FILENAME,
  pullFromGitHubGist,
  pushToGitHubGist,
} from './gistSync';
import { createDefaultSettings, DEFAULT_SYNC_PATH, normalizeSyncPath } from './storage';
import {
  buildSyncBundle,
  exportFileForDevice,
  mergeSyncBundles,
  pullMacMedia,
  pushMacMedia,
  sendMacKeepaliveFlush,
} from './syncEngine';
import { coreBundlesEqual, createSyncMediaBundle, hashDataUrl } from './syncSchema';
import type { MediaAssetRecord, SyncBundleV1 } from '../types/peg';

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

  it('defaults showCardActionButtons to false, preserves legacy bundles, and syncs via LWW', () => {
    const defaultSettings = createDefaultSettings();
    expect(defaultSettings.showCardActionButtons).toBe(false);

    // Incoming legacy bundle missing showCardActionButtons preserves local setting
    const legacyIncoming = { ...defaultSettings, updatedAt: 5000 } as Record<string, unknown>;
    delete legacyIncoming.showCardActionButtons;

    const localTrueBundle = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {},
      settings: { ...defaultSettings, showCardActionButtons: true, updatedAt: 1000 },
    });
    const legacyBundle = buildSyncBundle({
      deviceId: 'iphone-legacy',
      reviewLogs: [],
      overrides: {},
      settings: legacyIncoming as unknown as typeof defaultSettings,
    });
    expect(mergeSyncBundles(localTrueBundle, legacyBundle).mergedBundle.settings.showCardActionButtons).toBe(
      true
    );

    // Newer incoming bundle with showCardActionButtons: true updates local default false via LWW
    const localFalseBundle = buildSyncBundle({
      deviceId: 'mac-2',
      reviewLogs: [],
      overrides: {},
      settings: { ...defaultSettings, showCardActionButtons: false, updatedAt: 1000 },
    });
    const newerTrueBundle = buildSyncBundle({
      deviceId: 'iphone-new',
      reviewLogs: [],
      overrides: {},
      settings: { ...defaultSettings, showCardActionButtons: true, updatedAt: 4000 },
    });
    expect(mergeSyncBundles(localFalseBundle, newerTrueBundle).mergedBundle.settings.showCardActionButtons).toBe(
      true
    );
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

  it('merges pegResetAt as max-register and auto-resets changed peg words when newer markdown arrives', () => {
    const baseSettings = createDefaultSettings();
    const zhKey = makeCardKey('09', 'zh', 'forward');
    const enKey = makeCardKey('09', 'en', 'forward');

    const phone = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [
        { id: 'p1', cardKey: zhKey, num: '09', track: 'zh', direction: 'forward', rating: 4, responseMs: 1000, mode: 'flashcard', ts: 1000 },
        { id: 'p2', cardKey: enKey, num: '09', track: 'en', direction: 'forward', rating: 4, responseMs: 1100, mode: 'flashcard', ts: 1000 },
      ],
      overrides: {
        '09': { num: '09', flaggedWeak: true, updatedAt: 1000 },
      },
      settings: baseSettings,
      pegsMarkdown: '- 09--灵鹫--soap (肥皂,/sop/,s-p)\n',
      pegsMarkdownUpdatedAt: 1000,
    });

    const mac = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {},
      settings: baseSettings,
      pegsMarkdown: '- 09--菱角--soap (肥皂,/sop/,s-p)\n',
      pegsMarkdownUpdatedAt: 5000,
      pegResetAt: { '09:zh': 5000, '09:both': 5000 },
    });

    const { mergedBundle, rebuiltCards } = mergeSyncBundles(phone, mac);
    expect(mergedBundle.pegResetAt?.['09:zh']).toBeGreaterThanOrEqual(5000);
    expect(mergedBundle.pegResetAt?.['09:both']).toBeGreaterThanOrEqual(5000);
    expect(rebuiltCards[zhKey]).toBeUndefined();
    expect(rebuiltCards[enKey]?.reps).toBe(1);
    // Legacy flaggedWeak migrated cleanly to flaggedWeakTracks
    expect(mergedBundle.overrides['09'].flaggedWeak).toBeUndefined();
    expect(mergedBundle.overrides['09'].flaggedWeakTracks).toEqual({ zh: true });
  });

  it('calls navigator.share with files only (no title) so iOS never generates stray 文本.txt', async () => {
    const shareMock = vi.fn().mockResolvedValue(undefined);
    const canShareMock = vi.fn().mockReturnValue(true);
    vi.stubGlobal('navigator', {
      share: shareMock,
      canShare: canShareMock,
    });

    try {
      const mode = await exportFileForDevice('sync.json', '{"version":1}', 'application/json');
      expect(mode).toBe('shared');
      expect(shareMock).toHaveBeenCalledTimes(1);
      const arg = shareMock.mock.calls[0][0] as Record<string, unknown>;
      expect(Array.isArray(arg.files)).toBe(true);
      expect(arg.title).toBeUndefined();
      expect(arg.text).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('migrates legacy iCloud Documents sync path to Downloads/Code/Memory while preserving custom paths', () => {
    expect(normalizeSyncPath('~/Documents/Code/Memory/sync.json')).toBe(DEFAULT_SYNC_PATH);
    expect(
      normalizeSyncPath('~/Library/Mobile Documents/com~apple~CloudDocs/MemoryPegSync/sync.json')
    ).toBe(DEFAULT_SYNC_PATH);
    expect(normalizeSyncPath('')).toBe(DEFAULT_SYNC_PATH);
    expect(
      normalizeSyncPath('~/Library/Mobile Documents/com~apple~CloudDocs/Custom/sync.json')
    ).toBe('~/Library/Mobile Documents/com~apple~CloudDocs/Custom/sync.json');

    const localSettings = createDefaultSettings();
    const localBundle = buildSyncBundle({
      deviceId: 'mac-new',
      reviewLogs: [],
      overrides: {},
      settings: { ...localSettings, updatedAt: 1000 },
    });
    const incomingLegacy = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [],
      overrides: {},
      settings: {
        ...localSettings,
        icloudSyncPath: '~/Documents/Code/Memory/sync.json',
        updatedAt: 5000,
      },
    });

    const { mergedBundle } = mergeSyncBundles(localBundle, incomingLegacy);
    expect(mergedBundle.settings.icloudSyncPath).toBe('~/Downloads/Code/Memory/sync.json');
  });

  it('builds SyncBundleV2 stripping imageDataUrl from overrides while recording mediaIndex', () => {
    const img = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const bundle = buildSyncBundle({
      deviceId: 'mac-v2',
      reviewLogs: [],
      overrides: {
        '01': { num: '01', personalNote: '带图', imageDataUrl: img, updatedAt: 4200 },
      },
      settings: createDefaultSettings(),
      progressResetAt: 3000,
    });

    expect(bundle.version).toBe(2);
    expect((bundle.overrides['01'] as Record<string, unknown>).imageDataUrl).toBeUndefined();
    expect(bundle.overrides['01'].personalNote).toBe('带图');
    expect(bundle.mediaIndex['01']).toEqual({ hash: hashDataUrl(img), updatedAt: 4200 });
    expect(bundle.progressResetAt).toBe(3000);
  });

  it('losslessly migrates incoming V1 bundle with inline base64 images into V2 mediaAssets during merge', () => {
    const imgA = 'data:image/webp;base64,AAAA1111';
    const settings = createDefaultSettings();

    const localV2 = buildSyncBundle({
      deviceId: 'mac-v2',
      reviewLogs: [],
      overrides: {},
      settings: { ...settings, updatedAt: 1000 },
    });

    const incomingV1: SyncBundleV1 = {
      version: 1,
      exportedAt: 2000,
      deviceId: 'iphone-v1',
      reviewLogs: [],
      overrides: {
        '05': { num: '05', personalNote: 'V1 配图', imageDataUrl: imgA, updatedAt: 2000 },
      },
      settings: { ...settings, updatedAt: 1500 },
    };

    const result = mergeSyncBundles(localV2, incomingV1);
    expect(result.mergedBundle.version).toBe(2);
    expect((result.mergedBundle.overrides['05'] as Record<string, unknown>).imageDataUrl).toBeUndefined();
    expect(result.mergedBundle.overrides['05'].personalNote).toBe('V1 配图');
    expect(result.mergedBundle.mediaIndex['05']).toEqual({
      hash: hashDataUrl(imgA),
      updatedAt: 2000,
    });
    expect(result.mergedMediaAssets['05']).toEqual({
      num: '05',
      hash: hashDataUrl(imgA),
      dataUrl: imgA,
      updatedAt: 2000,
    });
    expect(result.mediaChanged).toBe(true);
    expect(result.summary.updatedMedia).toBe(1);
  });

  it('prevents cleared progress from resurrecting via progressResetAt CRDT max-register', () => {
    const settings = createDefaultSettings();
    const k00 = makeCardKey('00', 'zh', 'forward');
    const k01 = makeCardKey('01', 'en', 'forward');

    // Device A cleared all progress at t=5000
    const clearedMac = buildSyncBundle({
      deviceId: 'mac-cleared',
      reviewLogs: [],
      overrides: {},
      settings,
      progressResetAt: 5000,
      dailyNotes: {
        '2026-12-01': { date: '2026-12-01', content: '保留复盘笔记', updatedAt: 2000 },
      },
    });

    // Device B still has stale logs/sessions/quests before t=5000, plus one post-reset log at t=6000
    const stalePhone = buildSyncBundle({
      deviceId: 'iphone-stale',
      reviewLogs: [
        { id: 'old-1', cardKey: k00, num: '00', track: 'zh', direction: 'forward', rating: 3, responseMs: 1400, mode: 'flashcard', ts: 1000 },
        { id: 'old-2', cardKey: k00, num: '00', track: 'zh', direction: 'forward', rating: 4, responseMs: 1100, mode: 'speed', ts: 4999 },
        { id: 'new-1', cardKey: k01, num: '01', track: 'en', direction: 'forward', rating: 3, responseMs: 1200, mode: 'flashcard', ts: 6000 },
      ],
      studySessions: [
        { id: 'old-s', mode: 'warmup', ts: 2000, durationMs: 20_000, totalItems: 10, correctItems: 10, detail: '旧热身' },
        { id: 'new-s', mode: 'practice', ts: 6500, durationMs: 30_000, totalItems: 8, correctItems: 8, detail: '新实战' },
      ],
      dailyQuests: {
        '2026-12-01:zh:old': {
          key: '2026-12-01:zh:old',
          date: '2026-12-01',
          track: 'zh',
          questId: 'old',
          mode: 'warmup',
          title: '旧关',
          completedAt: 3000,
          totalItems: 10,
          correctItems: 10,
          accuracy: 100,
          stars: 3,
        },
        '2026-12-01:zh:new': {
          key: '2026-12-01:zh:new',
          date: '2026-12-01',
          track: 'zh',
          questId: 'new',
          mode: 'speed',
          title: '新关',
          completedAt: 7000,
          totalItems: 10,
          correctItems: 9,
          accuracy: 90,
          stars: 3,
        },
      },
      overrides: {},
      settings,
    });

    // Merge clearedMac <- stalePhone
    const res1 = mergeSyncBundles(clearedMac, stalePhone);
    expect(res1.mergedBundle.progressResetAt).toBe(5000);
    expect(res1.mergedBundle.reviewLogs.map((l) => l.id)).toEqual(['new-1']);
    expect(res1.mergedBundle.studySessions?.map((s) => s.id)).toEqual(['new-s']);
    expect(Object.keys(res1.mergedBundle.dailyQuests ?? {})).toEqual(['2026-12-01:zh:new']);
    expect(res1.mergedBundle.dailyNotes?.['2026-12-01']?.content).toBe('保留复盘笔记');
    expect(res1.rebuiltCards[k00]).toBeUndefined();
    expect(res1.rebuiltCards[k01]?.reps).toBe(1);

    // Reverse direction (stalePhone <- clearedMac) must also wipe stale local data!
    const res2 = mergeSyncBundles(stalePhone, clearedMac);
    expect(res2.mergedBundle.progressResetAt).toBe(5000);
    expect(res2.summary.progressResetUpdated).toBe(true);
    expect(res2.mergedBundle.reviewLogs.map((l) => l.id)).toEqual(['new-1']);
    expect(res2.mergedBundle.studySessions?.map((s) => s.id)).toEqual(['new-s']);
    expect(Object.keys(res2.mergedBundle.dailyQuests ?? {})).toEqual(['2026-12-01:zh:new']);
    expect(res2.rebuiltCards[k00]).toBeUndefined();
    expect(res2.rebuiltCards[k01]?.reps).toBe(1);
    expect(coreBundlesEqual(res1.mergedBundle, res2.mergedBundle)).toBe(true);
  });

  it('merges mediaIndex LWW with delete tombstones, garbage collects stale assets, and is idempotent', () => {
    const img1 = 'data:image/webp;base64,IMG_ONE';
    const img2 = 'data:image/webp;base64,IMG_TWO';
    const h1 = hashDataUrl(img1);
    const h2 = hashDataUrl(img2);
    const settings = createDefaultSettings();

    const localMedia: Record<string, MediaAssetRecord> = {
      '01': { num: '01', hash: h1, dataUrl: img1, updatedAt: 1000 },
      '02': { num: '02', hash: h1, dataUrl: img1, updatedAt: 1000 },
    };
    const localBundle = buildSyncBundle({
      deviceId: 'mac',
      reviewLogs: [],
      overrides: {},
      mediaIndex: {
        '01': { hash: h1, updatedAt: 1000 },
        '02': { hash: h1, updatedAt: 1000 },
      },
      settings,
    });

    const incomingMedia: Record<string, MediaAssetRecord> = {
      '01': { num: '01', hash: h2, dataUrl: img2, updatedAt: 3000 },
    };
    const incomingBundle = buildSyncBundle({
      deviceId: 'iphone',
      reviewLogs: [],
      overrides: {},
      mediaIndex: {
        '01': { hash: h2, updatedAt: 3000 }, // updated image
        '02': { hash: '', updatedAt: 4000, deleted: true }, // deleted tombstone
      },
      settings,
    });

    const merged = mergeSyncBundles(localBundle, incomingBundle, localMedia, incomingMedia);
    expect(merged.mediaChanged).toBe(true);
    expect(merged.mergedBundle.mediaIndex['01']).toEqual({ hash: h2, updatedAt: 3000 });
    expect(merged.mergedBundle.mediaIndex['02']).toEqual({
      hash: '',
      updatedAt: 4000,
      deleted: true,
    });
    expect(merged.mergedMediaAssets['01']?.dataUrl).toBe(img2);
    expect(merged.mergedMediaAssets['02']).toBeUndefined(); // garbage collected!

    // Idempotency: merging identical V2 bundles + assets again yields mediaChanged === false
    const second = mergeSyncBundles(
      merged.mergedBundle,
      merged.mergedBundle,
      merged.mergedMediaAssets,
      merged.mergedMediaAssets
    );
    expect(second.mediaChanged).toBe(false);
    expect(second.mergedMediaAssets['01']?.dataUrl).toBe(img2);
    expect(second.mergedMediaAssets['02']).toBeUndefined();
  });

  it('is commutative / deterministic regardless of merge direction (A+B == B+A)', () => {
    const settings = createDefaultSettings();
    const k00 = makeCardKey('00', 'zh', 'forward');
    const imgA = 'data:image/webp;base64,AAA_DATA';
    const imgB = 'data:image/webp;base64,BBB_DATA';

    const mediaA: Record<string, MediaAssetRecord> = {
      '01': { num: '01', hash: hashDataUrl(imgA), dataUrl: imgA, updatedAt: 1000 },
    };
    const mediaB: Record<string, MediaAssetRecord> = {
      '02': { num: '02', hash: hashDataUrl(imgB), dataUrl: imgB, updatedAt: 2000 },
    };

    const bundleA = buildSyncBundle({
      deviceId: 'mac',
      reviewLogs: [
        { id: 'log-a', cardKey: k00, num: '00', track: 'zh', direction: 'forward', rating: 3, responseMs: 1300, mode: 'flashcard', ts: 1_700_000_000_000 },
      ],
      overrides: { '01': { num: '01', personalNote: 'A', updatedAt: 1000 } },
      mediaIndex: { '01': { hash: hashDataUrl(imgA), updatedAt: 1000 } },
      settings: { ...settings, dailyNewLimit: 10, updatedAt: 1000 },
      pegResetAt: { '03:zh': 1500 },
    });

    const bundleB = buildSyncBundle({
      deviceId: 'iphone',
      reviewLogs: [
        { id: 'log-b', cardKey: k00, num: '00', track: 'zh', direction: 'forward', rating: 4, responseMs: 900, mode: 'speed', ts: 1_700_000_060_000 },
      ],
      overrides: { '02': { num: '02', personalNote: 'B', updatedAt: 2000 } },
      mediaIndex: { '02': { hash: hashDataUrl(imgB), updatedAt: 2000 } },
      settings: { ...settings, dailyNewLimit: 18, updatedAt: 2000 },
      pegResetAt: { '03:zh': 2500 },
    });

    const ab = mergeSyncBundles(bundleA, bundleB, mediaA, mediaB);
    const ba = mergeSyncBundles(bundleB, bundleA, mediaB, mediaA);

    expect(coreBundlesEqual(ab.mergedBundle, ba.mergedBundle)).toBe(true);
    expect(ab.mergedMediaAssets).toEqual(ba.mergedMediaAssets);
    expect(ab.rebuiltCards[k00].reps).toBe(ba.rebuiltCards[k00].reps);
    expect(ab.rebuiltCards[k00].card.due.getTime()).toBe(ba.rebuiltCards[k00].card.due.getTime());
  });

  it('does NOT spuriously reset iPhone post-edit reviews when Mac absorbs override into pegsMarkdown and syncs back', () => {
    const settings = createDefaultSettings();
    const k09 = makeCardKey('09', 'zh', 'forward');

    // Step 1: iPhone edited peg 09 at t=2000 (via override), reset pegResetAt at 2000,
    // and then reviewed the NEW word on iPhone at t=3000.
    const iphoneBundle = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [
        {
          id: 'ios-new-word-review',
          cardKey: k09,
          num: '09',
          track: 'zh',
          direction: 'forward',
          rating: 4,
          responseMs: 900,
          mode: 'flashcard',
          ts: 3000,
        },
      ],
      overrides: {
        '09': { num: '09', zhWord: '菱角', personalNote: '绿色菱角', updatedAt: 2000 },
      },
      settings,
      pegsMarkdown: '- 09--灵鹫--soap (肥皂,/sop/,s-p)\n',
      pegsMarkdownUpdatedAt: 1000,
      pegResetAt: { '09:zh': 2000, '09:both': 2000 },
    });

    // Step 2: Mac synced at t=5000, wrote '菱角' into 数字桩.md, absorbed word override (keeping note),
    // and pushed updated pegsMarkdown + cleaned override back to Gist.
    const macAbsorbedBundle = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {
        '09': { num: '09', personalNote: '绿色菱角', updatedAt: 5000 },
      },
      settings,
      pegsMarkdown: '- 09--菱角--soap (肥皂,/sop/,s-p)\n',
      pegsMarkdownUpdatedAt: 5000,
      pegResetAt: { '09:zh': 2000, '09:both': 2000 },
    });

    // Step 3: iPhone pulls Mac's absorbed bundle at t=6000
    const roundTrip = mergeSyncBundles(iphoneBundle, macAbsorbedBundle);
    expect(roundTrip.mergedBundle.pegsMarkdown).toContain('09--菱角');
    expect(roundTrip.mergedBundle.overrides['09'].zhWord).toBeUndefined();
    expect(roundTrip.mergedBundle.overrides['09'].personalNote).toBe('绿色菱角');
    // Crucial: pegResetAt stayed at 2000 and review at t=3000 was NOT wiped!
    expect(roundTrip.mergedBundle.pegResetAt?.['09:zh']).toBe(2000);
    expect(roundTrip.rebuiltCards[k09]?.reps).toBe(1);
  });

  it('resolves offline conflicts between direct Mac markdown edit and iPhone override commutatively by timestamp', () => {
    const settings = createDefaultSettings();

    // Case A: Mac edited 数字桩.md directly at t=5000 (newer than iPhone override at t=2000)
    const macDirectEdit = buildSyncBundle({
      deviceId: 'mac-1',
      reviewLogs: [],
      overrides: {},
      settings,
      pegsMarkdown: '- 09--Mac新词--soap (肥皂,/sop/,s-p)\n',
      pegsMarkdownUpdatedAt: 5000,
      pegResetAt: { '09:zh': 5000, '09:both': 5000 },
    });

    const iphoneOlderEdit = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [],
      overrides: {
        '09': { num: '09', zhWord: 'iPhone旧词', personalNote: '保留笔记', updatedAt: 2000 },
      },
      settings,
      pegsMarkdown: '- 09--原词--soap (肥皂,/sop/,s-p)\n',
      pegsMarkdownUpdatedAt: 1000,
      pegResetAt: { '09:zh': 2000, '09:both': 2000 },
    });

    const ab = mergeSyncBundles(macDirectEdit, iphoneOlderEdit);
    const ba = mergeSyncBundles(iphoneOlderEdit, macDirectEdit);
    expect(coreBundlesEqual(ab.mergedBundle, ba.mergedBundle)).toBe(true);
    expect(ab.mergedBundle.pegsMarkdown).toContain('09--Mac新词');
    expect(ab.mergedBundle.overrides['09'].zhWord).toBeUndefined();
    expect(ab.mergedBundle.overrides['09'].personalNote).toBe('保留笔记');

    // Case B: iPhone edited override at t=7000 (strictly newer than Mac markdown edit at t=5000)
    const iphoneNewerEdit = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [],
      overrides: {
        '09': { num: '09', zhWord: 'iPhone最新词', updatedAt: 7000 },
      },
      settings,
      pegsMarkdown: '- 09--原词--soap (肥皂,/sop/,s-p)\n',
      pegsMarkdownUpdatedAt: 1000,
      pegResetAt: { '09:zh': 7000, '09:both': 7000 },
    });

    const ab2 = mergeSyncBundles(macDirectEdit, iphoneNewerEdit);
    const ba2 = mergeSyncBundles(iphoneNewerEdit, macDirectEdit);
    expect(coreBundlesEqual(ab2.mergedBundle, ba2.mergedBundle)).toBe(true);
    expect(ab2.mergedBundle.overrides['09'].zhWord).toBe('iPhone最新词');
  });
});

describe('gistSync V2 ETag, dual-file media & resilience', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns notModified on HTTP 304 using If-None-Match ETag with zero JSON parse', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 304,
        headers: { ETag: '"etag-v2-1"' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await pullFromGitHubGist(
      { token: 'ghp_test', gistId: 'gist-123', autoSync: true },
      { etag: '"etag-v2-1"', retryDelayMs: 0 }
    );

    expect(res.notModified).toBe(true);
    expect(res.exists).toBe(true);
    expect(res.bundle).toBeNull();
    expect(res.etag).toBe('"etag-v2-1"');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const reqInit = fetchMock.mock.calls[0][1] as { headers: Record<string, string> };
    expect(reqInit.headers['If-None-Match']).toBe('"etag-v2-1"');
  });

  it('pulls core bundle without fetching remote media file until fetchGistMediaFile is called', async () => {
    const coreBundle = buildSyncBundle({
      deviceId: 'mac',
      reviewLogs: [],
      overrides: {},
      mediaIndex: { '01': { hash: hashDataUrl('data:image/webp;base64,XYZ'), updatedAt: 1000 } },
      settings: createDefaultSettings(),
    });
    const mediaBundle = createSyncMediaBundle(
      {
        '01': {
          num: '01',
          hash: hashDataUrl('data:image/webp;base64,XYZ'),
          dataUrl: 'data:image/webp;base64,XYZ',
          updatedAt: 1000,
        },
      },
      1000
    );

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'gist-123',
            updated_at: '2026-12-02T01:00:00Z',
            files: {
              [GIST_SYNC_FILENAME]: { content: JSON.stringify(coreBundle), truncated: false },
              [GIST_MEDIA_FILENAME]: {
                truncated: true,
                raw_url: 'https://gist.githubusercontent.com/raw/media.json',
              },
            },
          }),
          { status: 200, headers: { ETag: '"etag-v2-2"' } }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(mediaBundle), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const pulled = await pullFromGitHubGist(
      { token: 'ghp_test', gistId: 'gist-123', autoSync: true },
      { retryDelayMs: 0 }
    );
    expect(pulled.exists).toBe(true);
    expect(pulled.etag).toBe('"etag-v2-2"');
    expect(pulled.hasRemoteMedia).toBe(true);
    expect(pulled.remoteMediaRawUrl).toBe('https://gist.githubusercontent.com/raw/media.json');
    expect(fetchMock).toHaveBeenCalledTimes(1); // Did NOT download media file yet!

    const fetchedMedia = await fetchGistMediaFile({
      rawUrl: pulled.remoteMediaRawUrl,
      inlineContent: pulled.remoteMediaInlineContent,
      truncated: pulled.remoteMediaTruncated,
      retryDelayMs: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchedMedia?.assets['01']?.dataUrl).toBe('data:image/webp;base64,XYZ');
  });

  it('pushes compact JSON (no indentation) and omits GIST_MEDIA_FILENAME when mediaBundle is not passed', async () => {
    const coreBundle = buildSyncBundle({
      deviceId: 'mac',
      reviewLogs: [],
      overrides: {},
      settings: createDefaultSettings(),
      embeddedMedia: {
        '01': { num: '01', hash: 'h1', dataUrl: 'data:image/webp;base64,SHOULD_STRIP', updatedAt: 10 },
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'gist-123', updated_at: '2026-12-02T02:00:00Z' }), {
        status: 200,
        headers: { ETag: '"etag-pushed"' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const pushed = await pushToGitHubGist(
      { token: 'ghp_test', gistId: 'gist-123', autoSync: true },
      coreBundle,
      { retryDelayMs: 0 }
    );

    expect(pushed.gistId).toBe('gist-123');
    expect(pushed.etag).toBe('"etag-pushed"');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
      files: Record<string, { content: string }>;
    };
    expect(body.files[GIST_MEDIA_FILENAME]).toBeUndefined();
    expect(body.files[GIST_SYNC_FILENAME].content).not.toContain('\n  ');
    expect(body.files[GIST_SYNC_FILENAME].content).not.toContain('SHOULD_STRIP');
  });

  it('retries once on transient HTTP 502 and does not retry on HTTP 401', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
      .mockResolvedValueOnce(
        new Response(null, { status: 304, headers: { ETag: '"etag-ok"' } })
      );
    vi.stubGlobal('fetch', fetchMock);

    const res = await pullFromGitHubGist(
      { token: 'ghp_test', gistId: 'gist-123', autoSync: true },
      { etag: '"etag-ok"', retryDelayMs: 0 }
    );
    expect(res.notModified).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 401 should fail immediately without retry
    const authFailMock = vi.fn().mockResolvedValue(new Response('Unauthorized', { status: 401 }));
    vi.stubGlobal('fetch', authFailMock);
    await expect(
      pullFromGitHubGist(
        { token: 'bad', gistId: 'gist-123', autoSync: true },
        { retryDelayMs: 0 }
      )
    ).rejects.toThrow(/Token/);
    expect(authFailMock).toHaveBeenCalledTimes(1);
  });
});

describe('Mac local bridge media & keepalive clients', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pulls and pushes SyncMediaBundleV2 and sends lightweight beacon flush', async () => {
    const mediaBundle = createSyncMediaBundle(
      {
        '03': {
          num: '03',
          hash: hashDataUrl('data:image/webp;base64,ABC'),
          dataUrl: 'data:image/webp;base64,ABC',
          updatedAt: 500,
        },
      },
      500
    );

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ exists: true, bundle: mediaBundle, mtimeMs: 900 }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, savedPath: '/tmp/sync-media.json', mtimeMs: 950 }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const pulled = await pullMacMedia('~/Downloads/Code/Memory/sync.json');
    expect(pulled.exists).toBe(true);
    expect(pulled.bundle?.assets['03']?.dataUrl).toBe('data:image/webp;base64,ABC');

    const pushed = await pushMacMedia(mediaBundle, '~/Downloads/Code/Memory/sync.json');
    expect(pushed.ok).toBe(true);

    const coreWithEmbedded = buildSyncBundle({
      deviceId: 'mac',
      reviewLogs: [],
      overrides: {},
      settings: createDefaultSettings(),
      embeddedMedia: mediaBundle.assets,
    });
    const flushed = await sendMacKeepaliveFlush(
      coreWithEmbedded,
      '~/Downloads/Code/Memory/sync.json'
    );
    expect(flushed).toBe(true);
    const flushBody = JSON.parse(fetchMock.mock.calls[2][1].body as string) as {
      mode: string;
      bundle: Record<string, unknown>;
    };
    expect(flushBody.mode).toBe('beacon');
    expect(flushBody.bundle.embeddedMedia).toBeUndefined();
    expect(fetchMock.mock.calls[2][1].keepalive).toBe(true);
  });

  it('respects deletedReviewLogIds tombstones so undone logs are not resurrected', () => {
    const key = makeCardKey('01', 'zh', 'forward');
    const log = {
      id: 'log-undone',
      cardKey: key,
      num: '01',
      track: 'zh' as const,
      direction: 'forward' as const,
      rating: 4 as const,
      responseMs: 900,
      mode: 'flashcard' as const,
      ts: 1000,
    };
    const localWithTombstone = buildSyncBundle({
      deviceId: 'mac',
      reviewLogs: [],
      deletedReviewLogIds: ['log-undone'],
      overrides: {},
      settings: createDefaultSettings(),
    });
    const remoteStillHasLog = buildSyncBundle({
      deviceId: 'iphone',
      reviewLogs: [log],
      overrides: {},
      settings: createDefaultSettings(),
    });

    const merged = mergeSyncBundles(localWithTombstone, remoteStillHasLog);
    expect(merged.mergedBundle.deletedReviewLogIds).toEqual(['log-undone']);
    expect(merged.mergedBundle.reviewLogs).toHaveLength(0);
    expect(merged.rebuiltCards[key]).toBeUndefined();
  });

  it('preserves post-edit reviews when Mac auto-writes markdown without Date.now wipe', () => {
    const key = makeCardKey('01', 'zh', 'forward');
    const logAfterMdEdit = {
      id: 'log-post-md',
      cardKey: key,
      num: '01',
      track: 'zh' as const,
      direction: 'forward' as const,
      rating: 4 as const,
      responseMs: 850,
      mode: 'flashcard' as const,
      ts: 5000,
    };
    const localOldMd = buildSyncBundle({
      deviceId: 'iphone',
      reviewLogs: [],
      overrides: {},
      settings: createDefaultSettings(),
      pegsMarkdown: '- 01--苹果--tie (领带,/taɪ/,t)\n',
      pegsMarkdownUpdatedAt: 1000,
      pegResetAt: { '01:zh': 1500 },
    });
    const incomingNewMd = buildSyncBundle({
      deviceId: 'mac',
      reviewLogs: [logAfterMdEdit],
      overrides: {},
      settings: createDefaultSettings(),
      pegsMarkdown: '- 01--红苹果--tie (领带,/taɪ/,t)\n',
      pegsMarkdownUpdatedAt: 2000,
      pegResetAt: {},
    });

    const merged = mergeSyncBundles(localOldMd, incomingNewMd);
    expect(merged.mergedBundle.pegResetAt?.['01:zh']).toBe(2000);
    expect(merged.mergedBundle.reviewLogs.map((l) => l.id)).toEqual(['log-post-md']);
  });

  it('breaks settings tie deterministically by planStartDate when both updatedAt === 0', () => {
    const bEarlier = buildSyncBundle({
      deviceId: 'dev-a',
      reviewLogs: [],
      overrides: {},
      settings: { ...createDefaultSettings(), planStartDate: '2026-11-01', updatedAt: 0 },
    });
    const bLater = buildSyncBundle({
      deviceId: 'dev-b',
      reviewLogs: [],
      overrides: {},
      settings: { ...createDefaultSettings(), planStartDate: '2026-12-01', updatedAt: 0 },
    });

    const m1 = mergeSyncBundles(bEarlier, bLater);
    const m2 = mergeSyncBundles(bLater, bEarlier);
    expect(m1.mergedBundle.settings.planStartDate).toBe('2026-11-01');
    expect(m2.mergedBundle.settings.planStartDate).toBe('2026-11-01');
  });

  it('sendMacKeepaliveFlush returns false when UTF-8 payload is >= 60_000 bytes', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const hugeNote = '字'.repeat(25_000); // ~75KB UTF-8
    const hugeBundle = buildSyncBundle({
      deviceId: 'mac',
      reviewLogs: [],
      overrides: { '01': { num: '01', personalNote: hugeNote, updatedAt: 1000 } },
      settings: createDefaultSettings(),
    });

    const ok = await sendMacKeepaliveFlush(hugeBundle, '~/Downloads/Code/Memory/sync.json');
    expect(ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
