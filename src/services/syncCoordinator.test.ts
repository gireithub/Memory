import { describe, expect, it, vi } from 'vitest';
import { makeCardKey } from '../core/fsrsEngine';
import { createDefaultSettings } from '../core/storage';
import { buildSyncBundle } from '../core/syncEngine';
import { createSyncMediaBundle, hashDataUrl } from '../core/syncSchema';
import {
  createSyncCoordinator,
  type AppliedSyncState,
  type CoordinatorSnapshot,
  type SyncCoordinatorDeps,
} from './syncCoordinator';
import type { MediaAssetRecord } from '../types/peg';

const IMG_A = 'data:image/webp;base64,AAA_IMAGE_DATA';
const IMG_B = 'data:image/webp;base64,BBB_IMAGE_DATA';

function createTestHarness(initial?: Partial<CoordinatorSnapshot>) {
  let state: CoordinatorSnapshot = {
    deviceId: 'mac-test',
    cards: {},
    reviewLogs: [],
    overrides: {},
    mediaAssets: {},
    mediaIndex: {},
    settings: { ...createDefaultSettings(), updatedAt: 1000 },
    rawMarkdown: '',
    pegsMarkdownUpdatedAt: 0,
    studySessions: [],
    dailyNotes: {},
    dailyQuests: {},
    pegResetAt: {},
    progressResetAt: 0,
    gistConfig: { token: 'ghp_test', gistId: 'gist-1', autoSync: true },
    gistEtag: '"etag-1"',
    localBridge: { available: true, syncFileExists: true },
    ...initial,
  };

  const mocks = {
    persistMergedState: vi.fn().mockResolvedValue(undefined),
    saveLastSyncedAt: vi.fn().mockResolvedValue(undefined),
    saveGistSyncConfig: vi.fn().mockResolvedValue(undefined),
    saveGistEtag: vi.fn().mockResolvedValue(undefined),
    saveGistDirtyFlags: vi.fn().mockResolvedValue(undefined),
    saveLocalSnapshot: vi.fn().mockResolvedValue(undefined),
    saveLocalGfsSnapshots: vi.fn().mockResolvedValue(undefined),
    getLocalSnapshotPayload: vi.fn().mockResolvedValue(undefined),
    loadAllLocalData: vi.fn(),
    pullFromMacICloud: vi.fn().mockResolvedValue({ exists: false, bundle: null }),
    pushToMacICloud: vi.fn().mockResolvedValue({ ok: true, savedPath: '/tmp/sync.json', mtimeMs: 100 }),
    pullMacMedia: vi.fn().mockResolvedValue({ exists: false, bundle: null }),
    pushMacMedia: vi.fn().mockResolvedValue({ ok: true, savedPath: '/tmp/sync-media.json', mtimeMs: 100 }),
    sendMacKeepaliveFlush: vi.fn().mockResolvedValue(true),
    restoreMacBackupFile: vi.fn(),
    writePegsMdToProject: vi.fn().mockResolvedValue({
      ok: true,
      count: 110,
      path: '/tmp/数字桩.md',
      mtimeMs: 9999,
    }),
    setDiskMarkdown: vi.fn((md: string | null) => {
      state = { ...state, diskMarkdown: md };
    }),
    pullFromGitHubGist: vi.fn().mockResolvedValue({
      exists: true,
      notModified: true,
      gistId: 'gist-1',
      bundle: null,
      etag: '"etag-1"',
    }),
    pushToGitHubGist: vi.fn().mockResolvedValue({
      gistId: 'gist-1',
      updatedAt: Date.now(),
      etag: '"etag-2"',
    }),
    fetchGistMediaFile: vi.fn().mockResolvedValue(null),
    setAutoSaveState: vi.fn(),
    setGistSyncState: vi.fn(),
    setCorruptedSyncInfo: vi.fn(),
    setLastSyncedAt: vi.fn(),
    setGistEtag: vi.fn((etag: string | null) => {
      state = { ...state, gistEtag: etag };
    }),
    setGistConfig: vi.fn((cfg) => {
      state = { ...state, gistConfig: cfg };
    }),
    refreshBackups: vi.fn().mockResolvedValue(undefined),
    toast: vi.fn(),
  };

  const applyMergedState = vi.fn((next: AppliedSyncState) => {
    state = {
      ...state,
      ...next,
    };
  });

  const deps: Partial<SyncCoordinatorDeps> = {
    getSnapshot: () => state,
    applyMergedState,
    ...mocks,
    createBroadcastChannel: () => null,
    macDebounceMs: 10,
    gistDebounceMs: 20,
    localSnapshotDebounceMs: 20,
  };

  const coordinator = createSyncCoordinator(deps);

  return {
    coordinator,
    mocks,
    applyMergedState,
    getState: () => state,
    setState: (patch: Partial<CoordinatorSnapshot>) => {
      state = { ...state, ...patch };
    },
  };
}

describe('syncCoordinator', () => {
  it('strictly serializes concurrent Mac and Gist syncs with zero overlap and writes Gist changes back to Mac', async () => {
    const timeline: string[] = [];
    const k00 = makeCardKey('00', 'zh', 'forward');

    const remoteGistBundle = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [
        {
          id: 'ios-log-1',
          cardKey: k00,
          num: '00',
          track: 'zh',
          direction: 'forward',
          rating: 4,
          responseMs: 900,
          mode: 'flashcard',
          ts: 2000,
        },
      ],
      overrides: {},
      settings: { ...createDefaultSettings(), updatedAt: 1000 },
    });

    const harness = createTestHarness();
    let inFlightCount = 0;
    let maxConcurrency = 0;

    const trackStart = (label: string) => {
      inFlightCount += 1;
      maxConcurrency = Math.max(maxConcurrency, inFlightCount);
      timeline.push(`${label}:start`);
    };
    const trackEnd = (label: string) => {
      timeline.push(`${label}:end`);
      inFlightCount -= 1;
    };

    harness.mocks.pullFromMacICloud.mockImplementation(async () => {
      trackStart('mac');
      await new Promise((r) => setTimeout(r, 25));
      trackEnd('mac');
      return { exists: false, bundle: null };
    });

    harness.mocks.pullFromGitHubGist.mockImplementation(async () => {
      trackStart('gist');
      await new Promise((r) => setTimeout(r, 20));
      trackEnd('gist');
      return {
        exists: true,
        gistId: 'gist-1',
        bundle: remoteGistBundle,
        etag: '"etag-remote"',
        hasRemoteMedia: false,
      };
    });

    // Fire both Mac and Gist concurrently
    await Promise.all([
      harness.coordinator.syncMacNow({ silent: true }),
      harness.coordinator.syncGistNow({ silent: true }),
    ]);

    expect(maxConcurrency).toBe(1);
    // Mac finishes completely before Gist starts, and Gist remote changes trigger follow-up Mac write-back
    expect(timeline).toEqual([
      'mac:start',
      'mac:end',
      'gist:start',
      'gist:end',
      'mac:start',
      'mac:end',
    ]);
    expect(harness.getState().reviewLogs.map((l) => l.id)).toEqual(['ios-log-1']);
    expect(harness.mocks.pushToMacICloud).toHaveBeenCalledTimes(2);
    harness.coordinator.dispose();
  });

  it('skips merge, media fetch, and push on Gist HTTP 304 Not Modified when no local mutations are pending', async () => {
    const harness = createTestHarness({ gistEtag: '"etag-clean"' });
    harness.mocks.pullFromGitHubGist.mockResolvedValue({
      exists: true,
      notModified: true,
      gistId: 'gist-1',
      bundle: null,
      etag: '"etag-clean"',
    });

    const summary = await harness.coordinator.syncGistNow({ reason: 'focus', silent: true });
    expect(summary.addedLogs).toBe(0);
    expect(harness.mocks.pullFromGitHubGist).toHaveBeenCalledWith(
      harness.getState().gistConfig,
      { etag: '"etag-clean"' }
    );
    expect(harness.mocks.fetchGistMediaFile).not.toHaveBeenCalled();
    expect(harness.mocks.pushToGitHubGist).not.toHaveBeenCalled();
    expect(harness.mocks.persistMergedState).not.toHaveBeenCalled();
    harness.coordinator.dispose();
  });

  it('makes ZERO media requests when local and remote mediaIndex hashes match on both Mac and Gist', async () => {
    const hA = hashDataUrl(IMG_A);
    const localMedia: Record<string, MediaAssetRecord> = {
      '01': { num: '01', hash: hA, dataUrl: IMG_A, updatedAt: 1000 },
    };
    const sharedSettings = { ...createDefaultSettings(), updatedAt: 1000 };
    const remoteCoreWithSameMedia = buildSyncBundle({
      deviceId: 'iphone',
      reviewLogs: [
        {
          id: 'r1',
          cardKey: makeCardKey('01', 'zh', 'forward'),
          num: '01',
          track: 'zh',
          direction: 'forward',
          rating: 3,
          responseMs: 1200,
          mode: 'flashcard',
          ts: 3000,
        },
      ],
      overrides: {},
      mediaIndex: { '01': { hash: hA, updatedAt: 1000 } },
      settings: sharedSettings,
    });

    const harness = createTestHarness({
      mediaAssets: localMedia,
      mediaIndex: { '01': { hash: hA, updatedAt: 1000 } },
      settings: sharedSettings,
    });

    harness.mocks.pullFromMacICloud.mockResolvedValue({
      exists: true,
      bundle: remoteCoreWithSameMedia,
      mtimeMs: 3000,
    });
    harness.mocks.pullFromGitHubGist.mockResolvedValue({
      exists: true,
      gistId: 'gist-1',
      bundle: remoteCoreWithSameMedia,
      etag: '"etag-same-media"',
      hasRemoteMedia: true,
      remoteMediaRawUrl: 'https://example.com/media.json',
    });

    await harness.coordinator.syncMacNow({ silent: true });
    expect(harness.mocks.pullMacMedia).not.toHaveBeenCalled();
    expect(harness.mocks.pushMacMedia).not.toHaveBeenCalled();

    await harness.coordinator.syncGistNow({ silent: true });
    expect(harness.mocks.fetchGistMediaFile).not.toHaveBeenCalled();
    // If Gist push is skipped or called, mediaBundle must never be pushed when hashes match
    for (const call of harness.mocks.pushToGitHubGist.mock.calls) {
      expect(call[2]).toBeUndefined();
    }
    harness.coordinator.dispose();
  });

  it('pulls remote media ONLY when mediaIndex hash differs and pushes media ONLY when local media changed', async () => {
    const hA = hashDataUrl(IMG_A);
    const hB = hashDataUrl(IMG_B);
    const sharedSettings = { ...createDefaultSettings(), updatedAt: 1000 };

    const harness = createTestHarness({
      mediaAssets: {
        '01': { num: '01', hash: hA, dataUrl: IMG_A, updatedAt: 1000 },
        '02': { num: '02', hash: hA, dataUrl: IMG_A, updatedAt: 5000 }, // local newer than remote
      },
      mediaIndex: {
        '01': { hash: hA, updatedAt: 1000 },
        '02': { hash: hA, updatedAt: 5000 },
      },
      settings: sharedSettings,
      localBridge: { available: false },
    });

    const remoteCore = buildSyncBundle({
      deviceId: 'iphone',
      reviewLogs: [],
      overrides: {},
      mediaIndex: {
        '01': { hash: hB, updatedAt: 4000 }, // remote newer -> must pull
      },
      settings: sharedSettings,
    });

    harness.mocks.pullFromGitHubGist.mockResolvedValue({
      exists: true,
      gistId: 'gist-1',
      bundle: remoteCore,
      etag: '"etag-media-diff"',
      hasRemoteMedia: true,
      remoteMediaRawUrl: 'https://example.com/media.json',
    });

    harness.mocks.fetchGistMediaFile.mockResolvedValue(
      createSyncMediaBundle(
        {
          '01': { num: '01', hash: hB, dataUrl: IMG_B, updatedAt: 4000 },
        },
        4000
      )
    );

    await harness.coordinator.syncGistNow({ silent: true });

    expect(harness.mocks.fetchGistMediaFile).toHaveBeenCalledTimes(1);
    expect(harness.getState().mediaAssets['01']?.dataUrl).toBe(IMG_B);
    expect(harness.getState().mediaAssets['02']?.dataUrl).toBe(IMG_A);

    expect(harness.mocks.pushToGitHubGist).toHaveBeenCalledTimes(1);
    const pushOpts = harness.mocks.pushToGitHubGist.mock.calls[0][2] as {
      mediaBundle?: { assets: Record<string, MediaAssetRecord> };
    };
    expect(pushOpts?.mediaBundle?.assets['01']?.dataUrl).toBe(IMG_B);
    expect(pushOpts?.mediaBundle?.assets['02']?.dataUrl).toBe(IMG_A);
    harness.coordinator.dispose();
  });

  it('prevents cleared progress from resurrecting when remote Gist still contains pre-reset logs', async () => {
    const k00 = makeCardKey('00', 'zh', 'forward');
    const sharedSettings = { ...createDefaultSettings(), updatedAt: 1000 };

    const harness = createTestHarness({
      reviewLogs: [],
      progressResetAt: 5000,
      settings: sharedSettings,
      localBridge: { available: false },
    });

    const staleRemoteBundle = buildSyncBundle({
      deviceId: 'iphone-stale',
      reviewLogs: [
        {
          id: 'stale-1',
          cardKey: k00,
          num: '00',
          track: 'zh',
          direction: 'forward',
          rating: 3,
          responseMs: 1200,
          mode: 'flashcard',
          ts: 2000,
        },
      ],
      overrides: {},
      settings: sharedSettings,
    });

    harness.mocks.pullFromGitHubGist.mockResolvedValue({
      exists: true,
      gistId: 'gist-1',
      bundle: staleRemoteBundle,
      etag: '"etag-stale"',
      hasRemoteMedia: false,
    });

    await harness.coordinator.syncGistNow({ silent: true });

    expect(harness.getState().reviewLogs).toEqual([]);
    expect(harness.getState().progressResetAt).toBe(5000);
    expect(harness.mocks.pushToGitHubGist).toHaveBeenCalledTimes(1);
    const pushedBundle = harness.mocks.pushToGitHubGist.mock.calls[0][1];
    expect(pushedBundle.progressResetAt).toBe(5000);
    expect(pushedBundle.reviewLogs).toEqual([]);
    harness.coordinator.dispose();
  });

  it('flushes directly via keepalive beacon on pagehide without issuing a blocking GET first', () => {
    const harness = createTestHarness();

    // Nothing dirty yet -> no beacon sent
    expect(harness.coordinator.flushOnPageHide()).toBe(false);
    expect(harness.mocks.sendMacKeepaliveFlush).not.toHaveBeenCalled();

    // Mark local mutation -> flushOnPageHide sends beacon directly, 0 GET calls!
    harness.coordinator.scheduleAfterMutation();
    expect(harness.coordinator.flushOnPageHide()).toBe(true);
    expect(harness.mocks.pullFromMacICloud).not.toHaveBeenCalled();
    expect(harness.mocks.sendMacKeepaliveFlush).toHaveBeenCalledTimes(1);
    const [bundle, syncPath] = harness.mocks.sendMacKeepaliveFlush.mock.calls[0];
    expect(bundle.version).toBe(2);
    expect(bundle.embeddedMedia).toBeUndefined();
    expect(syncPath).toBe(harness.getState().settings.icloudSyncPath);

    // Calling again immediately is a no-op because dirty flag was cleared
    expect(harness.coordinator.flushOnPageHide()).toBe(false);
    harness.coordinator.dispose();
  });

  it('reloads from IDB on cross-tab BroadcastChannel message without triggering a sync push loop', async () => {
    let channelInstance: {
      onmessage: ((ev: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    } | null = null;

    const harness = createTestHarness({ localBridge: { available: true } });
    const k01 = makeCardKey('01', 'zh', 'forward');
    const reloadedLog = {
      id: 'other-tab-log',
      cardKey: k01,
      num: '01',
      track: 'zh' as const,
      direction: 'forward' as const,
      rating: 4 as const,
      responseMs: 1000,
      mode: 'flashcard' as const,
      ts: 8000,
    };

    const customCoord = createSyncCoordinator({
      getSnapshot: harness.getState,
      applyMergedState: harness.applyMergedState,
      ...harness.mocks,
      loadAllLocalData: vi.fn().mockResolvedValue({
        deviceId: 'mac-test',
        cards: {},
        reviewLogs: [reloadedLog],
        overrides: {},
        mediaAssets: {},
        mediaIndex: {},
        settings: harness.getState().settings,
        lastSyncedAt: 8000,
        pegsMarkdown: null,
        pegsMarkdownUpdatedAt: 0,
        studySessions: [],
        dailyNotes: {},
        dailyQuests: {},
        pegResetAt: {},
        progressResetAt: 0,
        gistConfig: harness.getState().gistConfig,
        gistEtag: '"etag-1"',
      }),
      createBroadcastChannel: () => {
        channelInstance = {
          onmessage: null,
          postMessage: vi.fn(),
          close: vi.fn(),
        };
        return channelInstance as unknown as BroadcastChannel;
      },
    });

    customCoord.startBroadcastListener();
    expect(channelInstance).not.toBeNull();

    // Simulate another tab posting state-updated
    channelInstance!.onmessage?.({
      data: { type: 'state-updated', senderTabId: 'tab-other', ts: 8000 },
    } as MessageEvent);

    // Wait for queued reload task to settle
    await customCoord.enqueue(async () => {});

    expect(harness.getState().reviewLogs.map((l) => l.id)).toEqual(['other-tab-log']);
    expect(harness.mocks.pushToMacICloud).not.toHaveBeenCalled();
    expect(harness.mocks.pushToGitHubGist).not.toHaveBeenCalled();
    customCoord.dispose();
    harness.coordinator.dispose();
  });

  it('overwrites remote Gist directly on restoreFromBackup when Gist auto-sync is enabled', async () => {
    const k00 = makeCardKey('00', 'zh', 'forward');
    const restoredLog = {
      id: 'restored-1',
      cardKey: k00,
      num: '00',
      track: 'zh' as const,
      direction: 'forward' as const,
      rating: 4 as const,
      responseMs: 900,
      mode: 'flashcard' as const,
      ts: 2000,
    };

    // Current device had accidentally cleared progress (progressResetAt: 9000, reviewLogs: [])
    const harness = createTestHarness({
      reviewLogs: [],
      progressResetAt: 9000,
      localBridge: { available: false },
      gistConfig: { token: 'ghp_test', gistId: 'gist-1', autoSync: true },
    });

    const snapshotBundle = buildSyncBundle({
      deviceId: 'iphone-old',
      reviewLogs: [restoredLog],
      overrides: {},
      settings: harness.getState().settings,
      progressResetAt: 0,
    });

    harness.mocks.getLocalSnapshotPayload.mockResolvedValue(snapshotBundle);
    harness.mocks.pushToGitHubGist.mockResolvedValue({
      gistId: 'gist-1',
      updatedAt: 10000,
      etag: '"etag-restored"',
    });

    await harness.coordinator.restoreFromBackup('browser-local', 'safety-1000-pre-reset');

    // Local state restored
    expect(harness.getState().reviewLogs.map((l) => l.id)).toEqual(['restored-1']);
    expect(harness.getState().progressResetAt).toBe(0);

    // Gist overwritten directly WITHOUT pulling/merging the newer remote reset watermark
    expect(harness.mocks.pullFromGitHubGist).not.toHaveBeenCalled();
    expect(harness.mocks.pushToGitHubGist).toHaveBeenCalledTimes(1);
    const pushedBundle = harness.mocks.pushToGitHubGist.mock.calls[0][1];
    expect(pushedBundle.reviewLogs.map((l: { id: string }) => l.id)).toEqual(['restored-1']);
    expect(pushedBundle.progressResetAt).toBeUndefined();
    expect(harness.mocks.saveGistEtag).toHaveBeenCalledWith('"etag-restored"');
    harness.coordinator.dispose();
  });

  it('keeps local restore intact if overwriting remote Gist fails offline', async () => {
    const k00 = makeCardKey('00', 'zh', 'forward');
    const harness = createTestHarness({
      reviewLogs: [],
      progressResetAt: 9000,
      localBridge: { available: false },
      gistConfig: { token: 'ghp_test', gistId: 'gist-1', autoSync: true },
    });

    const snapshotBundle = buildSyncBundle({
      deviceId: 'iphone-old',
      reviewLogs: [
        {
          id: 'restored-offline',
          cardKey: k00,
          num: '00',
          track: 'zh',
          direction: 'forward',
          rating: 3,
          responseMs: 1100,
          mode: 'flashcard',
          ts: 3000,
        },
      ],
      overrides: {},
      settings: harness.getState().settings,
    });

    harness.mocks.getLocalSnapshotPayload.mockResolvedValue(snapshotBundle);
    harness.mocks.pushToGitHubGist.mockRejectedValue(new Error('网络已断开'));

    await expect(
      harness.coordinator.restoreFromBackup('browser-local', 'safety-2000-manual')
    ).resolves.toBeUndefined();

    expect(harness.getState().reviewLogs.map((l) => l.id)).toEqual(['restored-offline']);
    expect(harness.mocks.setGistSyncState).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'error', errorMessage: '网络已断开' })
    );
    expect(harness.mocks.toast).toHaveBeenCalledWith(
      expect.stringContaining('覆盖云端 Gist 失败'),
      'error'
    );
    harness.coordinator.dispose();
  });

  it('auto-writes 数字桩.md and absorbs word overrides when Gist pulls iPhone word edits with autoSaveEnabled', async () => {
    const baseMd = [
      '# 数字桩总表',
      '- 0--蛋--sea (大海,/si/,s)',
      '- 01--轮椅--seed (种子,/sid/,s-d)',
    ].join('\n');

    const harness = createTestHarness({
      rawMarkdown: baseMd,
      diskMarkdown: baseMd,
      pegsMarkdownUpdatedAt: 1000,
      localBridge: { available: true, syncFileExists: true, pegsMdExists: true },
      settings: { ...createDefaultSettings(), autoSaveEnabled: true, updatedAt: 1000 },
    });

    const iphoneRemote = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [],
      overrides: {
        '01': {
          num: '01',
          zhWord: '小轮椅',
          personalNote: '电动轮椅飞驰',
          flaggedWeakTracks: { zh: true },
          updatedAt: 5000,
        },
      },
      settings: harness.getState().settings,
      pegsMarkdown: baseMd,
      pegsMarkdownUpdatedAt: 1000,
    });

    harness.mocks.pullFromGitHubGist.mockResolvedValue({
      exists: true,
      gistId: 'gist-1',
      bundle: iphoneRemote,
      etag: '"etag-iphone-edit"',
      hasRemoteMedia: false,
    });

    await harness.coordinator.syncGistNow({ reason: 'focus', silent: true });

    // Wrote updated markdown to project root 数字桩.md
    expect(harness.mocks.writePegsMdToProject).toHaveBeenCalledTimes(1);
    const writtenMd = harness.mocks.writePegsMdToProject.mock.calls[0][0] as string;
    expect(writtenMd).toContain('- 01--小轮椅--seed (种子,/sid/,s-d)');

    // Absorbed word fields out of overrides while preserving personalNote & flaggedWeakTracks
    expect(harness.getState().rawMarkdown).toContain('- 01--小轮椅--seed');
    expect(harness.getState().diskMarkdown).toContain('- 01--小轮椅--seed');
    expect(harness.getState().overrides['01'].zhWord).toBeUndefined();
    expect(harness.getState().overrides['01'].personalNote).toBe('电动轮椅飞驰');
    expect(harness.getState().overrides['01'].flaggedWeakTracks).toEqual({ zh: true });

    // Pushed absorbed markdown + cleaned override back to Gist and Mac sync.json
    expect(harness.mocks.pushToGitHubGist).toHaveBeenCalledTimes(1);
    const pushedGistBundle = harness.mocks.pushToGitHubGist.mock.calls[0][1];
    expect(pushedGistBundle.pegsMarkdown).toContain('- 01--小轮椅--seed');
    expect(pushedGistBundle.overrides['01'].zhWord).toBeUndefined();
    expect(harness.mocks.pushToMacICloud).toHaveBeenCalled();

    // Notified user with changed peg num
    expect(harness.mocks.toast).toHaveBeenCalledWith(
      expect.stringContaining('已自动同步更新 数字桩.md（01）'),
      'success'
    );
    harness.coordinator.dispose();
  });

  it('does NOT auto-write 数字桩.md when autoSaveEnabled is false, leaving overrides pending for one-click write', async () => {
    const baseMd = [
      '- 0--蛋--sea (大海,/si/,s)',
      '- 01--轮椅--seed (种子,/sid/,s-d)',
    ].join('\n');

    const harness = createTestHarness({
      rawMarkdown: baseMd,
      diskMarkdown: baseMd,
      pegsMarkdownUpdatedAt: 1000,
      localBridge: { available: true, syncFileExists: true, pegsMdExists: true },
      settings: { ...createDefaultSettings(), autoSaveEnabled: false, updatedAt: 1000 },
    });

    const iphoneRemote = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [],
      overrides: {
        '01': { num: '01', zhWord: '小轮椅', updatedAt: 5000 },
      },
      settings: { ...createDefaultSettings(), autoSaveEnabled: false, updatedAt: 1000 },
      pegsMarkdown: baseMd,
      pegsMarkdownUpdatedAt: 1000,
    });

    harness.mocks.pullFromGitHubGist.mockResolvedValue({
      exists: true,
      gistId: 'gist-1',
      bundle: iphoneRemote,
      etag: '"etag-no-autosave"',
      hasRemoteMedia: false,
    });

    await harness.coordinator.syncGistNow({ reason: 'focus', silent: true });

    expect(harness.mocks.writePegsMdToProject).not.toHaveBeenCalled();
    expect(harness.getState().overrides['01'].zhWord).toBe('小轮椅');
    expect(harness.getState().diskMarkdown).toBe(baseMd);
    harness.coordinator.dispose();
  });

  it('auto-writes restored markdown to 数字桩.md on restoreFromBackup when autoSaveEnabled is true', async () => {
    const currentMd = '- 01--新词--seed (种子,/sid/,s-d)\n';
    const backupMd = '- 01--旧备份词--seed (种子,/sid/,s-d)\n';

    const harness = createTestHarness({
      rawMarkdown: currentMd,
      diskMarkdown: currentMd,
      pegsMarkdownUpdatedAt: 5000,
      localBridge: { available: true, syncFileExists: true, pegsMdExists: true },
      settings: { ...createDefaultSettings(), autoSaveEnabled: true, updatedAt: 5000 },
      gistConfig: { token: '', gistId: '', autoSync: false },
    });

    const backupBundle = buildSyncBundle({
      deviceId: 'mac-old',
      reviewLogs: [],
      overrides: {},
      settings: harness.getState().settings,
      pegsMarkdown: backupMd,
      pegsMarkdownUpdatedAt: 2000,
    });

    harness.mocks.restoreMacBackupFile.mockResolvedValue({
      ok: true,
      bundle: backupBundle,
      mtimeMs: 6000,
      restoredFrom: 'daily/sync-2026-12-01.json',
    });

    await harness.coordinator.restoreFromBackup('mac-file', 'daily/sync-2026-12-01.json');

    expect(harness.mocks.writePegsMdToProject).toHaveBeenCalledWith(backupMd);
    expect(harness.getState().diskMarkdown).toBe(backupMd);
    expect(harness.getState().rawMarkdown).toBe(backupMd);
    harness.coordinator.dispose();
  });

  it('auto-writes 数字桩.md on manual importSyncFile when autoSaveEnabled is true and keeps overrides if write fails', async () => {
    const baseMd = '- 01--轮椅--seed (种子,/sid/,s-d)\n';
    const incomingBundle = buildSyncBundle({
      deviceId: 'iphone-file',
      reviewLogs: [],
      overrides: {
        '01': { num: '01', zhWord: '导入新词', updatedAt: 5000 },
      },
      settings: { ...createDefaultSettings(), autoSaveEnabled: true, updatedAt: 1000 },
      pegsMarkdown: baseMd,
      pegsMarkdownUpdatedAt: 1000,
    });

    const mockFile = {
      text: vi.fn().mockResolvedValue(JSON.stringify(incomingBundle)),
    } as unknown as File;

    // 1. Success path
    const okHarness = createTestHarness({
      rawMarkdown: baseMd,
      diskMarkdown: baseMd,
      pegsMarkdownUpdatedAt: 1000,
      localBridge: { available: true, syncFileExists: true, pegsMdExists: true },
      settings: { ...createDefaultSettings(), autoSaveEnabled: true, updatedAt: 1000 },
      gistConfig: { token: '', gistId: '', autoSync: false },
    });

    await okHarness.coordinator.importSyncFile(mockFile);
    expect(okHarness.mocks.writePegsMdToProject).toHaveBeenCalledTimes(1);
    expect(okHarness.mocks.writePegsMdToProject.mock.calls[0][0]).toContain('01--导入新词');
    expect(okHarness.getState().overrides['01'].zhWord).toBeUndefined();
    okHarness.coordinator.dispose();

    // 2. Failure fallback path -> keeps override intact without aborting import!
    const failHarness = createTestHarness({
      rawMarkdown: baseMd,
      diskMarkdown: baseMd,
      pegsMarkdownUpdatedAt: 1000,
      localBridge: { available: true, syncFileExists: true, pegsMdExists: true },
      settings: { ...createDefaultSettings(), autoSaveEnabled: true, updatedAt: 1000 },
      gistConfig: { token: '', gistId: '', autoSync: false },
    });
    failHarness.mocks.writePegsMdToProject.mockRejectedValue(new Error('磁盘只读'));

    await failHarness.coordinator.importSyncFile(mockFile);
    expect(failHarness.getState().overrides['01'].zhWord).toBe('导入新词');
    expect(failHarness.getState().diskMarkdown).toBe(baseMd);
    expect(failHarness.mocks.toast).toHaveBeenCalledWith(
      expect.stringContaining('自动回写 数字桩.md 失败'),
      'error'
    );
    failHarness.coordinator.dispose();
  });

  it('re-reads and preserves concurrent local mutations made while syncMacNow awaits network/disk', async () => {
    const k01 = makeCardKey('01', 'zh', 'forward');
    const k02 = makeCardKey('02', 'zh', 'forward');
    const initialLog = {
      id: 'log-initial',
      cardKey: k01,
      num: '01',
      track: 'zh' as const,
      direction: 'forward' as const,
      rating: 4 as const,
      responseMs: 800,
      mode: 'flashcard' as const,
      ts: 1000,
    };

    const h = createTestHarness({
      reviewLogs: [initialLog],
      localBridge: { available: true, syncFileExists: true },
      gistConfig: { token: '', gistId: '', autoSync: false },
    });

    let resolvePull!: (val: { exists: boolean; bundle: null }) => void;
    h.mocks.pullFromMacICloud.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePull = resolve;
        })
    );

    const syncPromise = h.coordinator.syncMacNow({ reason: 'manual' });
    await vi.waitFor(() => expect(h.mocks.pullFromMacICloud).toHaveBeenCalledTimes(1));

    // User records a second review + bumps mutation epoch while pullFromMacICloud is in flight
    h.setState({
      reviewLogs: [
        initialLog,
        {
          id: 'log-during-flight',
          cardKey: k02,
          num: '02',
          track: 'zh',
          direction: 'forward',
          rating: 3,
          responseMs: 1100,
          mode: 'flashcard',
          ts: 2000,
        },
      ],
    });
    h.coordinator.markDirtyForSync();

    resolvePull({ exists: false, bundle: null });
    await syncPromise;

    expect(h.getState().reviewLogs.map((l) => l.id)).toEqual([
      'log-initial',
      'log-during-flight',
    ]);
    // Also pushes after seeing newer local mutation rather than overwriting it
    expect(h.mocks.pushToMacICloud).toHaveBeenCalledTimes(1);
    h.coordinator.dispose();
  });

  it('pushes persisted dirty Gist state even when pullFromGitHubGist returns 304 notModified', async () => {
    const k05 = makeCardKey('05', 'zh', 'forward');
    const h = createTestHarness({
      reviewLogs: [
        {
          id: 'log-unsynced-gist',
          cardKey: k05,
          num: '05',
          track: 'zh',
          direction: 'forward',
          rating: 4,
          responseMs: 700,
          mode: 'flashcard',
          ts: 1500,
        },
      ],
      localBridge: { available: false, syncFileExists: false },
      gistConfig: { token: 'ghp_test', gistId: 'gist-1', autoSync: true },
    });
    h.coordinator.initDirtyFlags({ core: true, media: false });
    h.mocks.pullFromGitHubGist.mockResolvedValueOnce({
      exists: true,
      notModified: true,
      gistId: 'gist-1',
      bundle: null,
      etag: '"etag-1"',
    });

    await h.coordinator.syncGistNow({ reason: 'startup', silent: true });

    expect(h.mocks.pushToGitHubGist).toHaveBeenCalledTimes(1);
    expect(h.mocks.saveGistDirtyFlags).toHaveBeenCalledWith({ core: false, media: false });
    h.coordinator.dispose();
  });

  it('clears stale gistId and creates a new Gist when remote Gist returns 404 (exists: false)', async () => {
    const h = createTestHarness({
      localBridge: { available: false, syncFileExists: false },
      gistConfig: { token: 'ghp_test', gistId: 'deleted-gist-404', autoSync: true },
      gistEtag: '"old-etag"',
    });
    h.mocks.pullFromGitHubGist.mockResolvedValueOnce({
      exists: false,
      notModified: false,
      gistId: '',
      bundle: null,
      etag: null,
    });
    h.mocks.pushToGitHubGist.mockResolvedValueOnce({
      gistId: 'brand-new-gist',
      updatedAt: 5000,
      etag: '"new-etag"',
    });

    await h.coordinator.syncGistNow({ reason: 'manual' });

    expect(h.mocks.pushToGitHubGist).toHaveBeenCalledWith(
      expect.objectContaining({ gistId: '' }),
      expect.any(Object),
      undefined
    );
    expect(h.getState().gistConfig.gistId).toBe('brand-new-gist');
    expect(h.mocks.saveGistSyncConfig).toHaveBeenCalledWith(
      expect.objectContaining({ gistId: 'brand-new-gist' })
    );
    h.coordinator.dispose();
  });

  it('pulls missing remote media binaries on core-only sync instead of pushing empty assets', async () => {
    const hashA = await hashDataUrl(IMG_A);
    const h = createTestHarness({
      mediaAssets: {},
      mediaIndex: {},
      localBridge: { available: true, syncFileExists: true },
      gistConfig: { token: '', gistId: '', autoSync: false },
    });

    const remoteCore = buildSyncBundle({
      deviceId: 'iphone-17',
      reviewLogs: [],
      overrides: {},
      mediaIndex: { '01': { hash: hashA, updatedAt: 2000 } },
      settings: { ...createDefaultSettings(), updatedAt: 1000 },
    });
    const remoteMedia = createSyncMediaBundle(
      {
        '01': { num: '01', dataUrl: IMG_A, hash: hashA, updatedAt: 2000 },
      },
      2000
    );

    h.mocks.pullFromMacICloud.mockResolvedValueOnce({ exists: true, bundle: remoteCore, mtimeMs: 100 });
    h.mocks.pullMacMedia.mockResolvedValueOnce({ exists: true, bundle: remoteMedia, mtimeMs: 100 });

    await h.coordinator.syncMacNow({ reason: 'manual' });

    expect(h.getState().mediaAssets['01']?.dataUrl).toBe(IMG_A);
    expect(h.mocks.pushMacMedia).not.toHaveBeenCalled();
    h.coordinator.dispose();
  });

  it('flushOnPageHide returns false and skips sendMacKeepaliveFlush when UTF-8 payload >= 60_000 bytes', () => {
    const h = createTestHarness({
      overrides: {
        '01': { num: '01', personalNote: '测'.repeat(25_000), updatedAt: 2000 },
      },
      localBridge: { available: true, syncFileExists: true },
      gistConfig: { token: '', gistId: '', autoSync: false },
    });
    h.coordinator.markDirtyForSync();

    const flushed = h.coordinator.flushOnPageHide();
    expect(flushed).toBe(false);
    expect(h.mocks.sendMacKeepaliveFlush).not.toHaveBeenCalled();
    h.coordinator.dispose();
  });
});
