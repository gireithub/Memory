import { makeResetKey, replayLogsToCardStates } from '../core/fsrsEngine';
import {
  formatPegNumList,
  migrateLegacyWeakOverrides,
  parsePegsMarkdown,
  reconcileDiskMarkdownWithOverrides,
  resolveWeakTracks,
} from '../core/pegParser';
import {
  loadAllLocalData,
  replaceCardsStore,
  saveOverride,
  savePegResetAt,
  savePegsMarkdown,
} from '../core/storage';
import {
  checkLocalBridgeStatus,
  fetchPegsMdFromProject,
} from '../core/syncEngine';
import { stripImageFromOverride } from '../core/syncSchema';
import { cleanCoreOverride, usePegStore } from '../stores/usePegStore';
import { useProgressStore } from '../stores/useProgressStore';
import { useSyncStore } from '../stores/useSyncStore';
import { useUiStore } from '../stores/useUiStore';
import type { CorePegOverride } from '../types/peg';
import { syncCoordinator } from './syncCoordinator';

const FOCUS_PULL_COOLDOWN_MS = 5000;

function applyThemeToDocument(theme: 'system' | 'light' | 'dark'): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const root = document.documentElement;
  const prefersDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const shouldDark = theme === 'dark' || (theme === 'system' && prefersDark);
  root.classList.toggle('dark', shouldDark);
}

/**
 * Initializes the Memory PWA runtime outside React components:
 * - Hydrates all 4 domain Zustand stores from IndexedDB v4
 * - Probes Mac local bridge & detects `数字桩.md` edits (auto-resetting changed peg tracks)
 * - Binds theme, focus/visibility, pagehide keepalive flush, and BroadcastChannel listeners
 * - Triggers startup serialized sync & lightweight backup listing
 *
 * Returns a StrictMode-safe cleanup function.
 */
export function initAppRuntime(): () => void {
  let active = true;
  let lastFocusCheckAt = 0;

  // 1. Reactive theme subscription + OS color-scheme listener
  applyThemeToDocument(useSyncStore.getState().settings.theme);
  let lastTheme = useSyncStore.getState().settings.theme;
  const unsubTheme = useSyncStore.subscribe((state) => {
    if (state.settings.theme !== lastTheme) {
      lastTheme = state.settings.theme;
      applyThemeToDocument(lastTheme);
    }
  });

  const mediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
  const onMediaChange = () => applyThemeToDocument(useSyncStore.getState().settings.theme);
  mediaQuery?.addEventListener('change', onMediaChange);

  // 2. Focus / visibility / pagehide handlers
  const checkExternalFilesOnReturn = async () => {
    if (!active) return;
    const now = Date.now();
    if (now - lastFocusCheckAt < FOCUS_PULL_COOLDOWN_MS) return;
    lastFocusCheckAt = now;

    const syncState = useSyncStore.getState();
    const { localBridge, settings } = syncState;

    if (localBridge.available && !localBridge.pathError) {
      try {
        const status = await checkLocalBridgeStatus(settings.icloudSyncPath);
        if (!active) return;
        useSyncStore.getState().setLocalBridge(status);

        // Check if 数字桩.md changed externally on disk (serialized through syncCoordinator queue)
        if (
          status.available &&
          status.pegsMdExists &&
          status.pegsMdMtimeMs &&
          status.pegsMdMtimeMs !== syncCoordinator.getLastKnownPegsMdMtime()
        ) {
          await syncCoordinator.enqueue(async () => {
            if (!active) return;
            const diskMd = await fetchPegsMdFromProject();
            if (!active) return;
            syncCoordinator.setLastKnownPegsMdMtime(diskMd.mtimeMs ?? status.pegsMdMtimeMs ?? null);

            const pegState = usePegStore.getState();
            if (diskMd.exists && diskMd.content) {
              const parsed = parsePegsMarkdown(diskMd.content);
              if (parsed.length === 110) {
                const diskTs = Math.round(diskMd.mtimeMs ?? status.pegsMdMtimeMs ?? Date.now());
                if (diskMd.content !== pegState.rawMarkdown) {
                  const updatedAt = Math.max(Date.now(), diskTs, pegState.pegsMarkdownUpdatedAt + 1);
                  const reconciled = reconcileDiskMarkdownWithOverrides({
                    prevMarkdown: pegState.rawMarkdown,
                    diskMarkdown: diskMd.content,
                    diskMtimeMs: diskTs,
                    overrides: pegState.overrides,
                    now: updatedAt,
                  });
                  await Promise.all([
                    savePegsMarkdown(diskMd.content, updatedAt),
                    ...reconciled.clearedOverrideNums.map((num) =>
                      saveOverride(reconciled.overrides[num])
                    ),
                  ]);
                  const latestPeg = usePegStore.getState();
                  usePegStore.getState().hydrate({
                    rawMarkdown: diskMd.content,
                    pegsMarkdownUpdatedAt: updatedAt,
                    overrides: reconciled.overrides,
                    mediaAssets: latestPeg.mediaAssets,
                    mediaIndex: latestPeg.mediaIndex,
                    diskMarkdown: diskMd.content,
                  });

                  if (reconciled.effectiveTrackChanges.length > 0) {
                    await useProgressStore
                      .getState()
                      .applyPegTrackResets(reconciled.effectiveTrackChanges, updatedAt);
                    useUiStore
                      .getState()
                      .toast(
                        `检测到 数字桩.md 修改，已自动归零重新记忆：${formatPegNumList(
                          reconciled.effectiveTrackChanges.map((c) => c.num)
                        )}`,
                        'info'
                      );
                  }
                  syncCoordinator.broadcastStateUpdated();
                  syncCoordinator.scheduleAfterMutation();
                } else {
                  usePegStore.getState().setDiskMarkdown(diskMd.content);
                }
              }
            }
          });
        }

        // Pull Mac sync.json if mtime changed (serialized with Gist via runFocusSync)
        const macFileChanged = Boolean(
          settings.autoSaveEnabled &&
            status.available &&
            !status.pathError &&
            status.syncFileExists &&
            status.syncFileMtimeMs &&
            status.syncFileMtimeMs !== syncCoordinator.getLastKnownSyncMtime()
        );
        const gistEnabled = Boolean(
          syncState.gistConfig.token.trim() && syncState.gistConfig.autoSync
        );

        if (macFileChanged) {
          await syncCoordinator.runFocusSync();
          return;
        }
        if (gistEnabled) {
          await syncCoordinator.syncGistNow({ reason: 'focus', silent: true }).catch(() => {});
          return;
        }
      } catch {
        // Ignore transient focus probe errors
      }
      return;
    }

    // Mobile / browser without local bridge: check Gist on refocus
    if (syncState.gistConfig.token.trim() && syncState.gistConfig.autoSync) {
      void syncCoordinator.syncGistNow({ reason: 'focus', silent: true }).catch(() => {});
    }
  };

  const handleVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      syncCoordinator.flushOnPageHide();
    } else if (document.visibilityState === 'visible') {
      void checkExternalFilesOnReturn();
    }
  };

  const handleWindowFocus = () => {
    void checkExternalFilesOnReturn();
  };

  const handlePageHide = () => {
    syncCoordinator.flushOnPageHide();
  };

  const handleOnline = () => {
    void syncCoordinator.runFocusSync().catch(() => {});
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);
  }

  syncCoordinator.startBroadcastListener();

  // 3. Initial IndexedDB hydration + Mac local bridge probe + startup sync
  void (async () => {
    try {
      const data = await loadAllLocalData();
      if (!active) return;

      let initialMd = data.pegsMarkdown ?? '';
      let initialMdTs = data.pegsMarkdownUpdatedAt;
      const initialPegResetAt = { ...data.pegResetAt };
      let initialOverrides: Record<string, CorePegOverride> = { ...data.overrides };
      let initialCards = data.cards;

      // One-time migration of legacy global `flaggedWeak` into per-track `flaggedWeakTracks`
      const migrated = migrateLegacyWeakOverrides(
        initialOverrides,
        data.reviewLogs,
        data.settings.primaryTrack
      );
      if (migrated.changed) {
        const cleanedMap: Record<string, CorePegOverride> = {};
        for (const [num, ov] of Object.entries(migrated.overrides)) {
          cleanedMap[num] = stripImageFromOverride(ov);
        }
        initialOverrides = cleanedMap;
        await Promise.all(Object.values(initialOverrides).map((ov) => saveOverride(ov)));
      }

      const status = await checkLocalBridgeStatus(data.settings.icloudSyncPath);
      if (!active) return;

      if (status.syncFileMtimeMs) {
        syncCoordinator.setLastKnownSyncMtime(status.syncFileMtimeMs);
      }
      if (status.pegsMdMtimeMs) {
        syncCoordinator.setLastKnownPegsMdMtime(status.pegsMdMtimeMs);
      }

      let startupAutoResetNums: string[] = [];
      let initialDiskMd: string | null = null;
      let startupDiskChanged = false;

      if (status.available && status.pegsMdExists) {
        try {
          const diskMd = await fetchPegsMdFromProject();
          if (active && diskMd.exists && diskMd.content) {
            const parsed = parsePegsMarkdown(diskMd.content);
            if (parsed.length === 110) {
              initialDiskMd = diskMd.content;
              syncCoordinator.setLastKnownPegsMdMtime(
                diskMd.mtimeMs ?? syncCoordinator.getLastKnownPegsMdMtime()
              );
              if (!initialMd || diskMd.content !== initialMd) {
                startupDiskChanged = true;
                const diskTs = Math.round(diskMd.mtimeMs ?? Date.now());
                const resetNow = Date.now();
                const nextMdTs = Math.max(resetNow, diskTs, initialMdTs + 1);
                const reconciled = reconcileDiskMarkdownWithOverrides({
                  prevMarkdown: initialMd,
                  diskMarkdown: diskMd.content,
                  diskMtimeMs: diskTs,
                  overrides: initialOverrides,
                  now: nextMdTs,
                });

                const ovUpdatesMap = new Map<string, CorePegOverride>();
                if (reconciled.overridesChanged) {
                  initialOverrides = reconciled.overrides;
                  for (const num of reconciled.clearedOverrideNums) {
                    ovUpdatesMap.set(num, initialOverrides[num]);
                  }
                }

                if (reconciled.effectiveTrackChanges.length > 0) {
                  for (const ch of reconciled.effectiveTrackChanges) {
                    for (const t of ch.tracks) {
                      const rKey = makeResetKey(ch.num, t);
                      initialPegResetAt[rKey] = Math.max(nextMdTs, (initialPegResetAt[rKey] ?? 0) + 1);
                    }
                    const existingOv = initialOverrides[ch.num];
                    if (existingOv) {
                      const wt = resolveWeakTracks(existingOv);
                      for (const t of ch.tracks) wt[t] = false;
                      const cleaned = cleanCoreOverride({
                        ...existingOv,
                        flaggedWeakTracks: wt,
                        updatedAt: Math.max(nextMdTs, (existingOv.updatedAt ?? 0) + 1),
                      });
                      initialOverrides[ch.num] = cleaned;
                      ovUpdatesMap.set(ch.num, cleaned);
                    }
                  }
                  initialCards = replayLogsToCardStates(
                    data.reviewLogs,
                    initialPegResetAt,
                    data.progressResetAt,
                    data.settings.targetRetention
                  );
                  await Promise.all([
                    savePegResetAt(initialPegResetAt),
                    replaceCardsStore(initialCards),
                  ]);
                  startupAutoResetNums = reconciled.effectiveTrackChanges.map((c) => c.num);
                }

                initialMd = diskMd.content;
                initialMdTs = nextMdTs;
                await Promise.all([
                  savePegsMarkdown(initialMd, initialMdTs),
                  ...Array.from(ovUpdatesMap.values()).map((ov) => saveOverride(ov)),
                ]);
              }
            }
          }
        } catch (err) {
          console.warn('Failed to load local 数字桩.md:', err);
        }
      }

      if (!active) return;

      // Always ensure card states reflect latest cognitive replay rules, resets, and targetRetention
      if (data.reviewLogs.length > 0 && startupAutoResetNums.length === 0) {
        initialCards = replayLogsToCardStates(
          data.reviewLogs,
          initialPegResetAt,
          data.progressResetAt,
          data.settings.targetRetention
        );
      }

      // Hydrate all domain stores
      usePegStore.getState().hydrate({
        rawMarkdown: initialMd,
        pegsMarkdownUpdatedAt: initialMdTs,
        overrides: initialOverrides,
        mediaAssets: data.mediaAssets,
        mediaIndex: data.mediaIndex,
        diskMarkdown: initialDiskMd,
      });

      useProgressStore.getState().hydrate({
        cards: initialCards,
        reviewLogs: data.reviewLogs,
        studySessions: data.studySessions,
        dailyNotes: data.dailyNotes,
        dailyQuests: data.dailyQuests,
        pegResetAt: initialPegResetAt,
        progressResetAt: data.progressResetAt,
        deletedReviewLogIds: data.deletedReviewLogIds,
      });

      useSyncStore.getState().hydrate({
        deviceId: data.deviceId,
        settings: data.settings,
        gistConfig: data.gistConfig,
        gistEtag: data.gistEtag,
        lastSyncedAt: data.lastSyncedAt,
        localBridge: status,
      });

      syncCoordinator.initDirtyFlags(data.gistDirtyFlags);
      if (startupDiskChanged) {
        syncCoordinator.markDirtyForSync();
      }

      applyThemeToDocument(data.settings.theme);
      useSyncStore.getState().setInitError(null);
      useSyncStore.getState().setReady(true);

      if (startupAutoResetNums.length > 0) {
        useUiStore
          .getState()
          .toast(`检测到词库更新，已自动归零重新记忆：${startupAutoResetNums.join('、')}`, 'info');
      }

      void syncCoordinator.saveTodayLocalSnapshot().catch(() => {});
      void useSyncStore.getState().refreshBackups();
      void syncCoordinator.runStartupSync().catch(() => {});
    } catch (err) {
      console.error('Failed to load IndexedDB:', err);
      if (active) {
        const msg = err instanceof Error ? err.message : '本机离线存储（IndexedDB）初始化失败';
        useSyncStore.getState().setInitError(msg);
        useSyncStore.getState().setReady(true);
      }
    }
  })();

  return () => {
    active = false;
    unsubTheme();
    mediaQuery?.removeEventListener('change', onMediaChange);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
    }
    syncCoordinator.stopBroadcastListener();
  };
}
