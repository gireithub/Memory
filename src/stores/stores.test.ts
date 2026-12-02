import { beforeEach, describe, expect, it, vi } from 'vitest';

const storageMocks = vi.hoisted(() => ({
  clearAllProgress: vi.fn().mockResolvedValue(undefined),
  createDefaultSettings: () => ({
    primaryTrack: 'zh' as const,
    dailyNewLimit: 10,
    targetResponseMs: 1500,
    planStartDate: '2026-12-01',
    ttsAutoPlay: true,
    ttsRate: 0.95,
    ttsVoiceName: '',
    showTimerDuringCard: true,
    theme: 'system' as const,
    icloudSyncPath: '~/Downloads/Code/Memory/sync.json',
    autoSaveEnabled: true,
    updatedAt: 0,
  }),
  deleteMediaAsset: vi.fn().mockResolvedValue(undefined),
  deleteOverride: vi.fn().mockResolvedValue(undefined),
  loadLocalSnapshotMetas: vi.fn().mockResolvedValue([]),
  normalizeSyncPath: (p?: string) => p || '~/Downloads/Code/Memory/sync.json',
  replaceCardsStore: vi.fn().mockResolvedValue(undefined),
  saveCardAndLog: vi.fn().mockResolvedValue(undefined),
  saveDailyNote: vi.fn().mockResolvedValue(undefined),
  saveDailyQuest: vi.fn().mockResolvedValue(undefined),
  saveGistEtag: vi.fn().mockResolvedValue(undefined),
  saveGistSyncConfig: vi.fn().mockResolvedValue(undefined),
  saveLastSyncedAt: vi.fn().mockResolvedValue(undefined),
  saveMediaAsset: vi.fn().mockResolvedValue(undefined),
  saveMediaIndex: vi.fn().mockResolvedValue(undefined),
  saveOverride: vi.fn().mockResolvedValue(undefined),
  savePegResetAt: vi.fn().mockResolvedValue(undefined),
  savePegsMarkdown: vi.fn().mockResolvedValue(undefined),
  saveSettings: vi.fn().mockResolvedValue(undefined),
  saveStudySession: vi.fn().mockResolvedValue(undefined),
}));

const coordinatorMocks = vi.hoisted(() => ({
  scheduleAfterMutation: vi.fn(),
  broadcastStateUpdated: vi.fn(),
  savePreRestoreSnapshot: vi.fn().mockResolvedValue(undefined),
  saveTodayLocalSnapshot: vi.fn().mockResolvedValue(undefined),
  cancelPendingMacAutoSave: vi.fn(),
  setLastKnownSyncMtime: vi.fn(),
  setLastKnownPegsMdMtime: vi.fn(),
  syncMacNow: vi.fn(),
  syncGistNow: vi.fn(),
  retryMacAutoSave: vi.fn(),
  restoreFromBackup: vi.fn(),
  importSyncFile: vi.fn(),
}));

vi.mock('../core/storage', () => storageMocks);
vi.mock('../services/syncCoordinator', () => ({
  syncCoordinator: coordinatorMocks,
}));

import { buildCardLogIndex, computePegMastery, makeCardKey, makeResetKey } from '../core/fsrsEngine';
import { hashDataUrl } from '../core/syncSchema';
import { usePegStore } from './usePegStore';
import { useProgressStore } from './useProgressStore';
import { useSyncStore } from './useSyncStore';
import { useUiStore } from './useUiStore';

const SAMPLE_MD = [
  '- 0--鸡蛋--saw (锯子,/sɔ/,s)',
  '- 1--蜡烛--tie (领带,/taɪ/,t)',
  '- 09--灵鹫--soap (肥皂,/sop/,s-p)',
].join('\n');

const IMG_DATA = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

describe('Zustand domain stores', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePegStore.getState().hydrate({
      rawMarkdown: SAMPLE_MD,
      pegsMarkdownUpdatedAt: 1000,
      overrides: {},
      mediaAssets: {},
      mediaIndex: {},
    });
    useProgressStore.getState().hydrate({
      cards: {},
      reviewLogs: [],
      studySessions: [],
      dailyNotes: {},
      dailyQuests: {},
      pegResetAt: {},
      progressResetAt: 0,
    });
    useSyncStore.getState().hydrate({
      deviceId: 'test-dev',
      settings: storageMocks.createDefaultSettings(),
      gistConfig: { token: '', gistId: '', autoSync: true },
      gistEtag: null,
      lastSyncedAt: null,
      localBridge: { available: false },
    });
    useUiStore.getState().clearToasts();
    useUiStore.getState().setActiveTab('dashboard');
    useUiStore.getState().setEditingPegNum(null);
  });

  it('hydrates pegs with merged overrides and mediaAssets while keeping overrides image-free', () => {
    const hash = hashDataUrl(IMG_DATA);
    usePegStore.getState().hydrate({
      rawMarkdown: SAMPLE_MD,
      pegsMarkdownUpdatedAt: 2000,
      overrides: {
        '09': { num: '09', personalNote: '高山灵鹫', updatedAt: 2000 },
      },
      mediaAssets: {
        '09': { num: '09', hash, dataUrl: IMG_DATA, updatedAt: 2000 },
      },
      mediaIndex: {
        '09': { hash, updatedAt: 2000 },
      },
    });

    const state = usePegStore.getState();
    expect(state.hasPegLibrary).toBe(true);
    expect(state.basePegs).toHaveLength(3);
    expect(state.pegMap.get('09')?.personalNote).toBe('高山灵鹫');
    expect(state.pegMap.get('09')?.imageDataUrl).toBe(IMG_DATA);
    expect((state.overrides['09'] as Record<string, unknown>).imageDataUrl).toBeUndefined();
  });

  it('incrementally updates cardLogIndex in O(1) on every recordReview matching full buildCardLogIndex', async () => {
    const ratings = [3, 4, 2, 1, 3, 4, 3] as const;
    for (const rating of ratings) {
      await useProgressStore.getState().recordReview({
        num: '09',
        track: 'zh',
        direction: 'forward',
        rating,
        responseMs: 1100,
        mode: 'flashcard',
      });
    }

    const prog = useProgressStore.getState();
    const key = makeCardKey('09', 'zh', 'forward');
    expect(prog.reviewLogs).toHaveLength(7);
    expect(prog.cards[key]?.reps).toBe(7);

    // O(1) incremental index must keep only the last 6 ratings and match full buildCardLogIndex
    const summary = prog.cardLogIndex.get(key);
    expect(summary?.recentRatings).toEqual([4, 2, 1, 3, 4, 3]);
    expect(summary?.lastRating).toBe(3);

    const rebuiltIndex = buildCardLogIndex(prog.reviewLogs, prog.pegResetAt, prog.progressResetAt);
    expect(summary).toEqual(rebuiltIndex.get(key));

    const masteryIndexed = computePegMastery(
      '09',
      'zh',
      'forward',
      prog.cards,
      prog.reviewLogs,
      1500,
      Date.now(),
      false,
      prog.pegResetAt,
      prog.cardLogIndex,
      prog.progressResetAt
    );
    const masteryLinear = computePegMastery(
      '09',
      'zh',
      'forward',
      prog.cards,
      prog.reviewLogs,
      1500,
      Date.now(),
      false,
      prog.pegResetAt,
      undefined,
      prog.progressResetAt
    );
    expect(masteryIndexed).toEqual(masteryLinear);
    expect(storageMocks.saveCardAndLog).toHaveBeenCalledTimes(7);
    expect(coordinatorMocks.scheduleAfterMutation).toHaveBeenCalledTimes(7);
  });

  it('handles image add & delete tombstones in savePegOverride and auto-resets only changed word tracks', async () => {
    // Record reviews on both zh and en tracks for peg 09
    await useProgressStore.getState().recordReview({
      num: '09',
      track: 'zh',
      direction: 'forward',
      rating: 4,
      responseMs: 900,
      mode: 'flashcard',
    });
    await useProgressStore.getState().recordReview({
      num: '09',
      track: 'en',
      direction: 'forward',
      rating: 4,
      responseMs: 950,
      mode: 'flashcard',
    });

    // Flag weak on both zh and en independently
    await usePegStore.getState().togglePegWeakTrack('09', 'zh');
    await usePegStore.getState().togglePegWeakTrack('09', 'en');
    expect(usePegStore.getState().pegMap.get('09')?.flaggedWeakTracks).toEqual({
      zh: true,
      en: true,
      both: false,
    });

    // Add image + change zhWord -> should reset zh & both, keep en intact!
    await usePegStore.getState().savePegOverride('09', {
      zhWord: '菱角',
      imageDataUrl: IMG_DATA,
    });

    const pegStateAfterAdd = usePegStore.getState();
    const progStateAfterEdit = useProgressStore.getState();

    expect(pegStateAfterAdd.pegMap.get('09')?.zhWord).toBe('菱角');
    expect(pegStateAfterAdd.pegMap.get('09')?.imageDataUrl).toBe(IMG_DATA);
    expect((pegStateAfterAdd.overrides['09'] as Record<string, unknown>).imageDataUrl).toBeUndefined();
    expect(pegStateAfterAdd.mediaIndex['09']?.hash).toBe(hashDataUrl(IMG_DATA));
    expect(pegStateAfterAdd.mediaIndex['09']?.deleted).toBeUndefined();
    expect(storageMocks.saveMediaAsset).toHaveBeenCalledTimes(1);
    expect(coordinatorMocks.scheduleAfterMutation).toHaveBeenLastCalledWith({ mediaChanged: true });

    // zh & both reset timestamps set; zh card reset to unseen; en card preserved!
    expect(progStateAfterEdit.pegResetAt[makeResetKey('09', 'zh')]).toBeGreaterThan(0);
    expect(progStateAfterEdit.pegResetAt[makeResetKey('09', 'both')]).toBeGreaterThan(0);
    expect(progStateAfterEdit.pegResetAt[makeResetKey('09', 'en')]).toBeUndefined();
    expect(progStateAfterEdit.cards[makeCardKey('09', 'zh', 'forward')]).toBeUndefined();
    expect(progStateAfterEdit.cards[makeCardKey('09', 'en', 'forward')]?.reps).toBe(1);
    // zh weak flag cleared on reset, en weak flag preserved!
    expect(pegStateAfterAdd.pegMap.get('09')?.flaggedWeakTracks).toEqual({
      zh: false,
      en: true,
      both: false,
    });

    // Delete image -> tombstone created, mediaAssets entry removed
    await usePegStore.getState().savePegOverride('09', { imageDataUrl: undefined });
    const pegStateAfterDel = usePegStore.getState();
    expect(pegStateAfterDel.mediaAssets['09']).toBeUndefined();
    expect(pegStateAfterDel.pegMap.get('09')?.imageDataUrl).toBeUndefined();
    expect(pegStateAfterDel.mediaIndex['09']?.deleted).toBe(true);
    expect(pegStateAfterDel.mediaIndex['09']?.hash).toBe('');
    expect(storageMocks.deleteMediaAsset).toHaveBeenCalledWith('09');
  });

  it('keeps weak flags strictly isolated per track via togglePegWeakTrack and flagPegsWeak', async () => {
    const first = await usePegStore.getState().togglePegWeakTrack('0', 'en');
    expect(first).toBe(true);
    expect(usePegStore.getState().pegMap.get('0')?.flaggedWeakTracks).toEqual({
      zh: false,
      en: true,
      both: false,
    });

    await usePegStore.getState().flagPegsWeak(['0', '1'], 'zh');
    expect(usePegStore.getState().pegMap.get('0')?.flaggedWeakTracks).toEqual({
      zh: true,
      en: true,
      both: false,
    });
    expect(usePegStore.getState().pegMap.get('1')?.flaggedWeakTracks).toEqual({
      zh: true,
      en: false,
      both: false,
    });

    const toggledOff = await usePegStore.getState().togglePegWeakTrack('0', 'en');
    expect(toggledOff).toBe(false);
    expect(usePegStore.getState().pegMap.get('0')?.flaggedWeakTracks).toEqual({
      zh: true,
      en: false,
      both: false,
    });
  });

  it('sets progressResetAt watermark on resetAllProgress while preserving dailyNotes and scheduling sync', async () => {
    await useProgressStore.getState().recordReview({
      num: '0',
      track: 'zh',
      direction: 'forward',
      rating: 3,
      responseMs: 1200,
      mode: 'flashcard',
    });
    await useProgressStore.getState().saveDailyStudyNote('2026-12-01', '今日复盘');

    await useProgressStore.getState().resetAllProgress();

    const prog = useProgressStore.getState();
    expect(prog.progressResetAt).toBeGreaterThan(0);
    expect(prog.reviewLogs).toEqual([]);
    expect(prog.cards).toEqual({});
    expect(prog.cardLogIndex.size).toBe(0);
    expect(prog.studySessions).toEqual([]);
    expect(prog.dailyQuests).toEqual({});
    expect(prog.dailyNotes['2026-12-01']?.content).toBe('今日复盘');
    expect(coordinatorMocks.savePreRestoreSnapshot).toHaveBeenCalledTimes(1);
    expect(storageMocks.clearAllProgress).toHaveBeenCalledWith(prog.progressResetAt);
    expect(coordinatorMocks.scheduleAfterMutation).toHaveBeenCalled();
  });

  it('manages UI tabs, mobileTrainingActive reset, and monotonic toast IDs cleanly', () => {
    const ui = useUiStore.getState();
    ui.setActiveTab('train');
    ui.setMobileTrainingActive(true);
    expect(useUiStore.getState().mobileTrainingActive).toBe(true);

    ui.setActiveTab('dashboard');
    expect(useUiStore.getState().mobileTrainingActive).toBe(false);

    ui.toast('one');
    ui.toast('two');
    ui.toast('three');
    ui.toast('four');
    ui.toast('five');
    const toasts = useUiStore.getState().toasts;
    expect(toasts).toHaveLength(4);
    expect(toasts.map((t) => t.message)).toEqual(['two', 'three', 'four', 'five']);
    expect(new Set(toasts.map((t) => t.id)).size).toBe(4);

    ui.dismissToast(toasts[0].id);
    expect(useUiStore.getState().toasts).toHaveLength(3);
  });
});
