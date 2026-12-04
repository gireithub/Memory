import { formatLocalDate } from '../core/curriculum';
import { replayLogsToCardStates } from '../core/fsrsEngine';
import {
  fetchGistMediaFile,
  pullFromGitHubGist,
  pushToGitHubGist,
} from '../core/gistSync';
import {
  absorbOverridesIntoMarkdown,
  detectChangedMarkdownPegNums,
  formatPegNumList,
  migrateLegacyWeakOverrides,
  parsePegsMarkdown,
} from '../core/pegParser';
import {
  createDefaultSettings,
  getLocalSnapshotPayload,
  loadAllLocalData,
  normalizeSyncPath,
  replaceAllAfterMerge,
  saveGistEtag,
  saveGistSyncConfig,
  saveGistDirtyFlags,
  saveLastSyncedAt,
  saveLocalGfsSnapshots,
  saveLocalSnapshot,
} from '../core/storage';
import {
  buildSyncBundle,
  createMacManualBackup,
  mergeSyncBundles,
  pullFromMacICloud,
  pullMacMedia,
  pushMacMedia,
  pushToMacICloud,
  restoreMacBackupFile,
  sendMacKeepaliveFlush,
  writePegsMdToProject,
  type LocalBridgeStatus,
} from '../core/syncEngine';
import {
  computeMediaDiff,
  coreBundlesEqual,
  createSyncMediaBundle,
  isValidSyncBundle,
  normalizeIncomingSyncBundle,
  stripImageFromOverride,
} from '../core/syncSchema';
import { usePegStore } from '../stores/usePegStore';
import { useProgressStore } from '../stores/useProgressStore';
import {
  useSyncStore,
  type AutoSaveState,
  type CorruptedSyncInfo,
  type GistSyncState,
} from '../stores/useSyncStore';
import { useUiStore } from '../stores/useUiStore';
import type {
  AnySyncBundle,
  BackupSafetyReason,
  CardKey,
  CorePegOverride,
  DailyQuestCompletion,
  DailyStudyNote,
  GistSyncConfig,
  MediaAssetRecord,
  MediaIndexEntry,
  MergeSummary,
  ReviewLogEvent,
  StoredCardState,
  StudySessionEvent,
  SyncBundleV2,
  UserSettings,
} from '../types/peg';

export const SYNC_BROADCAST_CHANNEL = 'memory-peg-sync-bus';

export interface CoordinatorSnapshot {
  deviceId: string;
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, CorePegOverride>;
  mediaAssets: Record<string, MediaAssetRecord>;
  mediaIndex: Record<string, MediaIndexEntry>;
  settings: UserSettings;
  rawMarkdown: string;
  pegsMarkdownUpdatedAt: number;
  diskMarkdown?: string | null;
  studySessions: StudySessionEvent[];
  dailyNotes: Record<string, DailyStudyNote>;
  dailyQuests: Record<string, DailyQuestCompletion>;
  pegResetAt: Record<string, number>;
  progressResetAt: number;
  deletedReviewLogIds?: string[];
  gistConfig: GistSyncConfig;
  gistEtag: string | null;
  localBridge: LocalBridgeStatus;
}

export interface AppliedSyncState {
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, CorePegOverride>;
  mediaAssets: Record<string, MediaAssetRecord>;
  mediaIndex: Record<string, MediaIndexEntry>;
  settings: UserSettings;
  rawMarkdown: string;
  pegsMarkdownUpdatedAt: number;
  diskMarkdown?: string | null;
  studySessions: StudySessionEvent[];
  dailyNotes: Record<string, DailyStudyNote>;
  dailyQuests: Record<string, DailyQuestCompletion>;
  pegResetAt: Record<string, number>;
  progressResetAt: number;
  deletedReviewLogIds?: string[];
}

export interface SyncCoordinatorDeps {
  getSnapshot: () => CoordinatorSnapshot;
  applyMergedState: (next: AppliedSyncState) => void;
  persistMergedState: typeof replaceAllAfterMerge;
  saveLastSyncedAt: typeof saveLastSyncedAt;
  saveGistSyncConfig: typeof saveGistSyncConfig;
  saveGistEtag: typeof saveGistEtag;
  saveGistDirtyFlags?: typeof saveGistDirtyFlags;
  saveLocalSnapshot: typeof saveLocalSnapshot;
  saveLocalGfsSnapshots?: typeof saveLocalGfsSnapshots;
  getLocalSnapshotPayload: typeof getLocalSnapshotPayload;
  loadAllLocalData: typeof loadAllLocalData;
  pullFromMacICloud: typeof pullFromMacICloud;
  pushToMacICloud: typeof pushToMacICloud;
  pullMacMedia: typeof pullMacMedia;
  pushMacMedia: typeof pushMacMedia;
  sendMacKeepaliveFlush: typeof sendMacKeepaliveFlush;
  restoreMacBackupFile: typeof restoreMacBackupFile;
  createMacManualBackup?: typeof createMacManualBackup;
  writePegsMdToProject?: typeof writePegsMdToProject;
  pullFromGitHubGist: typeof pullFromGitHubGist;
  pushToGitHubGist: typeof pushToGitHubGist;
  fetchGistMediaFile: typeof fetchGistMediaFile;
  setDiskMarkdown?: (md: string | null) => void;
  setAutoSaveState: (patch: Partial<AutoSaveState>) => void;
  setGistSyncState: (patch: Partial<GistSyncState>) => void;
  setCorruptedSyncInfo: (info: CorruptedSyncInfo | null) => void;
  setLastSyncedAt: (ts: number | null) => void;
  setGistEtag: (etag: string | null) => void;
  setGistConfig: (config: GistSyncConfig) => void;
  refreshBackups: () => Promise<void>;
  toast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  createBroadcastChannel?: (name: string) => BroadcastChannel | null;
  macDebounceMs?: number;
  gistDebounceMs?: number;
  localSnapshotDebounceMs?: number;
}

export type SyncReason = 'manual' | 'startup' | 'focus' | 'mutation';

export interface SyncCoordinator {
  enqueue: <T>(task: () => Promise<T>) => Promise<T>;
  scheduleAfterMutation: (options?: { mediaChanged?: boolean }) => void;
  initDirtyFlags: (flags: { core: boolean; media: boolean }) => void;
  markDirtyForSync: (options?: { mediaChanged?: boolean }) => void;
  scheduleLocalDailySnapshot: () => void;
  cancelPendingMacAutoSave: () => void;
  runStartupSync: () => Promise<void>;
  runFocusSync: () => Promise<void>;
  syncMacNow: (options?: { reason?: SyncReason; silent?: boolean }) => Promise<MergeSummary>;
  syncGistNow: (options?: { reason?: SyncReason; silent?: boolean }) => Promise<MergeSummary>;
  retryMacAutoSave: () => Promise<void>;
  flushOnPageHide: () => boolean;
  saveTodayLocalSnapshot: () => Promise<void>;
  savePreRestoreSnapshot: (reason?: BackupSafetyReason) => Promise<void>;
  createManualBackup: () => Promise<void>;
  restoreFromBackup: (source: 'mac-file' | 'browser-local', id: string) => Promise<void>;
  importSyncFile: (file: File) => Promise<MergeSummary>;
  setLastKnownSyncMtime: (mtime: number | null) => void;
  getLastKnownSyncMtime: () => number | null;
  setLastKnownPegsMdMtime: (mtime: number | null) => void;
  getLastKnownPegsMdMtime: () => number | null;
  startBroadcastListener: () => void;
  stopBroadcastListener: () => void;
  broadcastStateUpdated: () => void;
  dispose: () => void;
}

function defaultGetSnapshot(): CoordinatorSnapshot {
  const peg = usePegStore.getState();
  const prog = useProgressStore.getState();
  const sync = useSyncStore.getState();
  return {
    deviceId: sync.deviceId,
    cards: prog.cards,
    reviewLogs: prog.reviewLogs,
    overrides: peg.overrides,
    mediaAssets: peg.mediaAssets,
    mediaIndex: peg.mediaIndex,
    settings: sync.settings,
    rawMarkdown: peg.rawMarkdown,
    pegsMarkdownUpdatedAt: peg.pegsMarkdownUpdatedAt,
    diskMarkdown: peg.diskMarkdown,
    studySessions: prog.studySessions,
    dailyNotes: prog.dailyNotes,
    dailyQuests: prog.dailyQuests,
    pegResetAt: prog.pegResetAt,
    progressResetAt: prog.progressResetAt,
    deletedReviewLogIds: prog.deletedReviewLogIds,
    gistConfig: sync.gistConfig,
    gistEtag: sync.gistEtag,
    localBridge: sync.localBridge,
  };
}

function defaultApplyMergedState(next: AppliedSyncState): void {
  usePegStore.getState().hydrate({
    rawMarkdown: next.rawMarkdown,
    pegsMarkdownUpdatedAt: next.pegsMarkdownUpdatedAt,
    overrides: next.overrides,
    mediaAssets: next.mediaAssets,
    mediaIndex: next.mediaIndex,
    ...(next.diskMarkdown !== undefined ? { diskMarkdown: next.diskMarkdown } : {}),
  });
  useProgressStore.getState().hydrate({
    cards: next.cards,
    reviewLogs: next.reviewLogs,
    studySessions: next.studySessions,
    dailyNotes: next.dailyNotes,
    dailyQuests: next.dailyQuests,
    pegResetAt: next.pegResetAt,
    progressResetAt: next.progressResetAt,
    deletedReviewLogIds: next.deletedReviewLogIds,
  });
  const sync = useSyncStore.getState();
  sync.hydrate({
    deviceId: sync.deviceId,
    settings: next.settings,
    gistConfig: sync.gistConfig,
    gistEtag: sync.gistEtag,
    lastSyncedAt: sync.lastSyncedAt,
  });
}

function buildCoreBundleFromSnapshot(snap: CoordinatorSnapshot): SyncBundleV2 {
  return buildSyncBundle({
    deviceId: snap.deviceId,
    reviewLogs: snap.reviewLogs,
    overrides: snap.overrides,
    mediaIndex: snap.mediaIndex,
    settings: snap.settings,
    pegsMarkdown: snap.rawMarkdown || undefined,
    pegsMarkdownUpdatedAt: snap.pegsMarkdownUpdatedAt || undefined,
    studySessions: snap.studySessions,
    dailyNotes: snap.dailyNotes,
    dailyQuests: snap.dailyQuests,
    pegResetAt: snap.pegResetAt,
    progressResetAt: snap.progressResetAt || undefined,
    deletedReviewLogIds:
      snap.deletedReviewLogIds && snap.deletedReviewLogIds.length > 0
        ? snap.deletedReviewLogIds
        : undefined,
  });
}

function makeEmptySummary(snap: CoordinatorSnapshot): MergeSummary {
  return {
    addedLogs: 0,
    totalLogs: snap.reviewLogs.length,
    updatedOverrides: 0,
    settingsUpdated: false,
    pegsMarkdownUpdated: false,
    addedSessions: 0,
    updatedDailyNotes: 0,
    updatedDailyQuests: 0,
    updatedMedia: 0,
    progressResetUpdated: false,
    rebuiltCards: Object.keys(snap.cards).length,
  };
}

function formatMergeSummaryToast(summary: MergeSummary): string {
  const parts: string[] = [`合入 ${summary.addedLogs} 条复习`];
  if ((summary.updatedDailyQuests ?? 0) > 0) parts.push(`${summary.updatedDailyQuests} 个闯关小关`);
  if ((summary.addedSessions ?? 0) > 0) parts.push(`${summary.addedSessions} 轮热身/实战`);
  if ((summary.updatedDailyNotes ?? 0) > 0) parts.push(`${summary.updatedDailyNotes} 篇笔记`);
  if (summary.updatedOverrides > 0) parts.push(`${summary.updatedOverrides} 条自定义桩`);
  if ((summary.updatedMedia ?? 0) > 0) parts.push(`${summary.updatedMedia} 张配图`);
  return parts.join('、');
}

function defaultCreateBroadcastChannel(name: string): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(name);
  } catch {
    return null;
  }
}

export function createSyncCoordinator(overrides?: Partial<SyncCoordinatorDeps>): SyncCoordinator {
  const deps: SyncCoordinatorDeps = {
    getSnapshot: defaultGetSnapshot,
    applyMergedState: defaultApplyMergedState,
    persistMergedState: replaceAllAfterMerge,
    saveLastSyncedAt,
    saveGistSyncConfig,
    saveGistEtag,
    saveGistDirtyFlags,
    saveLocalSnapshot,
    saveLocalGfsSnapshots,
    getLocalSnapshotPayload,
    loadAllLocalData,
    pullFromMacICloud,
    pushToMacICloud,
    pullMacMedia,
    pushMacMedia,
    sendMacKeepaliveFlush,
    restoreMacBackupFile,
    createMacManualBackup,
    writePegsMdToProject,
    pullFromGitHubGist,
    pushToGitHubGist,
    fetchGistMediaFile,
    setDiskMarkdown: (md) => usePegStore.getState().setDiskMarkdown(md),
    setAutoSaveState: (patch) => useSyncStore.getState().setAutoSaveState(patch),
    setGistSyncState: (patch) => useSyncStore.getState().setGistSyncState(patch),
    setCorruptedSyncInfo: (info) => useSyncStore.getState().setCorruptedSyncInfo(info),
    setLastSyncedAt: (ts) => useSyncStore.getState().setLastSyncedAt(ts),
    setGistEtag: (etag) => useSyncStore.getState().setGistEtag(etag),
    setGistConfig: (cfg) => useSyncStore.getState().setGistConfig(cfg),
    refreshBackups: () => useSyncStore.getState().refreshBackups(),
    toast: (msg, tone) => useUiStore.getState().toast(msg, tone),
    createBroadcastChannel: defaultCreateBroadcastChannel,
    macDebounceMs: 1500,
    gistDebounceMs: 3000,
    localSnapshotDebounceMs: 2500,
    ...overrides,
  };

  // Single-queue global serialization mutex
  let activePromise: Promise<void> | null = null;
  let pendingMac = false;
  let pendingGist = false;
  let localDirtyForMac = false;
  let localMediaDirtyForMac = false;
  let localDirtyForGist = false;
  let localMediaDirtyForGist = false;
  let mutationEpoch = 0;
  let mediaMutationEpoch = 0;

  function persistGistDirtyFlags(): void {
    if (deps.saveGistDirtyFlags) {
      void deps.saveGistDirtyFlags({
        core: localDirtyForGist,
        media: localMediaDirtyForGist,
      }).catch(() => {});
    }
  }

  function initDirtyFlags(flags: { core: boolean; media: boolean }): void {
    localDirtyForGist = Boolean(flags.core);
    localMediaDirtyForGist = Boolean(flags.media);
  }

  function markDirtyForSync(options?: { mediaChanged?: boolean }): void {
    mutationEpoch += 1;
    localDirtyForMac = true;
    localDirtyForGist = true;
    if (options?.mediaChanged) {
      mediaMutationEpoch += 1;
      localMediaDirtyForMac = true;
      localMediaDirtyForGist = true;
    }
    persistGistDirtyFlags();
  }

  let lastKnownSyncMtime: number | null = null;
  let lastKnownPegsMdMtime: number | null = null;

  let macDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let gistDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let snapshotDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  const senderTabId = `tab-${Math.random().toString(36).slice(2, 10)}`;
  let channel: BroadcastChannel | null = null;
  let disposed = false;

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const prev = activePromise ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(task);
    const settled = run.then(
      () => undefined,
      () => undefined
    );
    activePromise = settled;
    void settled.finally(() => {
      if (activePromise === settled) {
        activePromise = null;
      }
    });
    return run;
  }

  function broadcastStateUpdated(): void {
    if (!channel) return;
    try {
      const snap = deps.getSnapshot();
      channel.postMessage({
        type: 'state-updated',
        senderTabId,
        ts: Date.now(),
        ...(snap.diskMarkdown !== undefined ? { diskMarkdown: snap.diskMarkdown } : {}),
      });
    } catch {
      // Ignore closed channel errors
    }
  }

  function clearMacTimer(): void {
    if (macDebounceTimer !== null) {
      clearTimeout(macDebounceTimer);
      macDebounceTimer = null;
    }
  }

  function clearGistTimer(): void {
    if (gistDebounceTimer !== null) {
      clearTimeout(gistDebounceTimer);
      gistDebounceTimer = null;
    }
  }

  function clearSnapshotTimer(): void {
    if (snapshotDebounceTimer !== null) {
      clearTimeout(snapshotDebounceTimer);
      snapshotDebounceTimer = null;
    }
  }

  async function saveTodayLocalSnapshot(): Promise<void> {
    const snap = deps.getSnapshot();
    const hasMeaningfulData =
      snap.reviewLogs.length > 0 ||
      snap.studySessions.length > 0 ||
      Object.keys(snap.overrides).length > 0 ||
      Object.keys(snap.dailyNotes).length > 0 ||
      Boolean(snap.rawMarkdown);
    if (!hasMeaningfulData) return;

    const now = Date.now();
    const bundle = buildCoreBundleFromSnapshot(snap);
    if (deps.saveLocalGfsSnapshots) {
      await deps.saveLocalGfsSnapshots(bundle, now);
    } else {
      const id = `daily-${formatLocalDate(new Date(now))}`;
      await deps.saveLocalSnapshot({
        id,
        kind: 'daily',
        savedAt: now,
        bundle,
      });
    }
  }

  async function savePreRestoreSnapshot(
    reason: BackupSafetyReason = 'pre-restore'
  ): Promise<void> {
    const snap = deps.getSnapshot();
    const now = Date.now();
    const bundle = buildCoreBundleFromSnapshot(snap);
    await deps.saveLocalSnapshot({
      id: `safety-${now}-${reason}`,
      kind: 'safety',
      reason,
      savedAt: now,
      bundle,
    });
  }

  async function createManualBackup(): Promise<void> {
    await enqueue(async () => {
      const snap = deps.getSnapshot();
      const now = Date.now();
      const bundle = buildCoreBundleFromSnapshot(snap);

      // 1. Always write a local IndexedDB safety snapshot
      await deps.saveLocalSnapshot({
        id: `safety-${now}-manual`,
        kind: 'safety',
        reason: 'manual',
        savedAt: now,
        bundle,
      });

      // 2. If Mac local bridge is connected, also archive into Mac backups/safety/
      let savedOnMac = false;
      if (snap.localBridge.available && !snap.localBridge.pathError && deps.createMacManualBackup) {
        await deps.createMacManualBackup(bundle, snap.settings.icloudSyncPath);
        savedOnMac = true;
      }

      await deps.refreshBackups();
      deps.toast(
        savedOnMac
          ? '已创建安全快照（已存入 Mac backups/safety/ 与本机备份）'
          : '已创建本机安全快照（已存入 IndexedDB 安全保险箱）',
        'success'
      );
    });
  }

  function scheduleLocalDailySnapshot(): void {
    clearSnapshotTimer();
    snapshotDebounceTimer = setTimeout(() => {
      snapshotDebounceTimer = null;
      if (disposed) return;
      void saveTodayLocalSnapshot()
        .then(() => deps.refreshBackups())
        .catch(() => {});
    }, deps.localSnapshotDebounceMs ?? 2500);
  }

  function canSyncMac(snap: CoordinatorSnapshot): boolean {
    return Boolean(
      snap.localBridge.available && !snap.localBridge.pathError && snap.settings.autoSaveEnabled
    );
  }

  function canSyncGistAuto(snap: CoordinatorSnapshot): boolean {
    return Boolean(snap.gistConfig.token.trim() && snap.gistConfig.autoSync);
  }

  /**
   * When Mac local bridge is connected and auto-save is enabled, writes merged peg word edits
   * back to project root `数字桩.md` and absorbs the 6 word fields out of `overrides` so
   * `数字桩.md` becomes the canonical base for future direct editor edits.
   */
  async function maybeAutoWritePegsMarkdown(params: {
    snap: CoordinatorSnapshot;
    bundle: SyncBundleV2;
    now: number;
  }): Promise<{
    bundle: SyncBundleV2;
    wrote: boolean;
    changedNums: string[];
    diskMarkdown?: string;
  }> {
    const { snap, bundle, now } = params;
    if (!canSyncMac(snap) || !deps.writePegsMdToProject) {
      return { bundle, wrote: false, changedNums: [] };
    }

    const baseMd = bundle.pegsMarkdown || snap.rawMarkdown || '';
    if (!baseMd.trim()) {
      return { bundle, wrote: false, changedNums: [] };
    }

    const basePegs = parsePegsMarkdown(baseMd);
    if (basePegs.length === 0) {
      return { bundle, wrote: false, changedNums: [] };
    }

    const absorbed = absorbOverridesIntoMarkdown({
      rawMarkdown: baseMd,
      overrides: bundle.overrides,
      now,
    });

    const hasDiskMd =
      typeof snap.diskMarkdown === 'string' && snap.diskMarkdown.trim().length > 0;
    const diskPegs = hasDiskMd ? parsePegsMarkdown(snap.diskMarkdown as string) : basePegs;
    const nextPegs = parsePegsMarkdown(absorbed.markdown);
    const changedNums = detectChangedMarkdownPegNums(diskPegs, nextPegs);
    const diskContentDiffers = hasDiskMd
      ? absorbed.markdown !== snap.diskMarkdown
      : absorbed.markdownChanged;

    // If disk already matches target markdown exactly, silently absorb any redundant word overrides
    if (changedNums.length === 0 && !diskContentDiffers) {
      if (absorbed.overridesChanged) {
        const nextBundle: SyncBundleV2 = {
          ...bundle,
          overrides: absorbed.overrides,
          pegsMarkdown: absorbed.markdown,
          pegsMarkdownUpdatedAt: Math.max(
            absorbed.absorbedAt,
            bundle.pegsMarkdownUpdatedAt ?? 0
          ),
        };
        return { bundle: nextBundle, wrote: false, changedNums: [] };
      }
      return { bundle, wrote: false, changedNums: [] };
    }

    try {
      const res = await deps.writePegsMdToProject(absorbed.markdown);
      lastKnownPegsMdMtime = res.mtimeMs;
      deps.setDiskMarkdown?.(absorbed.markdown);
      deps.setAutoSaveState({ mdSavedAt: absorbed.absorbedAt });

      const nextBundle: SyncBundleV2 = {
        ...bundle,
        overrides: absorbed.overrides,
        pegsMarkdown: absorbed.markdown,
        pegsMarkdownUpdatedAt: Math.max(
          absorbed.absorbedAt,
          (bundle.pegsMarkdownUpdatedAt ?? 0) + 1
        ),
      };

      deps.toast(
        changedNums.length > 0
          ? `已自动同步更新 数字桩.md（${formatPegNumList(changedNums)}）`
          : '已自动同步更新 数字桩.md',
        'success'
      );

      return {
        bundle: nextBundle,
        wrote: true,
        changedNums,
        diskMarkdown: absorbed.markdown,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '自动回写失败';
      deps.toast(`自动回写 数字桩.md 失败：${msg}`, 'error');
      return { bundle, wrote: false, changedNums: [] };
    }
  }

  function hasMissingActiveMedia(
    mediaIndex: Record<string, MediaIndexEntry>,
    mediaAssets: Record<string, MediaAssetRecord>
  ): boolean {
    for (const [num, entry] of Object.entries(mediaIndex)) {
      if (!entry.deleted && entry.hash && !mediaAssets[num]?.dataUrl) {
        return true;
      }
    }
    return false;
  }

  async function executeMacSync(options: {
    reason: SyncReason;
    silent: boolean;
  }): Promise<{ summary: MergeSummary; remoteChanged: boolean }> {
    const initialSnap = deps.getSnapshot();
    if (!initialSnap.localBridge.available) {
      if (!options.silent) {
        throw new Error('当前未连接到 Mac 本地同步服务');
      }
      return { summary: makeEmptySummary(initialSnap), remoteChanged: false };
    }
    if (initialSnap.localBridge.pathError) {
      if (!options.silent) {
        throw new Error(initialSnap.localBridge.pathError);
      }
      return { summary: makeEmptySummary(initialSnap), remoteChanged: false };
    }

    pendingMac = false;
    deps.setAutoSaveState({ status: 'saving', errorMessage: null });

    try {
      const syncPath = initialSnap.settings.icloudSyncPath;
      const remote = await deps.pullFromMacICloud(syncPath);

      if (remote.corrupted) {
        const info: CorruptedSyncInfo = {
          error: remote.error || '本地 sync.json 已损坏，请从备份恢复',
          latestBackup: remote.latestBackup
            ? { ...remote.latestBackup, source: 'mac-file' }
            : null,
        };
        deps.setCorruptedSyncInfo(info);
        deps.setAutoSaveState({ status: 'error', errorMessage: info.error });
        throw new Error(info.error);
      }

      deps.setCorruptedSyncInfo(null);

      let incomingMedia: Record<string, MediaAssetRecord> = {};
      let pulledMacMedia = false;
      let remoteNormCore: SyncBundleV2 | null = null;
      let remoteMigratedFromV1 = false;

      if (remote.exists && remote.bundle && isValidSyncBundle(remote.bundle)) {
        const remoteNorm = normalizeIncomingSyncBundle(remote.bundle);
        remoteNormCore = remoteNorm.core;
        remoteMigratedFromV1 = remoteNorm.migratedFromV1;
        incomingMedia = { ...remoteNorm.extractedMedia };

        const preSnap = deps.getSnapshot();
        const diff = computeMediaDiff(
          preSnap.mediaIndex,
          remoteNorm.core.mediaIndex,
          preSnap.mediaAssets
        );

        // Media diff discipline: ONLY fetch sync-media.json when remote has newer/missing images
        const missingPullNums = diff.needPull.filter((num) => !incomingMedia[num]);
        if (missingPullNums.length > 0) {
          const pulledMedia = await deps.pullMacMedia(syncPath);
          pulledMacMedia = true;
          if (pulledMedia.exists && pulledMedia.bundle) {
            incomingMedia = { ...incomingMedia, ...pulledMedia.bundle.assets };
          }
        }
      }

      // Re-read latest snapshot AFTER async remote I/O so concurrent local mutations are never clobbered
      let snap = deps.getSnapshot();
      let mergeEpoch = mutationEpoch;
      let mergeMediaEpoch = mediaMutationEpoch;
      const localBundle = buildCoreBundleFromSnapshot(snap);

      let finalBundle: SyncBundleV2 = localBundle;
      let finalMediaAssets: Record<string, MediaAssetRecord> = snap.mediaAssets;
      let rebuiltCards: Record<CardKey, StoredCardState> = snap.cards;
      let summary: MergeSummary = makeEmptySummary(snap);
      let mediaChanged = false;

      if (remote.exists && remote.bundle && isValidSyncBundle(remote.bundle)) {
        const merged = mergeSyncBundles(
          localBundle,
          remote.bundle,
          snap.mediaAssets,
          incomingMedia
        );
        finalBundle = merged.mergedBundle;
        finalMediaAssets = merged.mergedMediaAssets;
        rebuiltCards = merged.rebuiltCards;
        summary = merged.summary;
        mediaChanged = merged.mediaChanged;
      }

      // Absorb iCloud conflict duplicate files if present
      const absorbedDuplicates: string[] = [];
      if (remote.extraBundles && remote.extraBundles.length > 0) {
        for (const extra of remote.extraBundles) {
          if (!isValidSyncBundle(extra.bundle)) continue;
          const mergedExtra = mergeSyncBundles(
            finalBundle,
            extra.bundle,
            finalMediaAssets
          );
          finalBundle = mergedExtra.mergedBundle;
          finalMediaAssets = mergedExtra.mergedMediaAssets;
          rebuiltCards = mergedExtra.rebuiltCards;
          mediaChanged = mediaChanged || mergedExtra.mediaChanged;
          summary = {
            ...summary,
            addedLogs: summary.addedLogs + mergedExtra.summary.addedLogs,
            totalLogs: mergedExtra.summary.totalLogs,
            updatedOverrides: summary.updatedOverrides + mergedExtra.summary.updatedOverrides,
            addedSessions: (summary.addedSessions ?? 0) + (mergedExtra.summary.addedSessions ?? 0),
            updatedDailyNotes:
              (summary.updatedDailyNotes ?? 0) + (mergedExtra.summary.updatedDailyNotes ?? 0),
            updatedDailyQuests:
              (summary.updatedDailyQuests ?? 0) + (mergedExtra.summary.updatedDailyQuests ?? 0),
            updatedMedia: (summary.updatedMedia ?? 0) + (mergedExtra.summary.updatedMedia ?? 0),
            settingsUpdated: summary.settingsUpdated || mergedExtra.summary.settingsUpdated,
            pegsMarkdownUpdated:
              Boolean(summary.pegsMarkdownUpdated) ||
              Boolean(mergedExtra.summary.pegsMarkdownUpdated),
            progressResetUpdated:
              Boolean(summary.progressResetUpdated) ||
              Boolean(mergedExtra.summary.progressResetUpdated),
            rebuiltCards: mergedExtra.summary.rebuiltCards,
          };
          absorbedDuplicates.push(extra.filename);
        }

        if (!pulledMacMedia && hasMissingActiveMedia(finalBundle.mediaIndex, finalMediaAssets)) {
          const pulledMedia = await deps.pullMacMedia(syncPath);
          pulledMacMedia = true;
          if (pulledMedia.exists && pulledMedia.bundle) {
            const reMergedMedia = mergeSyncBundles(
              finalBundle,
              finalBundle,
              finalMediaAssets,
              pulledMedia.bundle.assets
            );
            finalMediaAssets = reMergedMedia.mergedMediaAssets;
            mediaChanged = mediaChanged || Object.keys(pulledMedia.bundle.assets).length > 0;
          }
        }
      }

      const now = Date.now();
      const mdWrite = await maybeAutoWritePegsMarkdown({ snap, bundle: finalBundle, now });
      finalBundle = mdWrite.bundle;

      // If local mutations occurred while maybeAutoWritePegsMarkdown awaited, merge them in before persisting
      if (mutationEpoch !== mergeEpoch) {
        snap = deps.getSnapshot();
        mergeEpoch = mutationEpoch;
        mergeMediaEpoch = mediaMutationEpoch;
        const latestLocal = buildCoreBundleFromSnapshot(snap);
        const reMerged = mergeSyncBundles(
          latestLocal,
          finalBundle,
          snap.mediaAssets,
          finalMediaAssets
        );
        finalBundle = reMerged.mergedBundle;
        finalMediaAssets = reMerged.mergedMediaAssets;
        rebuiltCards = reMerged.rebuiltCards;
        mediaChanged = mediaChanged || reMerged.mediaChanged;
      }

      const currentLocalBundle = buildCoreBundleFromSnapshot(snap);
      const localCoreChanged = !coreBundlesEqual(currentLocalBundle, finalBundle);
      const localStateChanged = localCoreChanged || mediaChanged || mdWrite.wrote;

      if (localStateChanged) {
        const mergedMd = finalBundle.pegsMarkdown ?? snap.rawMarkdown;
        const mergedMdTs = finalBundle.pegsMarkdownUpdatedAt ?? snap.pegsMarkdownUpdatedAt;
        const mergedSessions = finalBundle.studySessions ?? [];
        const mergedNotes = finalBundle.dailyNotes ?? {};
        const mergedQuests = finalBundle.dailyQuests ?? {};
        const mergedResets = finalBundle.pegResetAt ?? {};
        const mergedProgressResetAt = finalBundle.progressResetAt ?? 0;
        const mergedDeletedIds = finalBundle.deletedReviewLogIds ?? [];

        await deps.persistMergedState({
          cards: rebuiltCards,
          reviewLogs: finalBundle.reviewLogs,
          overrides: finalBundle.overrides,
          mediaAssets: mediaChanged ? finalMediaAssets : undefined,
          mediaIndex: finalBundle.mediaIndex,
          settings: finalBundle.settings,
          syncedAt: now,
          pegsMarkdown: mergedMd || undefined,
          pegsMarkdownUpdatedAt: mergedMdTs || undefined,
          studySessions: mergedSessions,
          dailyNotes: mergedNotes,
          dailyQuests: mergedQuests,
          pegResetAt: mergedResets,
          progressResetAt: mergedProgressResetAt,
          deletedReviewLogIds: mergedDeletedIds,
        });

        deps.applyMergedState({
          cards: rebuiltCards,
          reviewLogs: finalBundle.reviewLogs,
          overrides: finalBundle.overrides,
          mediaAssets: finalMediaAssets,
          mediaIndex: finalBundle.mediaIndex,
          settings: finalBundle.settings,
          rawMarkdown: mergedMd,
          pegsMarkdownUpdatedAt: mergedMdTs,
          ...(mdWrite.diskMarkdown !== undefined ? { diskMarkdown: mdWrite.diskMarkdown } : {}),
          studySessions: mergedSessions,
          dailyNotes: mergedNotes,
          dailyQuests: mergedQuests,
          pegResetAt: mergedResets,
          progressResetAt: mergedProgressResetAt,
          deletedReviewLogIds: mergedDeletedIds,
        });
        broadcastStateUpdated();
      } else {
        await deps.saveLastSyncedAt(now);
      }

      // Push core sync.json ONLY if missing, V1-upgraded, duplicates absorbed, or core differs
      const needCorePush =
        !remote.exists ||
        !remoteNormCore ||
        remoteMigratedFromV1 ||
        absorbedDuplicates.length > 0 ||
        !coreBundlesEqual(finalBundle, remoteNormCore);

      if (needCorePush) {
        const pushed = await deps.pushToMacICloud(finalBundle, syncPath, {
          absorbedDuplicates: absorbedDuplicates.length > 0 ? absorbedDuplicates : undefined,
        });
        lastKnownSyncMtime = pushed.mtimeMs;
      } else if (remote.mtimeMs) {
        lastKnownSyncMtime = remote.mtimeMs;
      }

      // Media diff discipline: ONLY push sync-media.json if remote media actually needs updating
      let postDiff = computeMediaDiff(
        finalBundle.mediaIndex,
        remoteNormCore?.mediaIndex ?? {},
        finalMediaAssets
      );
      if (
        postDiff.hasPush &&
        !pulledMacMedia &&
        hasMissingActiveMedia(finalBundle.mediaIndex, finalMediaAssets)
      ) {
        const pulledMedia = await deps.pullMacMedia(syncPath);
        if (pulledMedia.exists && pulledMedia.bundle) {
          const filled = mergeSyncBundles(
            finalBundle,
            finalBundle,
            finalMediaAssets,
            pulledMedia.bundle.assets
          );
          finalMediaAssets = filled.mergedMediaAssets;
          postDiff = computeMediaDiff(
            finalBundle.mediaIndex,
            remoteNormCore?.mediaIndex ?? {},
            finalMediaAssets
          );
        }
      }
      const hasAnyFinalMedia = Object.keys(finalMediaAssets).length > 0;
      const safeToPushMedia =
        !remote.exists ||
        !hasMissingActiveMedia(remoteNormCore?.mediaIndex ?? {}, finalMediaAssets);
      const needMediaPush =
        safeToPushMedia &&
        (postDiff.hasPush ||
          (remoteMigratedFromV1 && hasAnyFinalMedia) ||
          (!remote.exists && hasAnyFinalMedia));

      if (needMediaPush) {
        await deps.pushMacMedia(createSyncMediaBundle(finalMediaAssets, now), syncPath);
      }

      if (mutationEpoch === mergeEpoch) {
        localDirtyForMac = false;
        if (mediaMutationEpoch === mergeMediaEpoch) {
          localMediaDirtyForMac = false;
        }
      } else {
        localDirtyForMac = true;
      }
      deps.setLastSyncedAt(now);
      deps.setAutoSaveState({ status: 'saved', lastSavedAt: now, errorMessage: null });

      if (localStateChanged) {
        localDirtyForGist = true;
        if (mediaChanged) localMediaDirtyForGist = true;
        persistGistDirtyFlags();
      }

      if (!options.silent) {
        deps.toast(`本地 sync.json 双向同步成功：${formatMergeSummaryToast(summary)}`, 'success');
      }

      return { summary, remoteChanged: localStateChanged };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '本地同步失败';
      deps.setAutoSaveState({ status: 'error', errorMessage: msg });
      if (!options.silent) {
        deps.toast(`本地同步失败：${msg}`, 'error');
      }
      throw err;
    }
  }

  async function executeGistSync(options: {
    reason: SyncReason;
    silent: boolean;
  }): Promise<{ summary: MergeSummary; remoteChanged: boolean; skippedNotModified?: boolean }> {
    const initialSnap = deps.getSnapshot();
    if (!initialSnap.gistConfig.token.trim()) {
      if (!options.silent) {
        throw new Error('请先填写 GitHub Personal Access Token（仅需勾选 gist 权限）');
      }
      return { summary: makeEmptySummary(initialSnap), remoteChanged: false };
    }

    pendingGist = false;
    deps.setGistSyncState({ status: 'syncing', errorMessage: null });

    try {
      const pulled = await deps.pullFromGitHubGist(initialSnap.gistConfig, {
        etag: initialSnap.gistEtag ?? undefined,
      });

      const now = Date.now();

      // ETag 304 Not Modified fast path
      if (pulled.notModified) {
        if (pulled.etag && pulled.etag !== initialSnap.gistEtag) {
          deps.setGistEtag(pulled.etag);
          await deps.saveGistEtag(pulled.etag);
        }

        const shouldPushLocalChanges = localDirtyForGist || options.reason === 'mutation';
        const latestSnap = deps.getSnapshot();
        if (!shouldPushLocalChanges) {
          deps.setGistSyncState({ status: 'synced', lastSyncedAt: now, errorMessage: null });
          if (!options.silent) {
            deps.toast('云端 Gist 已是最新（304 无变更）', 'success');
          }
          return {
            summary: makeEmptySummary(latestSnap),
            remoteChanged: false,
            skippedNotModified: true,
          };
        }

        const pushEpoch = mutationEpoch;
        const pushMediaEpoch = mediaMutationEpoch;
        const latestBundle = buildCoreBundleFromSnapshot(latestSnap);
        const includeMediaBundle =
          localMediaDirtyForGist && !hasMissingActiveMedia(latestBundle.mediaIndex, latestSnap.mediaAssets);

        // Remote unchanged, push only local mutations (media file only if media was mutated locally)
        const pushed = await deps.pushToGitHubGist(
          latestSnap.gistConfig,
          latestBundle,
          includeMediaBundle
            ? { mediaBundle: createSyncMediaBundle(latestSnap.mediaAssets, now) }
            : undefined
        );
        const nextEtag304 = pushed.etag ?? null;
        deps.setGistEtag(nextEtag304);
        await deps.saveGistEtag(nextEtag304);
        await deps.saveLastSyncedAt(now);
        if (mutationEpoch === pushEpoch) {
          localDirtyForGist = false;
        }
        if (mediaMutationEpoch === pushMediaEpoch && includeMediaBundle) {
          localMediaDirtyForGist = false;
        }
        persistGistDirtyFlags();
        deps.setLastSyncedAt(now);
        deps.setGistSyncState({ status: 'synced', lastSyncedAt: now, errorMessage: null });

        if (!options.silent) {
          deps.toast('私有 Gist 云同步成功：已推送本地最新变更', 'success');
        }
        return { summary: makeEmptySummary(latestSnap), remoteChanged: false };
      }

      let effectiveGistConfig = initialSnap.gistConfig;
      if (pulled.gistId && pulled.gistId !== initialSnap.gistConfig.gistId) {
        effectiveGistConfig = { ...initialSnap.gistConfig, gistId: pulled.gistId };
        deps.setGistConfig(effectiveGistConfig);
        await deps.saveGistSyncConfig(effectiveGistConfig);
      } else if (!pulled.exists && !pulled.gistId && initialSnap.gistConfig.gistId) {
        // Configured Gist was deleted (404) and no replacement found -> clear stale ID so push creates a new one
        effectiveGistConfig = { ...initialSnap.gistConfig, gistId: '' };
        deps.setGistConfig(effectiveGistConfig);
        await deps.saveGistSyncConfig(effectiveGistConfig);
      }

      let incomingMedia: Record<string, MediaAssetRecord> = {};
      let fetchedGistMedia = false;
      let remoteNormCore: SyncBundleV2 | null = null;
      let remoteMigratedFromV1 = false;

      if (pulled.exists && pulled.bundle && isValidSyncBundle(pulled.bundle)) {
        const remoteNorm = normalizeIncomingSyncBundle(pulled.bundle);
        remoteNormCore = remoteNorm.core;
        remoteMigratedFromV1 = remoteNorm.migratedFromV1;
        incomingMedia = { ...remoteNorm.extractedMedia };

        const preSnap = deps.getSnapshot();
        const diff = computeMediaDiff(
          preSnap.mediaIndex,
          remoteNorm.core.mediaIndex,
          preSnap.mediaAssets
        );

        // Media diff discipline: ONLY fetch/parse memory-peg-media.json when diff.needPull is non-empty!
        const missingPullNums = diff.needPull.filter((num) => !incomingMedia[num]);
        if (missingPullNums.length > 0 && pulled.hasRemoteMedia) {
          const remoteMedia = await deps.fetchGistMediaFile({
            rawUrl: pulled.remoteMediaRawUrl,
            inlineContent: pulled.remoteMediaInlineContent,
            truncated: pulled.remoteMediaTruncated,
          });
          fetchedGistMedia = true;
          if (remoteMedia) {
            incomingMedia = { ...incomingMedia, ...remoteMedia.assets };
          }
        }
      }

      // Re-read latest snapshot AFTER async remote fetch so concurrent edits are never lost
      let snap = deps.getSnapshot();
      let mergeEpoch = mutationEpoch;
      let mergeMediaEpoch = mediaMutationEpoch;
      const localBundle = buildCoreBundleFromSnapshot(snap);

      let finalBundle: SyncBundleV2 = localBundle;
      let finalMediaAssets: Record<string, MediaAssetRecord> = snap.mediaAssets;
      let rebuiltCards: Record<CardKey, StoredCardState> = snap.cards;
      let summary: MergeSummary = makeEmptySummary(snap);
      let mediaChanged = false;

      if (pulled.exists && pulled.bundle && isValidSyncBundle(pulled.bundle)) {
        const merged = mergeSyncBundles(
          localBundle,
          pulled.bundle,
          snap.mediaAssets,
          incomingMedia
        );
        finalBundle = merged.mergedBundle;
        finalMediaAssets = merged.mergedMediaAssets;
        rebuiltCards = merged.rebuiltCards;
        summary = merged.summary;
        mediaChanged = merged.mediaChanged;
      }

      const mdWrite = await maybeAutoWritePegsMarkdown({ snap, bundle: finalBundle, now });
      finalBundle = mdWrite.bundle;

      if (mutationEpoch !== mergeEpoch) {
        snap = deps.getSnapshot();
        mergeEpoch = mutationEpoch;
        mergeMediaEpoch = mediaMutationEpoch;
        const latestLocal = buildCoreBundleFromSnapshot(snap);
        const reMerged = mergeSyncBundles(
          latestLocal,
          finalBundle,
          snap.mediaAssets,
          finalMediaAssets
        );
        finalBundle = reMerged.mergedBundle;
        finalMediaAssets = reMerged.mergedMediaAssets;
        rebuiltCards = reMerged.rebuiltCards;
        mediaChanged = mediaChanged || reMerged.mediaChanged;
      }

      const currentLocalBundle = buildCoreBundleFromSnapshot(snap);
      const localCoreChanged = !coreBundlesEqual(currentLocalBundle, finalBundle);
      const localStateChanged = localCoreChanged || mediaChanged || mdWrite.wrote;
      let nextEtag: string | null = pulled.etag ?? snap.gistEtag;

      // Persist & apply merged remote state BEFORE pushing back so a push failure never loses pulled data
      if (localStateChanged) {
        const mergedMd = finalBundle.pegsMarkdown ?? snap.rawMarkdown;
        const mergedMdTs = finalBundle.pegsMarkdownUpdatedAt ?? snap.pegsMarkdownUpdatedAt;
        const mergedSessions = finalBundle.studySessions ?? [];
        const mergedNotes = finalBundle.dailyNotes ?? {};
        const mergedQuests = finalBundle.dailyQuests ?? {};
        const mergedResets = finalBundle.pegResetAt ?? {};
        const mergedProgressResetAt = finalBundle.progressResetAt ?? 0;
        const mergedDeletedIds = finalBundle.deletedReviewLogIds ?? [];

        await deps.persistMergedState({
          cards: rebuiltCards,
          reviewLogs: finalBundle.reviewLogs,
          overrides: finalBundle.overrides,
          mediaAssets: mediaChanged ? finalMediaAssets : undefined,
          mediaIndex: finalBundle.mediaIndex,
          settings: finalBundle.settings,
          syncedAt: now,
          pegsMarkdown: mergedMd || undefined,
          pegsMarkdownUpdatedAt: mergedMdTs || undefined,
          studySessions: mergedSessions,
          dailyNotes: mergedNotes,
          dailyQuests: mergedQuests,
          pegResetAt: mergedResets,
          progressResetAt: mergedProgressResetAt,
          deletedReviewLogIds: mergedDeletedIds,
          gistEtag: nextEtag,
        });

        deps.applyMergedState({
          cards: rebuiltCards,
          reviewLogs: finalBundle.reviewLogs,
          overrides: finalBundle.overrides,
          mediaAssets: finalMediaAssets,
          mediaIndex: finalBundle.mediaIndex,
          settings: finalBundle.settings,
          rawMarkdown: mergedMd,
          pegsMarkdownUpdatedAt: mergedMdTs,
          ...(mdWrite.diskMarkdown !== undefined ? { diskMarkdown: mdWrite.diskMarkdown } : {}),
          studySessions: mergedSessions,
          dailyNotes: mergedNotes,
          dailyQuests: mergedQuests,
          pegResetAt: mergedResets,
          progressResetAt: mergedProgressResetAt,
          deletedReviewLogIds: mergedDeletedIds,
        });
        broadcastStateUpdated();
      } else {
        await deps.saveLastSyncedAt(now);
        if (nextEtag !== snap.gistEtag) {
          await deps.saveGistEtag(nextEtag);
        }
      }

      const needCorePush =
        !pulled.exists ||
        !remoteNormCore ||
        remoteMigratedFromV1 ||
        !coreBundlesEqual(finalBundle, remoteNormCore);

      let postDiff = computeMediaDiff(
        finalBundle.mediaIndex,
        remoteNormCore?.mediaIndex ?? {},
        finalMediaAssets
      );
      if (
        postDiff.hasPush &&
        !fetchedGistMedia &&
        pulled.hasRemoteMedia &&
        hasMissingActiveMedia(finalBundle.mediaIndex, finalMediaAssets)
      ) {
        const remoteMedia = await deps.fetchGistMediaFile({
          rawUrl: pulled.remoteMediaRawUrl,
          inlineContent: pulled.remoteMediaInlineContent,
          truncated: pulled.remoteMediaTruncated,
        });
        if (remoteMedia) {
          const filled = mergeSyncBundles(
            finalBundle,
            finalBundle,
            finalMediaAssets,
            remoteMedia.assets
          );
          finalMediaAssets = filled.mergedMediaAssets;
          postDiff = computeMediaDiff(
            finalBundle.mediaIndex,
            remoteNormCore?.mediaIndex ?? {},
            finalMediaAssets
          );
        }
      }

      const hasAnyFinalMedia = Object.keys(finalMediaAssets).length > 0;
      const safeToPushMedia =
        !pulled.hasRemoteMedia ||
        !hasMissingActiveMedia(remoteNormCore?.mediaIndex ?? {}, finalMediaAssets);
      const needMediaPush =
        safeToPushMedia &&
        (postDiff.hasPush ||
          (remoteMigratedFromV1 && hasAnyFinalMedia) ||
          (!pulled.hasRemoteMedia && hasAnyFinalMedia));

      if (needCorePush || needMediaPush) {
        const pushed = await deps.pushToGitHubGist(
          effectiveGistConfig,
          finalBundle,
          needMediaPush
            ? { mediaBundle: createSyncMediaBundle(finalMediaAssets, now) }
            : undefined
        );
        if (pushed.gistId && pushed.gistId !== effectiveGistConfig.gistId) {
          effectiveGistConfig = { ...effectiveGistConfig, gistId: pushed.gistId };
          deps.setGistConfig(effectiveGistConfig);
          await deps.saveGistSyncConfig(effectiveGistConfig);
        }
        nextEtag = pushed.etag ?? null;
        if (nextEtag !== snap.gistEtag) {
          await deps.saveGistEtag(nextEtag);
        }
      }

      if (nextEtag !== snap.gistEtag) {
        deps.setGistEtag(nextEtag);
      }

      if (mutationEpoch === mergeEpoch) {
        localDirtyForGist = false;
        if (mediaMutationEpoch === mergeMediaEpoch) {
          localMediaDirtyForGist = false;
        }
      } else {
        localDirtyForGist = true;
      }
      persistGistDirtyFlags();
      deps.setLastSyncedAt(now);
      deps.setGistSyncState({ status: 'synced', lastSyncedAt: now, errorMessage: null });

      if (!options.silent) {
        deps.toast(`私有 Gist 云同步成功：${formatMergeSummaryToast(summary)}`, 'success');
      }

      return { summary, remoteChanged: localStateChanged };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GitHub Gist 同步失败';
      deps.setGistSyncState({ status: 'error', errorMessage: msg });
      if (!options.silent) {
        deps.toast(`Gist 云同步失败：${msg}`, 'error');
      }
      throw err;
    }
  }

  async function runSerializedCycle(params: {
    mac: boolean;
    gist: boolean;
    reason: SyncReason;
    silent: boolean;
  }): Promise<void> {
    await enqueue(async () => {
      if (params.mac) {
        const snapBeforeMac = deps.getSnapshot();
        if (canSyncMac(snapBeforeMac)) {
          try {
            await executeMacSync({ reason: params.reason, silent: params.silent });
          } catch {
            // Keep serialized cycle moving to Gist even if Mac failed on background sync
            if (!params.silent) throw new Error('Mac sync failed');
          }
        }
      }

      if (params.gist) {
        const snapBeforeGist = deps.getSnapshot();
        if (canSyncGistAuto(snapBeforeGist)) {
          try {
            const gistRes = await executeGistSync({
              reason: params.reason,
              silent: params.silent,
            });
            // Follow-up Mac write-back if Gist brought remote changes!
            if (gistRes.remoteChanged) {
              const snapAfterGist = deps.getSnapshot();
              if (canSyncMac(snapAfterGist)) {
                await executeMacSync({ reason: 'mutation', silent: true }).catch(() => {});
              }
            }
          } catch {
            if (!params.silent) throw new Error('Gist sync failed');
          }
        }
      }
    });
  }

  function scheduleAfterMutation(options?: { mediaChanged?: boolean }): void {
    if (disposed) return;
    scheduleLocalDailySnapshot();

    const snap = deps.getSnapshot();
    mutationEpoch += 1;
    localDirtyForMac = true;
    localDirtyForGist = true;
    if (options?.mediaChanged) {
      mediaMutationEpoch += 1;
      localMediaDirtyForMac = true;
      localMediaDirtyForGist = true;
    }
    persistGistDirtyFlags();

    if (canSyncMac(snap)) {
      pendingMac = true;
      deps.setAutoSaveState({ status: 'pending', errorMessage: null });
      clearMacTimer();
      macDebounceTimer = setTimeout(() => {
        macDebounceTimer = null;
        if (disposed || !pendingMac) return;
        void enqueue(async () => {
          const latest = deps.getSnapshot();
          if (!canSyncMac(latest)) return;
          await executeMacSync({ reason: 'mutation', silent: true }).catch(() => {});
        });
      }, deps.macDebounceMs ?? 1500);
    }

    if (canSyncGistAuto(snap)) {
      pendingGist = true;
      clearGistTimer();
      gistDebounceTimer = setTimeout(() => {
        gistDebounceTimer = null;
        if (disposed || !pendingGist) return;
        void enqueue(async () => {
          const latest = deps.getSnapshot();
          if (!canSyncGistAuto(latest)) return;
          const gistRes = await executeGistSync({ reason: 'mutation', silent: true }).catch(
            () => null
          );
          if (gistRes?.remoteChanged && canSyncMac(deps.getSnapshot())) {
            await executeMacSync({ reason: 'mutation', silent: true }).catch(() => {});
          }
        });
      }, deps.gistDebounceMs ?? 3000);
    }
  }

  function cancelPendingMacAutoSave(): void {
    clearMacTimer();
    pendingMac = false;
  }

  async function runStartupSync(): Promise<void> {
    const snap = deps.getSnapshot();
    const hasLocalData =
      Boolean(snap.rawMarkdown) ||
      snap.reviewLogs.length > 0 ||
      snap.studySessions.length > 0 ||
      Object.keys(snap.overrides).length > 0;
    const shouldMac =
      canSyncMac(snap) && (Boolean(snap.localBridge.syncFileExists) || hasLocalData);
    const shouldGist = canSyncGistAuto(snap);

    if (!shouldMac && canSyncMac(snap)) {
      deps.setAutoSaveState({ status: 'saved', lastSavedAt: useSyncStore.getState().lastSyncedAt });
    }

    if (!shouldMac && !shouldGist) return;
    await runSerializedCycle({ mac: shouldMac, gist: shouldGist, reason: 'startup', silent: true });
  }

  async function runFocusSync(): Promise<void> {
    const snap = deps.getSnapshot();
    const shouldMac = canSyncMac(snap);
    const shouldGist = canSyncGistAuto(snap);
    if (!shouldMac && !shouldGist) return;
    await runSerializedCycle({ mac: shouldMac, gist: shouldGist, reason: 'focus', silent: true });
  }

  async function syncMacNow(options?: {
    reason?: SyncReason;
    silent?: boolean;
  }): Promise<MergeSummary> {
    clearMacTimer();
    pendingMac = false;
    return enqueue(async () => {
      const res = await executeMacSync({
        reason: options?.reason ?? 'manual',
        silent: options?.silent ?? false,
      });
      return res.summary;
    });
  }

  async function syncGistNow(options?: {
    reason?: SyncReason;
    silent?: boolean;
  }): Promise<MergeSummary> {
    clearGistTimer();
    pendingGist = false;
    return enqueue(async () => {
      const res = await executeGistSync({
        reason: options?.reason ?? 'manual',
        silent: options?.silent ?? false,
      });
      if (res.remoteChanged && canSyncMac(deps.getSnapshot())) {
        await executeMacSync({ reason: 'mutation', silent: true }).catch(() => {});
      }
      return res.summary;
    });
  }

  async function retryMacAutoSave(): Promise<void> {
    clearMacTimer();
    pendingMac = false;
    await enqueue(async () => {
      await executeMacSync({ reason: 'mutation', silent: true });
    });
  }

  function flushOnPageHide(): boolean {
    clearMacTimer();
    const snap = deps.getSnapshot();
    if (!canSyncMac(snap)) return false;
    if (!localDirtyForMac && !pendingMac) return false;
    if (localMediaDirtyForMac) return false;

    const coreBundle = buildCoreBundleFromSnapshot(snap);
    const coreOnly: SyncBundleV2 = { ...coreBundle };
    delete coreOnly.embeddedMedia;
    const probeBytes = new TextEncoder().encode(
      JSON.stringify({
        syncPath: snap.settings.icloudSyncPath,
        bundle: coreOnly,
        mode: 'beacon',
        ...(typeof lastKnownSyncMtime === 'number' ? { expectedMtimeMs: lastKnownSyncMtime } : {}),
      })
    ).length;
    if (probeBytes >= 60_000) {
      return false;
    }

    pendingMac = false;
    localDirtyForMac = false;
    void Promise.resolve(
      deps.sendMacKeepaliveFlush(coreBundle, snap.settings.icloudSyncPath, lastKnownSyncMtime)
    )
      .then((ok) => {
        if (!ok && !disposed) {
          localDirtyForMac = true;
        }
      })
      .catch(() => {
        if (!disposed) {
          localDirtyForMac = true;
        }
      });
    return true;
  }

  async function applyRestoredBundle(
    rawBundle: AnySyncBundle,
    label: string,
    mtimeMs?: number
  ): Promise<void> {
    const snap = deps.getSnapshot();
    const normalized = normalizeIncomingSyncBundle(rawBundle);
    const bundle = normalized.core;
    const restoredResets = bundle.pegResetAt ?? {};
    const restoredProgressResetAt = bundle.progressResetAt ?? 0;

    const restoredSettings: UserSettings = {
      ...createDefaultSettings(),
      ...bundle.settings,
      icloudSyncPath: normalizeSyncPath(bundle.settings.icloudSyncPath),
      autoSaveEnabled: bundle.settings.autoSaveEnabled ?? snap.settings.autoSaveEnabled ?? true,
      showCardActionButtons: bundle.settings.showCardActionButtons ?? false,
    };

    const migratedOvRaw = migrateLegacyWeakOverrides(
      bundle.overrides,
      bundle.reviewLogs,
      restoredSettings.primaryTrack
    ).overrides;
    const migratedOv: Record<string, CorePegOverride> = {};
    for (const [num, ov] of Object.entries(migratedOvRaw)) {
      migratedOv[num] = stripImageFromOverride(ov);
    }

    const rebuiltCards = replayLogsToCardStates(
      bundle.reviewLogs,
      restoredResets,
      restoredProgressResetAt,
      restoredSettings.targetRetention
    );

    const hasExtractedMedia = Object.keys(normalized.extractedMedia).length > 0;
    const nextMediaAssets = hasExtractedMedia
      ? { ...snap.mediaAssets, ...normalized.extractedMedia }
      : snap.mediaAssets;
    const nextMediaIndex =
      Object.keys(bundle.mediaIndex).length > 0 ? bundle.mediaIndex : snap.mediaIndex;

    const now = Date.now();
    const restoredMd = bundle.pegsMarkdown ?? snap.rawMarkdown;
    const restoredMdTs = bundle.pegsMarkdownUpdatedAt ?? (restoredMd ? now : 0);
    const restoredSessions = bundle.studySessions ?? [];
    const restoredNotes = bundle.dailyNotes ?? {};
    const restoredQuests = bundle.dailyQuests ?? {};
    const restoredDeletedIds = bundle.deletedReviewLogIds ?? [];

    const restoredCoreBundleInitial = buildSyncBundle({
      deviceId: snap.deviceId,
      reviewLogs: bundle.reviewLogs,
      overrides: migratedOv,
      mediaIndex: nextMediaIndex,
      settings: restoredSettings,
      pegsMarkdown: restoredMd || undefined,
      pegsMarkdownUpdatedAt: restoredMdTs || undefined,
      studySessions: restoredSessions,
      dailyNotes: restoredNotes,
      dailyQuests: restoredQuests,
      pegResetAt: restoredResets,
      progressResetAt: restoredProgressResetAt || undefined,
      deletedReviewLogIds: restoredDeletedIds.length > 0 ? restoredDeletedIds : undefined,
    });

    const mdWrite = await maybeAutoWritePegsMarkdown({
      snap,
      bundle: restoredCoreBundleInitial,
      now,
    });
    const restoredCoreBundle = mdWrite.bundle;
    const finalRestoredMd = restoredCoreBundle.pegsMarkdown ?? restoredMd;
    const finalRestoredMdTs = restoredCoreBundle.pegsMarkdownUpdatedAt ?? restoredMdTs;
    const finalRestoredOverrides = restoredCoreBundle.overrides;

    await deps.persistMergedState({
      cards: rebuiltCards,
      reviewLogs: bundle.reviewLogs,
      overrides: finalRestoredOverrides,
      mediaAssets: hasExtractedMedia ? nextMediaAssets : undefined,
      mediaIndex: nextMediaIndex,
      settings: restoredSettings,
      syncedAt: now,
      pegsMarkdown: finalRestoredMd || undefined,
      pegsMarkdownUpdatedAt: finalRestoredMdTs || undefined,
      studySessions: restoredSessions,
      dailyNotes: restoredNotes,
      dailyQuests: restoredQuests,
      pegResetAt: restoredResets,
      progressResetAt: restoredProgressResetAt,
      deletedReviewLogIds: restoredDeletedIds,
    });

    deps.applyMergedState({
      cards: rebuiltCards,
      reviewLogs: bundle.reviewLogs,
      overrides: finalRestoredOverrides,
      mediaAssets: nextMediaAssets,
      mediaIndex: nextMediaIndex,
      settings: restoredSettings,
      rawMarkdown: finalRestoredMd,
      pegsMarkdownUpdatedAt: finalRestoredMdTs,
      ...(mdWrite.diskMarkdown !== undefined ? { diskMarkdown: mdWrite.diskMarkdown } : {}),
      studySessions: restoredSessions,
      dailyNotes: restoredNotes,
      dailyQuests: restoredQuests,
      pegResetAt: restoredResets,
      progressResetAt: restoredProgressResetAt,
      deletedReviewLogIds: restoredDeletedIds,
    });

    let effectiveSyncMtime = mtimeMs;
    if (
      mdWrite.wrote &&
      snap.localBridge.available &&
      !snap.localBridge.pathError &&
      !coreBundlesEqual(restoredCoreBundleInitial, restoredCoreBundle)
    ) {
      try {
        const pushedMac = await deps.pushToMacICloud(
          restoredCoreBundle,
          restoredSettings.icloudSyncPath
        );
        effectiveSyncMtime = pushedMac.mtimeMs;
      } catch {
        // Keep restore successful even if follow-up sync.json update fails
      }
    }

    if (effectiveSyncMtime) {
      lastKnownSyncMtime = effectiveSyncMtime;
    }

    deps.setLastSyncedAt(now);
    deps.setCorruptedSyncInfo(null);
    deps.setAutoSaveState({ status: 'saved', lastSavedAt: now, errorMessage: null });
    localDirtyForMac = false;

    // When Gist auto-sync is enabled, directly overwrite remote Gist with the restored state
    // (without pulling/merging) so newer remote logs or progressResetAt cannot resurrect on next sync.
    let gistOverwriteStatus: 'skipped' | 'synced' | 'failed' = 'skipped';
    let gistOverwriteError = '';
    if (canSyncGistAuto(snap)) {
      deps.setGistSyncState({ status: 'syncing', errorMessage: null });
      try {
        const pushed = await deps.pushToGitHubGist(
          snap.gistConfig,
          restoredCoreBundle,
          hasExtractedMedia
            ? { mediaBundle: createSyncMediaBundle(nextMediaAssets, now) }
            : undefined
        );
        if (pushed.gistId && pushed.gistId !== snap.gistConfig.gistId) {
          const updatedConfig = { ...snap.gistConfig, gistId: pushed.gistId };
          deps.setGistConfig(updatedConfig);
          await deps.saveGistSyncConfig(updatedConfig);
        }
        if (pushed.etag) {
          deps.setGistEtag(pushed.etag);
          await deps.saveGistEtag(pushed.etag);
        } else {
          deps.setGistEtag(null);
          await deps.saveGistEtag(null);
        }
        localDirtyForGist = false;
        localMediaDirtyForGist = false;
        persistGistDirtyFlags();
        deps.setGistSyncState({ status: 'synced', lastSyncedAt: now, errorMessage: null });
        gistOverwriteStatus = 'synced';
      } catch (err) {
        gistOverwriteError = err instanceof Error ? err.message : '覆盖云端 Gist 失败';
        localDirtyForGist = true;
        persistGistDirtyFlags();
        deps.setGistSyncState({ status: 'error', errorMessage: gistOverwriteError });
        gistOverwriteStatus = 'failed';
      }
    }

    broadcastStateUpdated();

    await deps.refreshBackups();
    if (gistOverwriteStatus === 'synced') {
      deps.toast(
        `已成功恢复到备份版本（${label}），共恢复 ${bundle.reviewLogs.length} 条复习记录，并已同步覆盖云端 Gist`,
        'success'
      );
    } else if (gistOverwriteStatus === 'failed') {
      deps.toast(
        `已恢复本机备份（${label}），但覆盖云端 Gist 失败（${gistOverwriteError}）；联网后请重新恢复或核对云端`,
        'error'
      );
    } else {
      deps.toast(
        `已成功恢复到备份版本（${label}），共恢复 ${bundle.reviewLogs.length} 条复习记录`,
        'success'
      );
    }
  }

  async function restoreFromBackup(
    source: 'mac-file' | 'browser-local',
    id: string
  ): Promise<void> {
    clearMacTimer();
    clearGistTimer();
    pendingMac = false;
    pendingGist = false;

    await enqueue(async () => {
      await savePreRestoreSnapshot();
      const snap = deps.getSnapshot();

      if (source === 'mac-file') {
        const res = await deps.restoreMacBackupFile(id, snap.settings.icloudSyncPath);
        await applyRestoredBundle(res.bundle, id, res.mtimeMs);
      } else {
        const payload = await deps.getLocalSnapshotPayload(id);
        if (!payload || !isValidSyncBundle(payload)) {
          throw new Error('选中的本机快照不存在或已失效');
        }
        let mtimeMs: number | undefined;
        if (snap.localBridge.available && !snap.localBridge.pathError) {
          const pushed = await deps.pushToMacICloud(payload, snap.settings.icloudSyncPath);
          mtimeMs = pushed.mtimeMs;
        }
        await applyRestoredBundle(payload, id, mtimeMs);
      }
    });
  }

  async function importSyncFile(file: File): Promise<MergeSummary> {
    const text = await file.text();
    const parsed: unknown = JSON.parse(text);
    if (!isValidSyncBundle(parsed)) {
      throw new Error('文件不是有效的数字桩同步包（sync.json）');
    }

    return enqueue(async () => {
      await savePreRestoreSnapshot('pre-import');

      const snap = deps.getSnapshot();
      const localBundle = buildCoreBundleFromSnapshot(snap);
      const merged = mergeSyncBundles(localBundle, parsed, snap.mediaAssets);
      const now = Date.now();
      const mdWrite = await maybeAutoWritePegsMarkdown({
        snap,
        bundle: merged.mergedBundle,
        now,
      });
      const finalBundle = mdWrite.bundle;
      const mergedMd = finalBundle.pegsMarkdown ?? snap.rawMarkdown;
      const mergedMdTs = finalBundle.pegsMarkdownUpdatedAt ?? snap.pegsMarkdownUpdatedAt;
      const mergedSessions = finalBundle.studySessions ?? [];
      const mergedNotes = finalBundle.dailyNotes ?? {};
      const mergedQuests = finalBundle.dailyQuests ?? {};
      const mergedResets = finalBundle.pegResetAt ?? {};
      const mergedProgressResetAt = finalBundle.progressResetAt ?? 0;
      const mergedDeletedIds = finalBundle.deletedReviewLogIds ?? [];

      await deps.persistMergedState({
        cards: merged.rebuiltCards,
        reviewLogs: finalBundle.reviewLogs,
        overrides: finalBundle.overrides,
        mediaAssets: merged.mediaChanged ? merged.mergedMediaAssets : undefined,
        mediaIndex: finalBundle.mediaIndex,
        settings: finalBundle.settings,
        syncedAt: now,
        pegsMarkdown: mergedMd || undefined,
        pegsMarkdownUpdatedAt: mergedMdTs || undefined,
        studySessions: mergedSessions,
        dailyNotes: mergedNotes,
        dailyQuests: mergedQuests,
        pegResetAt: mergedResets,
        progressResetAt: mergedProgressResetAt,
        deletedReviewLogIds: mergedDeletedIds,
      });

      deps.applyMergedState({
        cards: merged.rebuiltCards,
        reviewLogs: finalBundle.reviewLogs,
        overrides: finalBundle.overrides,
        mediaAssets: merged.mergedMediaAssets,
        mediaIndex: finalBundle.mediaIndex,
        settings: finalBundle.settings,
        rawMarkdown: mergedMd,
        pegsMarkdownUpdatedAt: mergedMdTs,
        ...(mdWrite.diskMarkdown !== undefined ? { diskMarkdown: mdWrite.diskMarkdown } : {}),
        studySessions: mergedSessions,
        dailyNotes: mergedNotes,
        dailyQuests: mergedQuests,
        pegResetAt: mergedResets,
        progressResetAt: mergedProgressResetAt,
        deletedReviewLogIds: mergedDeletedIds,
      });

      deps.setLastSyncedAt(now);
      broadcastStateUpdated();

      if (!mergedMd) {
        deps.toast(
          `已合入 ${merged.summary.addedLogs} 条记录，但该 sync.json 尚不含词库；请在 Mac 端打开一次自动写入，或直接导入 数字桩.md`,
          'info'
        );
      } else {
        deps.toast(`导入合并成功：${formatMergeSummaryToast(merged.summary)}`, 'success');
      }

      scheduleAfterMutation({ mediaChanged: merged.mediaChanged });
      void deps.refreshBackups();
      return merged.summary;
    });
  }

  function startBroadcastListener(): void {
    if (channel) return;
    const factory = deps.createBroadcastChannel ?? defaultCreateBroadcastChannel;
    const ch = factory(SYNC_BROADCAST_CHANNEL);
    if (!ch) return;
    channel = ch;

    ch.onmessage = (event: MessageEvent) => {
      const payload = event.data as {
        type?: string;
        senderTabId?: string;
        diskMarkdown?: string | null;
      } | null;
      if (!payload || payload.type !== 'state-updated' || payload.senderTabId === senderTabId) {
        return;
      }
      // Reload from IndexedDB cleanly without setting dirty flags or triggering a push loop
      void enqueue(async () => {
        const data = await deps.loadAllLocalData();
        deps.applyMergedState({
          cards: data.cards,
          reviewLogs: data.reviewLogs,
          overrides: data.overrides,
          mediaAssets: data.mediaAssets,
          mediaIndex: data.mediaIndex,
          settings: data.settings,
          rawMarkdown: data.pegsMarkdown ?? '',
          pegsMarkdownUpdatedAt: data.pegsMarkdownUpdatedAt,
          ...(payload.diskMarkdown !== undefined ? { diskMarkdown: payload.diskMarkdown } : {}),
          studySessions: data.studySessions,
          dailyNotes: data.dailyNotes,
          dailyQuests: data.dailyQuests,
          pegResetAt: data.pegResetAt,
          progressResetAt: data.progressResetAt,
          deletedReviewLogIds: data.deletedReviewLogIds,
        });
        deps.setGistConfig(data.gistConfig);
        deps.setGistEtag(data.gistEtag);
        deps.setLastSyncedAt(data.lastSyncedAt);
      }).catch(() => {});
    };
  }

  function stopBroadcastListener(): void {
    if (!channel) return;
    try {
      channel.onmessage = null;
      channel.close();
    } catch {
      // Ignore close errors
    }
    channel = null;
  }

  function dispose(): void {
    disposed = true;
    clearMacTimer();
    clearGistTimer();
    clearSnapshotTimer();
    stopBroadcastListener();
  }

  return {
    enqueue,
    scheduleAfterMutation,
    initDirtyFlags,
    markDirtyForSync,
    scheduleLocalDailySnapshot,
    cancelPendingMacAutoSave,
    runStartupSync,
    runFocusSync,
    syncMacNow,
    syncGistNow,
    retryMacAutoSave,
    flushOnPageHide,
    saveTodayLocalSnapshot,
    savePreRestoreSnapshot,
    createManualBackup,
    restoreFromBackup,
    importSyncFile,
    setLastKnownSyncMtime: (mtime) => {
      lastKnownSyncMtime = mtime;
    },
    getLastKnownSyncMtime: () => lastKnownSyncMtime,
    setLastKnownPegsMdMtime: (mtime) => {
      lastKnownPegsMdMtime = mtime;
    },
    getLastKnownPegsMdMtime: () => lastKnownPegsMdMtime,
    startBroadcastListener,
    stopBroadcastListener,
    broadcastStateUpdated,
    dispose,
  };
}

export const syncCoordinator = createSyncCoordinator();
