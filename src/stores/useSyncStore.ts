import { create } from 'zustand';
import {
  createDefaultSettings,
  loadLocalSnapshotMetas,
  normalizeSyncPath,
  saveGistEtag,
  saveGistSyncConfig,
  saveLastSyncedAt,
  saveSettings,
} from '../core/storage';
import {
  buildSyncBundle,
  checkLocalBridgeStatus,
  exportFileForDevice,
  fetchMacBackups,
  snapshotRecordToMeta,
  type LocalBridgeStatus,
} from '../core/syncEngine';
import { syncCoordinator } from '../services/syncCoordinator';
import type {
  BackupSnapshotMeta,
  GistSyncConfig,
  MergeSummary,
  UserSettings,
} from '../types/peg';
import { usePegStore } from './usePegStore';
import { useProgressStore } from './useProgressStore';
import { useUiStore } from './useUiStore';

export interface AutoSaveState {
  status: 'idle' | 'pending' | 'saving' | 'saved' | 'error';
  lastSavedAt: number | null;
  mdSavedAt: number | null;
  errorMessage: string | null;
}

export interface CorruptedSyncInfo {
  error: string;
  latestBackup: BackupSnapshotMeta | null;
}

export interface GistSyncState {
  status: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncedAt: number | null;
  errorMessage: string | null;
}

export interface SyncStoreState {
  ready: boolean;
  initError: string | null;
  deviceId: string;
  settings: UserSettings;
  gistConfig: GistSyncConfig;
  gistEtag: string | null;
  gistSyncState: GistSyncState;
  localBridge: LocalBridgeStatus;
  autoSaveState: AutoSaveState;
  lastSyncedAt: number | null;
  corruptedSyncInfo: CorruptedSyncInfo | null;
  macBackups: BackupSnapshotMeta[];
  localSnapshots: BackupSnapshotMeta[];
  hydrate: (data: {
    deviceId: string;
    settings: UserSettings;
    gistConfig: GistSyncConfig;
    gistEtag: string | null;
    lastSyncedAt: number | null;
    localBridge?: LocalBridgeStatus;
  }) => void;
  setReady: (ready: boolean) => void;
  setInitError: (error: string | null) => void;
  setLocalBridge: (status: LocalBridgeStatus) => void;
  setAutoSaveState: (patch: Partial<AutoSaveState>) => void;
  setGistSyncState: (patch: Partial<GistSyncState>) => void;
  setGistEtag: (etag: string | null) => void;
  setGistConfig: (config: GistSyncConfig) => void;
  setLastSyncedAt: (ts: number | null) => void;
  setCorruptedSyncInfo: (info: CorruptedSyncInfo | null) => void;
  updateSettings: (patch: Partial<Omit<UserSettings, 'updatedAt'>>) => Promise<void>;
  updateGistConfig: (patch: Partial<GistSyncConfig>) => Promise<void>;
  refreshLocalBridge: (syncPath?: string) => Promise<LocalBridgeStatus>;
  refreshBackups: () => Promise<void>;
  createManualBackup: () => Promise<void>;
  restoreFromBackup: (source: 'mac-file' | 'browser-local', id: string) => Promise<void>;
  importSyncFile: (file: File) => Promise<MergeSummary>;
  exportSyncFile: (options?: { includeMedia?: boolean }) => Promise<void>;
  syncWithMacICloud: () => Promise<MergeSummary>;
  syncWithGitHubGist: (options?: {
    silent?: boolean;
    reason?: 'manual' | 'startup' | 'focus' | 'mutation';
  }) => Promise<MergeSummary>;
  retryAutoSave: () => Promise<void>;
}

export const useSyncStore = create<SyncStoreState>((set, get) => ({
  ready: false,
  initError: null,
  deviceId: 'dev-init',
  settings: createDefaultSettings(),
  gistConfig: { token: '', gistId: '', autoSync: true },
  gistEtag: null,
  gistSyncState: { status: 'idle', lastSyncedAt: null, errorMessage: null },
  localBridge: { available: false },
  autoSaveState: { status: 'idle', lastSavedAt: null, mdSavedAt: null, errorMessage: null },
  lastSyncedAt: null,
  corruptedSyncInfo: null,
  macBackups: [],
  localSnapshots: [],

  hydrate: (data) => {
    set((prev) => ({
      deviceId: data.deviceId,
      settings: data.settings,
      gistConfig: data.gistConfig,
      gistEtag: data.gistEtag,
      lastSyncedAt: data.lastSyncedAt,
      localBridge: data.localBridge ?? prev.localBridge,
    }));
  },

  setReady: (ready) => set({ ready }),

  setInitError: (initError) => set({ initError }),

  setLocalBridge: (localBridge) => set({ localBridge }),

  setAutoSaveState: (patch) =>
    set((prev) => ({
      autoSaveState: { ...prev.autoSaveState, ...patch },
    })),

  setGistSyncState: (patch) =>
    set((prev) => ({
      gistSyncState: { ...prev.gistSyncState, ...patch },
    })),

  setGistEtag: (gistEtag) => set({ gistEtag }),

  setGistConfig: (gistConfig) => set({ gistConfig }),

  setLastSyncedAt: (lastSyncedAt) => set({ lastSyncedAt }),

  setCorruptedSyncInfo: (corruptedSyncInfo) => set({ corruptedSyncInfo }),

  updateSettings: async (patch) => {
    const prev = get();
    const next: UserSettings = {
      ...prev.settings,
      ...patch,
      icloudSyncPath: normalizeSyncPath(patch.icloudSyncPath ?? prev.settings.icloudSyncPath),
      updatedAt: Date.now(),
    };
    set({ settings: next });
    await saveSettings(next);

    if (
      patch.targetRetention !== undefined &&
      patch.targetRetention !== prev.settings.targetRetention
    ) {
      await useProgressStore.getState().rebuildCardsForRetention(next.targetRetention);
    }

    if (patch.icloudSyncPath !== undefined) {
      await get().refreshLocalBridge(next.icloudSyncPath);
    }

    if (patch.autoSaveEnabled === false) {
      syncCoordinator.cancelPendingMacAutoSave();
      set((state) => ({
        autoSaveState: { ...state.autoSaveState, status: 'idle', errorMessage: null },
      }));
      syncCoordinator.broadcastStateUpdated();
      return;
    }

    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
  },

  updateGistConfig: async (patch) => {
    const prev = get();
    const next: GistSyncConfig = {
      ...prev.gistConfig,
      ...patch,
    };
    const identityChanged =
      (patch.gistId !== undefined && patch.gistId.trim() !== prev.gistConfig.gistId.trim()) ||
      (patch.token !== undefined && patch.token.trim() !== prev.gistConfig.token.trim());

    set({
      gistConfig: next,
      ...(identityChanged ? { gistEtag: null } : {}),
    });

    await saveGistSyncConfig(next);
    if (identityChanged) {
      await saveGistEtag(null);
    }
    syncCoordinator.broadcastStateUpdated();
  },

  refreshLocalBridge: async (syncPath) => {
    const targetPath = syncPath ?? get().settings.icloudSyncPath;
    const status = await checkLocalBridgeStatus(targetPath);
    if (status.syncFileMtimeMs) {
      syncCoordinator.setLastKnownSyncMtime(status.syncFileMtimeMs);
    }
    if (status.pegsMdMtimeMs) {
      syncCoordinator.setLastKnownPegsMdMtime(status.pegsMdMtimeMs);
    }
    set({ localBridge: status });
    return status;
  },

  refreshBackups: async () => {
    const { localBridge } = get();
    const [macResult, localMetasResult] = await Promise.allSettled([
      localBridge.available ? fetchMacBackups() : Promise.resolve([]),
      loadLocalSnapshotMetas(),
    ]);

    const macBackups = macResult.status === 'fulfilled' ? macResult.value : get().macBackups;
    const localSnapshots =
      localMetasResult.status === 'fulfilled'
        ? localMetasResult.value.map(snapshotRecordToMeta)
        : get().localSnapshots;

    set({ macBackups, localSnapshots });
  },

  createManualBackup: async () => {
    await syncCoordinator.createManualBackup();
  },

  restoreFromBackup: async (source, id) => {
    await syncCoordinator.restoreFromBackup(source, id);
  },

  importSyncFile: async (file) => {
    return syncCoordinator.importSyncFile(file);
  },

  exportSyncFile: async (options) => {
    const includeMedia = options?.includeMedia ?? true;
    const { deviceId, settings } = get();
    const { rawMarkdown, pegsMarkdownUpdatedAt, overrides, mediaIndex, mediaAssets } =
      usePegStore.getState();
    const {
      reviewLogs,
      studySessions,
      dailyNotes,
      dailyQuests,
      pegResetAt,
      progressResetAt,
      deletedReviewLogIds,
    } = useProgressStore.getState();

    const bundle = buildSyncBundle({
      deviceId,
      reviewLogs,
      overrides,
      mediaIndex,
      settings,
      pegsMarkdown: rawMarkdown || undefined,
      pegsMarkdownUpdatedAt: pegsMarkdownUpdatedAt || undefined,
      studySessions,
      dailyNotes,
      dailyQuests,
      pegResetAt,
      progressResetAt: progressResetAt || undefined,
      deletedReviewLogIds: deletedReviewLogIds.length > 0 ? deletedReviewLogIds : undefined,
      embeddedMedia: includeMedia && Object.keys(mediaAssets).length > 0 ? mediaAssets : undefined,
    });

    const json = JSON.stringify(bundle);
    const filename = includeMedia ? 'sync.json' : 'sync-core.json';
    const mode = await exportFileForDevice(filename, json, 'application/json');
    const now = Date.now();
    set({ lastSyncedAt: now });
    await saveLastSyncedAt(now);
    void syncCoordinator.saveTodayLocalSnapshot().catch(() => {});

    useUiStore.getState().toast(
      mode === 'shared'
        ? `已调起系统分享，请选择「存储到文件」保存 ${filename}`
        : includeMedia
          ? '已导出含配图完整 sync.json（可直接导入 iPhone 或覆盖本地同步文件）'
          : '已导出轻量核心同步包 sync-core.json（不含配图）',
      'success'
    );
  },

  syncWithMacICloud: async () => {
    return syncCoordinator.syncMacNow();
  },

  syncWithGitHubGist: async (options) => {
    return syncCoordinator.syncGistNow(options);
  },

  retryAutoSave: async () => {
    await syncCoordinator.retryMacAutoSave();
  },
}));
