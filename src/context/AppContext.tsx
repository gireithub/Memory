import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { formatLocalDate } from '../core/curriculum';
import {
  computeQuestStars,
  generateDailyQuests,
  makeDailyQuestKey,
  type DailyQuestStage,
} from '../core/dailyQuests';
import { applyReviewToCard, makeCardKey, replayLogsToCardStates } from '../core/fsrsEngine';
import {
  mergePegsWithOverrides,
  parsePegsMarkdown,
  serializePegsMarkdown,
} from '../core/pegParser';
import {
  clearAllProgress,
  createDefaultSettings,
  deleteOverride,
  getLocalSnapshot,
  loadAllLocalData,
  loadLocalSnapshots,
  replaceAllAfterMerge,
  saveCardAndLog,
  saveDailyNote,
  saveDailyQuest,
  saveLastSyncedAt,
  saveLocalSnapshot,
  saveOverride,
  savePegsMarkdown,
  saveSettings,
  saveStudySession,
} from '../core/storage';
import {
  buildSyncBundle,
  checkLocalBridgeStatus,
  exportFileForDevice,
  fetchMacBackups,
  fetchPegsMdFromProject,
  isValidSyncBundle,
  mergeSyncBundles,
  pullFromMacICloud,
  pushToMacICloud,
  restoreMacBackupFile,
  snapshotRecordToMeta,
  writePegsMdToProject,
  type LocalBridgeStatus,
} from '../core/syncEngine';
import type {
  BackupSnapshotMeta,
  CardKey,
  DailyQuestCompletion,
  DailyStudyNote,
  Direction,
  DrillMode,
  MergedPeg,
  MergeSummary,
  PegItem,
  PegOverride,
  RatingLevel,
  ReviewLogEvent,
  StoredCardState,
  StudySessionEvent,
  SyncBundleV1,
  Track,
  UserSettings,
} from '../types/peg';

export type AppTab = 'dashboard' | 'train' | 'heatmap' | 'history' | 'library' | 'settings';
export type TrainSubTab = 'warmup' | 'flashcard' | 'speed' | 'practice';

export interface TrainLaunchIntent {
  subTab: TrainSubTab;
  track?: Track;
  direction?: Direction;
  groupId?: string;
  specificNums?: string[];
  questStage?: DailyQuestStage;
  nonce: number;
}

export interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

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

interface SyncStateSnapshot {
  deviceId: string;
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, PegOverride>;
  settings: UserSettings;
  localBridge: LocalBridgeStatus;
  rawMarkdown: string;
  pegsMarkdownUpdatedAt: number;
  studySessions: StudySessionEvent[];
  dailyNotes: Record<string, DailyStudyNote>;
  dailyQuests: Record<string, DailyQuestCompletion>;
}

function cleanOverride(ov: PegOverride): PegOverride {
  const cleaned: PegOverride = { num: ov.num, updatedAt: ov.updatedAt };
  if (ov.zhWord !== undefined) cleaned.zhWord = ov.zhWord;
  if (ov.zhHint !== undefined) cleaned.zhHint = ov.zhHint;
  if (ov.enWord !== undefined) cleaned.enWord = ov.enWord;
  if (ov.enMeaning !== undefined) cleaned.enMeaning = ov.enMeaning;
  if (ov.enKK !== undefined) cleaned.enKK = ov.enKK;
  if (ov.enCode !== undefined) cleaned.enCode = ov.enCode;
  if (ov.personalNote !== undefined && ov.personalNote !== '') cleaned.personalNote = ov.personalNote;
  if (ov.imageDataUrl !== undefined) cleaned.imageDataUrl = ov.imageDataUrl;
  if (ov.flaggedWeak !== undefined) cleaned.flaggedWeak = ov.flaggedWeak;
  return cleaned;
}

function didMarkdownFieldsChange(prev: PegItem | undefined, next: PegItem | undefined): boolean {
  if (!prev || !next) return false;
  return (
    prev.zhWord !== next.zhWord ||
    prev.zhHint !== next.zhHint ||
    prev.enWord !== next.enWord ||
    prev.enMeaning !== next.enMeaning ||
    prev.enKK !== next.enKK ||
    prev.enCode !== next.enCode
  );
}

function bundlesEqualContent(a: SyncBundleV1, b: SyncBundleV1): boolean {
  if ((a.pegsMarkdown ?? '') !== (b.pegsMarkdown ?? '')) return false;
  if (a.reviewLogs.length !== b.reviewLogs.length) return false;
  for (let i = 0; i < a.reviewLogs.length; i += 1) {
    if (a.reviewLogs[i].id !== b.reviewLogs[i].id) return false;
  }
  const aSessions = a.studySessions ?? [];
  const bSessions = b.studySessions ?? [];
  if (aSessions.length !== bSessions.length) return false;
  for (let i = 0; i < aSessions.length; i += 1) {
    if (aSessions[i].id !== bSessions[i].id) return false;
  }
  return (
    JSON.stringify(a.overrides) === JSON.stringify(b.overrides) &&
    JSON.stringify(a.dailyNotes ?? {}) === JSON.stringify(b.dailyNotes ?? {}) &&
    JSON.stringify(a.dailyQuests ?? {}) === JSON.stringify(b.dailyQuests ?? {}) &&
    JSON.stringify(a.settings) === JSON.stringify(b.settings)
  );
}

const AUTO_SAVE_DEBOUNCE_MS = 1500;
const FOCUS_PULL_COOLDOWN_MS = 5000;
const LOCAL_SNAPSHOT_DEBOUNCE_MS = 2500;

interface AppContextValue {
  ready: boolean;
  hasPegLibrary: boolean;
  rawMarkdown: string;
  basePegs: PegItem[];
  pegs: MergedPeg[];
  pegMap: Map<string, MergedPeg>;
  deviceId: string;
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  studySessions: StudySessionEvent[];
  dailyNotes: Record<string, DailyStudyNote>;
  dailyQuests: Record<string, DailyQuestCompletion>;
  overrides: Record<string, PegOverride>;
  settings: UserSettings;
  lastSyncedAt: number | null;
  localBridge: LocalBridgeStatus;
  autoSaveState: AutoSaveState;
  corruptedSyncInfo: CorruptedSyncInfo | null;
  macBackups: BackupSnapshotMeta[];
  localSnapshots: BackupSnapshotMeta[];
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  trainIntent: TrainLaunchIntent;
  launchTrain: (intent: Omit<TrainLaunchIntent, 'nonce'>) => void;
  launchQuestStage: (stage: DailyQuestStage) => void;
  launchNextDailyQuest: (track: Track, afterQuestId?: string) => boolean;
  completeDailyQuest: (
    stage: DailyQuestStage,
    stats: {
      totalItems: number;
      correctItems: number;
      medianMs?: number | null;
      isMistakeRetry?: boolean;
    }
  ) => Promise<DailyQuestCompletion>;
  editingPegNum: string | null;
  setEditingPegNum: (num: string | null) => void;
  recordReview: (params: {
    num: string;
    track: Track;
    direction: Direction;
    rating: RatingLevel;
    responseMs: number;
    mode: DrillMode;
  }) => Promise<void>;
  recordStudySession: (params: {
    mode: 'warmup' | 'practice';
    track?: Track;
    durationMs: number;
    totalItems: number;
    correctItems: number;
    detail: string;
  }) => Promise<void>;
  saveDailyStudyNote: (date: string, content: string) => Promise<void>;
  savePegOverride: (num: string, patch: Partial<Omit<PegOverride, 'num' | 'updatedAt'>>) => Promise<void>;
  resetPegOverride: (num: string) => Promise<void>;
  flagPegsWeak: (nums: string[]) => Promise<void>;
  updateSettings: (patch: Partial<Omit<UserSettings, 'updatedAt'>>) => Promise<void>;
  syncWithMacICloud: () => Promise<MergeSummary>;
  retryAutoSave: () => Promise<void>;
  refreshBackups: () => Promise<void>;
  restoreFromBackup: (source: 'mac-file' | 'browser-local', id: string) => Promise<void>;
  importSyncFile: (file: File) => Promise<MergeSummary>;
  importPegsMarkdownFile: (file: File) => Promise<number>;
  exportSyncFile: () => Promise<void>;
  exportUpdatedMarkdown: () => Promise<void>;
  writeUpdatedMarkdownToDisk: () => Promise<void>;
  resetAllProgress: () => Promise<void>;
  refreshLocalBridge: (syncPath?: string) => Promise<void>;
  toast: (message: string, tone?: ToastItem['tone']) => void;
  toasts: ToastItem[];
}

const AppContext = createContext<AppContextValue | null>(null);

function buildBundleFromSnapshot(snap: SyncStateSnapshot): SyncBundleV1 {
  return buildSyncBundle({
    deviceId: snap.deviceId,
    reviewLogs: snap.reviewLogs,
    overrides: snap.overrides,
    settings: snap.settings,
    pegsMarkdown: snap.rawMarkdown || undefined,
    pegsMarkdownUpdatedAt: snap.pegsMarkdownUpdatedAt || undefined,
    studySessions: snap.studySessions,
    dailyNotes: snap.dailyNotes,
    dailyQuests: snap.dailyQuests,
  });
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [rawMarkdown, setRawMarkdown] = useState('');
  const [deviceId, setDeviceId] = useState('dev-init');
  const [cards, setCards] = useState<Record<CardKey, StoredCardState>>({});
  const [reviewLogs, setReviewLogs] = useState<ReviewLogEvent[]>([]);
  const [studySessions, setStudySessions] = useState<StudySessionEvent[]>([]);
  const [dailyNotes, setDailyNotes] = useState<Record<string, DailyStudyNote>>({});
  const [dailyQuests, setDailyQuests] = useState<Record<string, DailyQuestCompletion>>({});
  const [overrides, setOverrides] = useState<Record<string, PegOverride>>({});
  const [settings, setSettings] = useState<UserSettings>(() => createDefaultSettings());
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [localBridge, setLocalBridge] = useState<LocalBridgeStatus>({ available: false });
  const [autoSaveState, setAutoSaveState] = useState<AutoSaveState>({
    status: 'idle',
    lastSavedAt: null,
    mdSavedAt: null,
    errorMessage: null,
  });
  const [corruptedSyncInfo, setCorruptedSyncInfo] = useState<CorruptedSyncInfo | null>(null);
  const [macBackups, setMacBackups] = useState<BackupSnapshotMeta[]>([]);
  const [localSnapshots, setLocalSnapshots] = useState<BackupSnapshotMeta[]>([]);

  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [trainIntent, setTrainIntent] = useState<TrainLaunchIntent>({
    subTab: 'flashcard',
    nonce: 0,
  });
  const [editingPegNum, setEditingPegNum] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const stateRef = useRef<SyncStateSnapshot>({
    deviceId: 'dev-init',
    cards: {},
    reviewLogs: [],
    overrides: {},
    settings: createDefaultSettings(),
    localBridge: { available: false },
    rawMarkdown: '',
    pegsMarkdownUpdatedAt: 0,
    studySessions: [],
    dailyNotes: {},
    dailyQuests: {},
  });

  const syncInFlightRef = useRef<Promise<MergeSummary | null> | null>(null);
  const pendingAutoSaveRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const localSnapshotTimerRef = useRef<number | null>(null);
  const lastKnownSyncMtimeRef = useRef<number | null>(null);
  const lastKnownPegsMdMtimeRef = useRef<number | null>(null);
  const lastFocusCheckRef = useRef(0);

  const basePegs = useMemo(
    () => (rawMarkdown.trim() ? parsePegsMarkdown(rawMarkdown) : []),
    [rawMarkdown]
  );
  const hasPegLibrary = basePegs.length > 0;

  const toast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const refreshBackups = useCallback(async () => {
    try {
      const [localRecs, macList] = await Promise.all([
        loadLocalSnapshots(),
        stateRef.current.localBridge.available ? fetchMacBackups() : Promise.resolve([]),
      ]);
      setLocalSnapshots(localRecs.map(snapshotRecordToMeta));
      setMacBackups(macList);
    } catch {
      // Ignore transient backup list errors
    }
  }, []);

  const saveTodayLocalSnapshot = useCallback(async () => {
    const snap = stateRef.current;
    const hasAnyData =
      snap.reviewLogs.length > 0 ||
      snap.studySessions.length > 0 ||
      Object.keys(snap.overrides).length > 0 ||
      Object.keys(snap.dailyNotes).length > 0 ||
      Boolean(snap.rawMarkdown);
    if (!hasAnyData) return;

    const now = Date.now();
    const todayKey = `daily-${formatLocalDate(new Date(now))}`;
    await saveLocalSnapshot({
      id: todayKey,
      kind: 'daily',
      savedAt: now,
      bundle: buildBundleFromSnapshot(snap),
    });
    const recs = await loadLocalSnapshots();
    setLocalSnapshots(recs.map(snapshotRecordToMeta));
  }, []);

  const scheduleLocalDailySnapshot = useCallback(() => {
    if (localSnapshotTimerRef.current !== null) {
      window.clearTimeout(localSnapshotTimerRef.current);
    }
    localSnapshotTimerRef.current = window.setTimeout(() => {
      localSnapshotTimerRef.current = null;
      void saveTodayLocalSnapshot().catch(() => {});
    }, LOCAL_SNAPSHOT_DEBOUNCE_MS);
  }, [saveTodayLocalSnapshot]);

  const savePreRestoreLocalSnapshot = useCallback(async () => {
    const snap = stateRef.current;
    const hasAnyData =
      snap.reviewLogs.length > 0 ||
      snap.studySessions.length > 0 ||
      Object.keys(snap.overrides).length > 0 ||
      Object.keys(snap.dailyNotes).length > 0 ||
      Boolean(snap.rawMarkdown);
    if (!hasAnyData) return;

    const now = Date.now();
    await saveLocalSnapshot({
      id: `pre-restore-${now}`,
      kind: 'pre-restore',
      savedAt: now,
      bundle: buildBundleFromSnapshot(snap),
    });
  }, []);

  const refreshLocalBridge = useCallback(async (syncPath?: string) => {
    const status = await checkLocalBridgeStatus(syncPath);
    stateRef.current = { ...stateRef.current, localBridge: status };
    setLocalBridge(status);
    if (status.syncFileMtimeMs) {
      lastKnownSyncMtimeRef.current = status.syncFileMtimeMs;
    }
    if (status.pegsMdMtimeMs) {
      lastKnownPegsMdMtimeRef.current = status.pegsMdMtimeMs;
    }
  }, []);

  const runMacSyncCycle = useCallback(
    async (options: {
      reason: 'manual' | 'startup' | 'focus' | 'mutation';
      keepalive?: boolean;
    }): Promise<MergeSummary> => {
      const execute = async (): Promise<MergeSummary> => {
        const snapStart = stateRef.current;
        const syncPath = snapStart.settings.icloudSyncPath;

        if (options.reason !== 'manual') {
          setAutoSaveState((prev) => ({ ...prev, status: 'saving', errorMessage: null }));
        }

        const remote = await pullFromMacICloud(syncPath);

        if (remote.corrupted) {
          const latestMeta: BackupSnapshotMeta | null = remote.latestBackup
            ? { ...remote.latestBackup, source: 'mac-file' }
            : null;
          setCorruptedSyncInfo({
            error: remote.error || 'sync.json 已损坏',
            latestBackup: latestMeta,
          });
          await refreshBackups();
          throw new Error(remote.error || 'sync.json 文件损坏，请从备份恢复');
        }

        setCorruptedSyncInfo(null);

        const snapAfterPull = stateRef.current;
        const localBundle = buildBundleFromSnapshot(snapAfterPull);

        let finalBundle = localBundle;
        let summary: MergeSummary = {
          addedLogs: 0,
          totalLogs: snapAfterPull.reviewLogs.length,
          updatedOverrides: 0,
          settingsUpdated: false,
          pegsMarkdownUpdated: false,
          addedSessions: 0,
          updatedDailyNotes: 0,
          rebuiltCards: Object.keys(snapAfterPull.cards).length,
        };

        let remoteBundleValid: SyncBundleV1 | null = null;
        if (remote.exists && remote.bundle) {
          if (!isValidSyncBundle(remote.bundle)) {
            throw new Error('iCloud 同步文件格式无效');
          }
          remoteBundleValid = remote.bundle;
          const merged = mergeSyncBundles(localBundle, remote.bundle);
          finalBundle = merged.mergedBundle;
          summary = merged.summary;
        }

        const remoteAlreadyMatches = Boolean(
          remoteBundleValid && bundlesEqualContent(remoteBundleValid, finalBundle)
        );
        const shouldPush =
          options.reason === 'manual' ||
          !remote.exists ||
          options.reason === 'mutation' ||
          !remoteAlreadyMatches;

        if (shouldPush) {
          const pushed = await pushToMacICloud(finalBundle, syncPath, {
            keepalive: options.keepalive,
          });
          lastKnownSyncMtimeRef.current = pushed.mtimeMs;
        } else if (remote.mtimeMs) {
          lastKnownSyncMtimeRef.current = remote.mtimeMs;
        }

        const now = Date.now();
        const remoteBroughtChanges =
          summary.addedLogs > 0 ||
          summary.updatedOverrides > 0 ||
          summary.settingsUpdated ||
          Boolean(summary.pegsMarkdownUpdated) ||
          (summary.addedSessions ?? 0) > 0 ||
          (summary.updatedDailyNotes ?? 0) > 0 ||
          (summary.updatedDailyQuests ?? 0) > 0;

        if (remoteBroughtChanges) {
          const snapLatest = stateRef.current;
          const latestLocal = buildBundleFromSnapshot(snapLatest);
          const safeMerged = mergeSyncBundles(latestLocal, finalBundle);
          const mergedMd = safeMerged.mergedBundle.pegsMarkdown ?? snapLatest.rawMarkdown;
          const mergedMdTs =
            safeMerged.mergedBundle.pegsMarkdownUpdatedAt ?? snapLatest.pegsMarkdownUpdatedAt;
          const mergedSessions = safeMerged.mergedBundle.studySessions ?? [];
          const mergedNotes = safeMerged.mergedBundle.dailyNotes ?? {};
          const mergedQuests = safeMerged.mergedBundle.dailyQuests ?? {};

          await replaceAllAfterMerge({
            cards: safeMerged.rebuiltCards,
            reviewLogs: safeMerged.mergedBundle.reviewLogs,
            overrides: safeMerged.mergedBundle.overrides,
            settings: safeMerged.mergedBundle.settings,
            syncedAt: now,
            pegsMarkdown: mergedMd || undefined,
            pegsMarkdownUpdatedAt: mergedMdTs || undefined,
            studySessions: mergedSessions,
            dailyNotes: mergedNotes,
            dailyQuests: mergedQuests,
          });

          stateRef.current = {
            ...stateRef.current,
            cards: safeMerged.rebuiltCards,
            reviewLogs: safeMerged.mergedBundle.reviewLogs,
            overrides: safeMerged.mergedBundle.overrides,
            settings: safeMerged.mergedBundle.settings,
            rawMarkdown: mergedMd,
            pegsMarkdownUpdatedAt: mergedMdTs,
            studySessions: mergedSessions,
            dailyNotes: mergedNotes,
            dailyQuests: mergedQuests,
          };

          setCards(safeMerged.rebuiltCards);
          setReviewLogs(safeMerged.mergedBundle.reviewLogs);
          setOverrides(safeMerged.mergedBundle.overrides);
          setSettings(safeMerged.mergedBundle.settings);
          setStudySessions(mergedSessions);
          setDailyNotes(mergedNotes);
          setDailyQuests(mergedQuests);
          if (mergedMd !== snapLatest.rawMarkdown) {
            setRawMarkdown(mergedMd);
          }
        } else {
          await saveLastSyncedAt(now);
        }

        setLastSyncedAt(now);
        setAutoSaveState((prev) => ({
          ...prev,
          status: 'saved',
          lastSavedAt: now,
          errorMessage: null,
        }));

        if (shouldPush || options.reason === 'manual') {
          void refreshBackups();
        }
        if (options.reason === 'manual') {
          await refreshLocalBridge(finalBundle.settings.icloudSyncPath);
        }

        return summary;
      };

      const task = (async () => {
        try {
          if (options.reason === 'mutation') {
            pendingAutoSaveRef.current = false;
          }
          return await execute();
        } catch (err) {
          const msg = err instanceof Error ? err.message : '同步失败';
          setAutoSaveState((prev) => ({
            ...prev,
            status: 'error',
            errorMessage: msg,
          }));
          if (options.reason !== 'manual') {
            toast(`自动保存到 sync.json 失败：${msg}`, 'error');
          }
          throw err;
        } finally {
          syncInFlightRef.current = null;
          if (
            pendingAutoSaveRef.current &&
            stateRef.current.localBridge.available &&
            stateRef.current.settings.autoSaveEnabled &&
            !stateRef.current.localBridge.pathError
          ) {
            if (debounceTimerRef.current !== null) {
              window.clearTimeout(debounceTimerRef.current);
            }
            debounceTimerRef.current = window.setTimeout(() => {
              debounceTimerRef.current = null;
              if (!syncInFlightRef.current) {
                void runMacSyncCycle({ reason: 'mutation' }).catch(() => {});
              }
            }, 600);
          }
        }
      })();

      syncInFlightRef.current = task.catch(() => null);
      return task;
    },
    [refreshBackups, refreshLocalBridge, toast]
  );

  const scheduleAutoSave = useCallback(() => {
    scheduleLocalDailySnapshot();

    const snap = stateRef.current;
    if (!snap.localBridge.available || snap.localBridge.pathError || !snap.settings.autoSaveEnabled) {
      return;
    }

    pendingAutoSaveRef.current = true;
    setAutoSaveState((prev) =>
      prev.status === 'saving' ? prev : { ...prev, status: 'pending', errorMessage: null }
    );

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      if (!syncInFlightRef.current) {
        void runMacSyncCycle({ reason: 'mutation' }).catch(() => {});
      }
    }, AUTO_SAVE_DEBOUNCE_MS);
  }, [runMacSyncCycle, scheduleLocalDailySnapshot]);

  const flushPendingAutoSave = useCallback(
    (keepalive = false) => {
      const snap = stateRef.current;
      if (!snap.localBridge.available || snap.localBridge.pathError || !snap.settings.autoSaveEnabled) {
        return;
      }
      if (!pendingAutoSaveRef.current && debounceTimerRef.current === null) {
        return;
      }
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (!syncInFlightRef.current) {
        void runMacSyncCycle({ reason: 'mutation', keepalive }).catch(() => {});
      }
    },
    [runMacSyncCycle]
  );

  // Initial load from IndexedDB + Mac local bridge probe + startup auto-pull + backup listing
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await loadAllLocalData();
        if (!active) return;

        let initialMd = data.pegsMarkdown ?? '';
        let initialMdTs = data.pegsMarkdownUpdatedAt;

        const status = await checkLocalBridgeStatus(data.settings.icloudSyncPath);
        if (!active) return;

        if (status.syncFileMtimeMs) {
          lastKnownSyncMtimeRef.current = status.syncFileMtimeMs;
        }
        if (status.pegsMdMtimeMs) {
          lastKnownPegsMdMtimeRef.current = status.pegsMdMtimeMs;
        }

        if (status.available && status.pegsMdExists) {
          try {
            const diskMd = await fetchPegsMdFromProject();
            if (active && diskMd.exists && diskMd.content) {
              const parsed = parsePegsMarkdown(diskMd.content);
              if (parsed.length === 110) {
                lastKnownPegsMdMtimeRef.current = diskMd.mtimeMs ?? lastKnownPegsMdMtimeRef.current;
                if (!initialMd || diskMd.content !== initialMd) {
                  initialMd = diskMd.content;
                  const diskTs = Math.round(diskMd.mtimeMs ?? Date.now());
                  initialMdTs = Math.max(diskTs, initialMdTs + 1);
                  await savePegsMarkdown(initialMd, initialMdTs);
                }
              }
            }
          } catch (err) {
            console.warn('Failed to load local 数字桩.md:', err);
          }
        }

        if (!active) return;

        stateRef.current = {
          deviceId: data.deviceId,
          cards: data.cards,
          reviewLogs: data.reviewLogs,
          overrides: data.overrides,
          settings: data.settings,
          localBridge: status,
          rawMarkdown: initialMd,
          pegsMarkdownUpdatedAt: initialMdTs,
          studySessions: data.studySessions,
          dailyNotes: data.dailyNotes,
          dailyQuests: data.dailyQuests,
        };

        setDeviceId(data.deviceId);
        setCards(data.cards);
        setReviewLogs(data.reviewLogs);
        setStudySessions(data.studySessions);
        setDailyNotes(data.dailyNotes);
        setDailyQuests(data.dailyQuests);
        setOverrides(data.overrides);
        setSettings(data.settings);
        setLastSyncedAt(data.lastSyncedAt);
        setLocalBridge(status);
        setRawMarkdown(initialMd);
        setReady(true);

        void saveTodayLocalSnapshot().catch(() => {});
        void refreshBackups();

        if (status.available && !status.pathError && data.settings.autoSaveEnabled) {
          const hasLocalData =
            Boolean(initialMd) ||
            data.reviewLogs.length > 0 ||
            data.studySessions.length > 0 ||
            Object.keys(data.overrides).length > 0;
          if (status.syncFileExists || hasLocalData) {
            void runMacSyncCycle({ reason: 'startup' }).catch(() => {});
          } else {
            setAutoSaveState((prev) => ({
              ...prev,
              status: 'saved',
              lastSavedAt: data.lastSyncedAt,
            }));
          }
        }
      } catch (err) {
        console.error('Failed to load IndexedDB:', err);
        if (active) setReady(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [refreshBackups, runMacSyncCycle, saveTodayLocalSnapshot]);

  // Refocus auto-pull + hide/unload flush
  useEffect(() => {
    const checkExternalFilesOnReturn = async () => {
      const snap = stateRef.current;
      if (!snap.localBridge.available || snap.localBridge.pathError || !snap.settings.autoSaveEnabled) {
        return;
      }
      const now = Date.now();
      if (now - lastFocusCheckRef.current < FOCUS_PULL_COOLDOWN_MS) return;
      lastFocusCheckRef.current = now;

      try {
        const status = await checkLocalBridgeStatus(snap.settings.icloudSyncPath);
        stateRef.current = { ...stateRef.current, localBridge: status };
        setLocalBridge(status);

        if (
          status.available &&
          status.pegsMdExists &&
          status.pegsMdMtimeMs &&
          status.pegsMdMtimeMs !== lastKnownPegsMdMtimeRef.current
        ) {
          const diskMd = await fetchPegsMdFromProject();
          lastKnownPegsMdMtimeRef.current = diskMd.mtimeMs ?? status.pegsMdMtimeMs;
          if (diskMd.exists && diskMd.content && diskMd.content !== stateRef.current.rawMarkdown) {
            const parsed = parsePegsMarkdown(diskMd.content);
            if (parsed.length === 110) {
              const updatedAt = Date.now();
              await savePegsMarkdown(diskMd.content, updatedAt);
              stateRef.current = {
                ...stateRef.current,
                rawMarkdown: diskMd.content,
                pegsMarkdownUpdatedAt: updatedAt,
              };
              setRawMarkdown(diskMd.content);
              scheduleAutoSave();
            }
          }
        }

        if (
          status.available &&
          !status.pathError &&
          status.syncFileExists &&
          status.syncFileMtimeMs &&
          status.syncFileMtimeMs !== lastKnownSyncMtimeRef.current &&
          !syncInFlightRef.current
        ) {
          await runMacSyncCycle({ reason: 'focus' });
        }
      } catch {
        // Ignore transient focus probe errors
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingAutoSave(true);
      } else if (document.visibilityState === 'visible') {
        void checkExternalFilesOnReturn();
      }
    };

    const handleWindowFocus = () => {
      void checkExternalFilesOnReturn();
    };

    const handlePageHide = () => {
      flushPendingAutoSave(true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pagehide', handlePageHide);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (localSnapshotTimerRef.current !== null) {
        window.clearTimeout(localSnapshotTimerRef.current);
      }
    };
  }, [flushPendingAutoSave, runMacSyncCycle, scheduleAutoSave]);

  // Apply theme
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldDark = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
      root.classList.toggle('dark', shouldDark);
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings.theme]);

  const pegs = useMemo(() => mergePegsWithOverrides(basePegs, overrides), [basePegs, overrides]);
  const pegMap = useMemo(() => new Map(pegs.map((p) => [p.num, p])), [pegs]);

  const launchTrain = useCallback((intent: Omit<TrainLaunchIntent, 'nonce'>) => {
    setTrainIntent({ ...intent, nonce: Date.now() });
    setActiveTab('train');
  }, []);

  const launchQuestStage = useCallback((stage: DailyQuestStage) => {
    setTrainIntent({
      subTab: stage.category,
      track: stage.track,
      direction: stage.direction,
      groupId: stage.groupId,
      specificNums: stage.targetNums,
      questStage: stage,
      nonce: Date.now(),
    });
    setActiveTab('train');
  }, []);

  const launchNextDailyQuest = useCallback(
    (track: Track, afterQuestId?: string): boolean => {
      const snap = stateRef.current;
      const currentBase = snap.rawMarkdown.trim() ? parsePegsMarkdown(snap.rawMarkdown) : [];
      const currentPegs = mergePegsWithOverrides(currentBase, snap.overrides);
      const todayStr = formatLocalDate(new Date());
      const stages = generateDailyQuests({
        date: todayStr,
        track,
        pegs: currentPegs,
        cards: snap.cards,
        reviewLogs: snap.reviewLogs,
        settings: snap.settings,
        dailyQuests: snap.dailyQuests,
      });

      const isDone = (s: DailyQuestStage) =>
        Boolean(snap.dailyQuests[makeDailyQuestKey(todayStr, track, s.id)]);

      let candidate: DailyQuestStage | undefined;
      if (afterQuestId) {
        const curIdx = stages.findIndex((s) => s.id === afterQuestId);
        if (curIdx >= 0) {
          candidate = stages.slice(curIdx + 1).find((s) => !isDone(s));
        }
      }
      if (!candidate) {
        candidate = stages.find((s) => !isDone(s));
      }

      if (candidate) {
        launchQuestStage(candidate);
        return true;
      }

      setActiveTab('dashboard');
      toast('🎉 今日全部闯关小关已完美通关！', 'success');
      return false;
    },
    [launchQuestStage, toast]
  );

  const completeDailyQuest = useCallback(
    async (
      stage: DailyQuestStage,
      stats: {
        totalItems: number;
        correctItems: number;
        medianMs?: number | null;
        isMistakeRetry?: boolean;
      }
    ): Promise<DailyQuestCompletion> => {
      const snap = stateRef.current;
      const now = Date.now();
      const date = formatLocalDate(new Date(now));
      const key = makeDailyQuestKey(date, stage.track, stage.id);
      const existing = snap.dailyQuests[key];

      let totalItems = stats.totalItems;
      let correctItems = stats.correctItems;
      let medianMs = stats.medianMs ?? null;

      if (stats.isMistakeRetry && existing) {
        // Keep full stage question count and credit newly corrected mistakes
        totalItems = Math.max(existing.totalItems, stage.questionCount);
        correctItems = Math.min(totalItems, existing.correctItems + stats.correctItems);
        medianMs = existing.medianMs ?? medianMs;
      }

      const accuracy = totalItems > 0 ? Math.round((correctItems / totalItems) * 100) : 100;
      const stars = computeQuestStars(accuracy, medianMs, snap.settings.targetResponseMs);

      const record: DailyQuestCompletion = {
        key,
        date,
        track: stage.track,
        questId: stage.id,
        mode: stage.category,
        title: stage.title,
        completedAt: now,
        totalItems,
        correctItems,
        accuracy,
        medianMs,
        stars,
      };

      const nextQuests = { ...snap.dailyQuests, [key]: record };
      stateRef.current = { ...snap, dailyQuests: nextQuests };
      setDailyQuests(nextQuests);

      await saveDailyQuest(record);
      scheduleAutoSave();
      return record;
    },
    [scheduleAutoSave]
  );

  const autoWriteMarkdownIfNeeded = useCallback(
    async (
      nextOverrides: Record<string, PegOverride>,
      prevOverrides: Record<string, PegOverride>,
      num: string
    ) => {
      const snap = stateRef.current;
      if (!snap.localBridge.available || !snap.settings.autoSaveEnabled || !snap.rawMarkdown) return;

      const currentBase = parsePegsMarkdown(snap.rawMarkdown);
      const prevPegs = mergePegsWithOverrides(currentBase, prevOverrides);
      const nextPegs = mergePegsWithOverrides(currentBase, nextOverrides);
      const prevPeg = prevPegs.find((p) => p.num === num);
      const nextPeg = nextPegs.find((p) => p.num === num);

      if (!didMarkdownFieldsChange(prevPeg, nextPeg)) return;

      try {
        const md = serializePegsMarkdown(snap.rawMarkdown, nextPegs);
        const res = await writePegsMdToProject(md);
        const now = Date.now();
        lastKnownPegsMdMtimeRef.current = res.mtimeMs;
        await savePegsMarkdown(md, now);
        stateRef.current = {
          ...stateRef.current,
          rawMarkdown: md,
          pegsMarkdownUpdatedAt: now,
        };
        setRawMarkdown(md);
        setAutoSaveState((prev) => ({ ...prev, mdSavedAt: now }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : '自动回写失败';
        toast(`自动回写 数字桩.md 失败：${msg}`, 'error');
      }
    },
    [toast]
  );

  const recordReview = useCallback(
    async (params: {
      num: string;
      track: Track;
      direction: Direction;
      rating: RatingLevel;
      responseMs: number;
      mode: DrillMode;
    }) => {
      const snap = stateRef.current;
      const ts = Date.now();
      const cardKey = makeCardKey(params.num, params.track, params.direction);
      const log: ReviewLogEvent = {
        id: `${snap.deviceId}-${ts}-${Math.random().toString(36).slice(2, 7)}`,
        cardKey,
        num: params.num,
        track: params.track,
        direction: params.direction,
        rating: params.rating,
        responseMs: Math.max(50, Math.round(params.responseMs)),
        mode: params.mode,
        ts,
      };

      const updatedCard = applyReviewToCard(snap.cards[cardKey], log);
      const nextCards = { ...snap.cards, [cardKey]: updatedCard };
      const nextLogs = [...snap.reviewLogs, log];

      stateRef.current = {
        ...snap,
        cards: nextCards,
        reviewLogs: nextLogs,
      };

      setCards(nextCards);
      setReviewLogs(nextLogs);

      await saveCardAndLog(updatedCard, log);
      scheduleAutoSave();
    },
    [scheduleAutoSave]
  );

  const recordStudySession = useCallback(
    async (params: {
      mode: 'warmup' | 'practice';
      track?: Track;
      durationMs: number;
      totalItems: number;
      correctItems: number;
      detail: string;
    }) => {
      const snap = stateRef.current;
      const ts = Date.now();
      const session: StudySessionEvent = {
        id: `${snap.deviceId}-sess-${ts}-${Math.random().toString(36).slice(2, 6)}`,
        mode: params.mode,
        track: params.track,
        ts,
        durationMs: Math.max(1000, Math.round(params.durationMs)),
        totalItems: params.totalItems,
        correctItems: params.correctItems,
        detail: params.detail,
      };

      const nextSessions = [...snap.studySessions, session];
      stateRef.current = { ...snap, studySessions: nextSessions };
      setStudySessions(nextSessions);

      await saveStudySession(session);
      scheduleAutoSave();
    },
    [scheduleAutoSave]
  );

  const saveDailyStudyNote = useCallback(
    async (date: string, content: string) => {
      const snap = stateRef.current;
      const note: DailyStudyNote = {
        date,
        content: content.trim(),
        updatedAt: Date.now(),
      };
      const nextNotes = { ...snap.dailyNotes, [date]: note };
      stateRef.current = { ...snap, dailyNotes: nextNotes };
      setDailyNotes(nextNotes);

      await saveDailyNote(note);
      scheduleAutoSave();
    },
    [scheduleAutoSave]
  );

  const savePegOverride = useCallback(
    async (num: string, patch: Partial<Omit<PegOverride, 'num' | 'updatedAt'>>) => {
      const snap = stateRef.current;
      const prevOverrides = snap.overrides;
      const updated = cleanOverride({
        ...(prevOverrides[num] ?? { num, updatedAt: 0 }),
        ...patch,
        num,
        updatedAt: Date.now(),
      });
      const nextOverrides = { ...prevOverrides, [num]: updated };

      stateRef.current = { ...snap, overrides: nextOverrides };
      setOverrides(nextOverrides);

      await saveOverride(updated);
      await autoWriteMarkdownIfNeeded(nextOverrides, prevOverrides, num);
      scheduleAutoSave();
    },
    [autoWriteMarkdownIfNeeded, scheduleAutoSave]
  );

  const resetPegOverride = useCallback(
    async (num: string) => {
      const snap = stateRef.current;
      const prevOverrides = snap.overrides;
      const nextOverrides = { ...prevOverrides };
      delete nextOverrides[num];

      stateRef.current = { ...snap, overrides: nextOverrides };
      setOverrides(nextOverrides);

      await deleteOverride(num);
      await autoWriteMarkdownIfNeeded(nextOverrides, prevOverrides, num);
      scheduleAutoSave();
    },
    [autoWriteMarkdownIfNeeded, scheduleAutoSave]
  );

  const flagPegsWeak = useCallback(
    async (nums: string[]) => {
      const snap = stateRef.current;
      const unique = Array.from(new Set(nums));
      const now = Date.now();
      const nextOverrides = { ...snap.overrides };
      for (const num of unique) {
        const updated = cleanOverride({
          ...(nextOverrides[num] ?? { num, updatedAt: 0 }),
          flaggedWeak: true,
          updatedAt: now,
        });
        nextOverrides[num] = updated;
        await saveOverride(updated);
      }
      stateRef.current = { ...snap, overrides: nextOverrides };
      setOverrides(nextOverrides);
      toast(`已将 ${unique.length} 个数字标为弱桩，可在热力图或竞速中专项刷`, 'success');
      scheduleAutoSave();
    },
    [scheduleAutoSave, toast]
  );

  const updateSettings = useCallback(
    async (patch: Partial<Omit<UserSettings, 'updatedAt'>>) => {
      const snap = stateRef.current;
      const next: UserSettings = {
        ...snap.settings,
        ...patch,
        updatedAt: Date.now(),
      };
      stateRef.current = { ...snap, settings: next };
      setSettings(next);
      await saveSettings(next);

      if (patch.icloudSyncPath !== undefined) {
        await refreshLocalBridge(next.icloudSyncPath);
      }

      if (patch.autoSaveEnabled === false) {
        if (debounceTimerRef.current !== null) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        pendingAutoSaveRef.current = false;
        setAutoSaveState((prev) => ({ ...prev, status: 'idle', errorMessage: null }));
        return;
      }

      scheduleAutoSave();
    },
    [refreshLocalBridge, scheduleAutoSave]
  );

  const syncWithMacICloud = useCallback(async (): Promise<MergeSummary> => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    pendingAutoSaveRef.current = false;
    if (syncInFlightRef.current) {
      await syncInFlightRef.current;
    }

    const summary = await runMacSyncCycle({ reason: 'manual' });
    const parts: string[] = [`合入 ${summary.addedLogs} 条复习`];
    if ((summary.updatedDailyQuests ?? 0) > 0) parts.push(`${summary.updatedDailyQuests} 个闯关小关`);
    if ((summary.addedSessions ?? 0) > 0) parts.push(`${summary.addedSessions} 轮热身/实战`);
    if ((summary.updatedDailyNotes ?? 0) > 0) parts.push(`${summary.updatedDailyNotes} 篇笔记`);
    if (summary.updatedOverrides > 0) parts.push(`${summary.updatedOverrides} 条自定义桩`);
    toast(`iCloud 双向同步成功：${parts.join('、')}`, 'success');
    return summary;
  }, [runMacSyncCycle, toast]);

  const retryAutoSave = useCallback(async () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (syncInFlightRef.current) {
      await syncInFlightRef.current;
    }
    await runMacSyncCycle({ reason: 'mutation' });
  }, [runMacSyncCycle]);

  const applyRestoredBundle = useCallback(
    async (bundle: SyncBundleV1, label: string, mtimeMs?: number) => {
      const rebuiltCards = replayLogsToCardStates(bundle.reviewLogs);
      const now = Date.now();
      const restoredSettings: UserSettings = {
        ...createDefaultSettings(),
        ...bundle.settings,
        autoSaveEnabled: bundle.settings.autoSaveEnabled ?? stateRef.current.settings.autoSaveEnabled ?? true,
      };
      const restoredMd = bundle.pegsMarkdown ?? stateRef.current.rawMarkdown;
      const restoredMdTs = bundle.pegsMarkdownUpdatedAt ?? (restoredMd ? now : 0);
      const restoredSessions = bundle.studySessions ?? [];
      const restoredNotes = bundle.dailyNotes ?? {};
      const restoredQuests = bundle.dailyQuests ?? {};

      await replaceAllAfterMerge({
        cards: rebuiltCards,
        reviewLogs: bundle.reviewLogs,
        overrides: bundle.overrides,
        settings: restoredSettings,
        syncedAt: now,
        pegsMarkdown: restoredMd || undefined,
        pegsMarkdownUpdatedAt: restoredMdTs || undefined,
        studySessions: restoredSessions,
        dailyNotes: restoredNotes,
        dailyQuests: restoredQuests,
      });

      stateRef.current = {
        ...stateRef.current,
        cards: rebuiltCards,
        reviewLogs: bundle.reviewLogs,
        overrides: bundle.overrides,
        settings: restoredSettings,
        rawMarkdown: restoredMd,
        pegsMarkdownUpdatedAt: restoredMdTs,
        studySessions: restoredSessions,
        dailyNotes: restoredNotes,
        dailyQuests: restoredQuests,
      };

      if (mtimeMs) {
        lastKnownSyncMtimeRef.current = mtimeMs;
      }

      setCards(rebuiltCards);
      setReviewLogs(bundle.reviewLogs);
      setOverrides(bundle.overrides);
      setSettings(restoredSettings);
      setStudySessions(restoredSessions);
      setDailyNotes(restoredNotes);
      setDailyQuests(restoredQuests);
      setRawMarkdown(restoredMd);
      setLastSyncedAt(now);
      setCorruptedSyncInfo(null);
      setAutoSaveState((prev) => ({
        ...prev,
        status: 'saved',
        lastSavedAt: now,
        errorMessage: null,
      }));

      await refreshBackups();
      toast(`已成功恢复到备份版本（${label}），共恢复 ${bundle.reviewLogs.length} 条复习记录`, 'success');
    },
    [refreshBackups, toast]
  );

  const restoreFromBackup = useCallback(
    async (source: 'mac-file' | 'browser-local', id: string) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      pendingAutoSaveRef.current = false;
      if (syncInFlightRef.current) {
        await syncInFlightRef.current;
      }

      // Always save a safety snapshot of current browser state before rolling back
      await savePreRestoreLocalSnapshot();

      if (source === 'mac-file') {
        const res = await restoreMacBackupFile(id, stateRef.current.settings.icloudSyncPath);
        await applyRestoredBundle(res.bundle, id, res.mtimeMs);
      } else {
        const rec = await getLocalSnapshot(id);
        if (!rec || !isValidSyncBundle(rec.bundle)) {
          throw new Error('选中的本机快照不存在或已失效');
        }
        let mtimeMs: number | undefined;
        if (stateRef.current.localBridge.available && !stateRef.current.localBridge.pathError) {
          const pushed = await pushToMacICloud(rec.bundle, stateRef.current.settings.icloudSyncPath);
          mtimeMs = pushed.mtimeMs;
        }
        await applyRestoredBundle(rec.bundle, id, mtimeMs);
      }
    },
    [applyRestoredBundle, savePreRestoreLocalSnapshot]
  );

  const importSyncFile = useCallback(
    async (file: File): Promise<MergeSummary> => {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!isValidSyncBundle(parsed)) {
        throw new Error('文件不是有效的数字桩同步包（sync.json）');
      }

      await savePreRestoreLocalSnapshot();

      const snap = stateRef.current;
      const localBundle = buildBundleFromSnapshot(snap);
      const merged = mergeSyncBundles(localBundle, parsed);
      const now = Date.now();
      const mergedMd = merged.mergedBundle.pegsMarkdown ?? snap.rawMarkdown;
      const mergedMdTs = merged.mergedBundle.pegsMarkdownUpdatedAt ?? snap.pegsMarkdownUpdatedAt;
      const mergedSessions = merged.mergedBundle.studySessions ?? [];
      const mergedNotes = merged.mergedBundle.dailyNotes ?? {};
      const mergedQuests = merged.mergedBundle.dailyQuests ?? {};

      await replaceAllAfterMerge({
        cards: merged.rebuiltCards,
        reviewLogs: merged.mergedBundle.reviewLogs,
        overrides: merged.mergedBundle.overrides,
        settings: merged.mergedBundle.settings,
        syncedAt: now,
        pegsMarkdown: mergedMd || undefined,
        pegsMarkdownUpdatedAt: mergedMdTs || undefined,
        studySessions: mergedSessions,
        dailyNotes: mergedNotes,
        dailyQuests: mergedQuests,
      });

      stateRef.current = {
        ...snap,
        cards: merged.rebuiltCards,
        reviewLogs: merged.mergedBundle.reviewLogs,
        overrides: merged.mergedBundle.overrides,
        settings: merged.mergedBundle.settings,
        rawMarkdown: mergedMd,
        pegsMarkdownUpdatedAt: mergedMdTs,
        studySessions: mergedSessions,
        dailyNotes: mergedNotes,
        dailyQuests: mergedQuests,
      };

      setCards(merged.rebuiltCards);
      setReviewLogs(merged.mergedBundle.reviewLogs);
      setOverrides(merged.mergedBundle.overrides);
      setSettings(merged.mergedBundle.settings);
      setStudySessions(mergedSessions);
      setDailyNotes(mergedNotes);
      setDailyQuests(mergedQuests);
      setLastSyncedAt(now);
      if (mergedMd !== snap.rawMarkdown) {
        setRawMarkdown(mergedMd);
      }

      if (!mergedMd) {
        toast(
          `已合入 ${merged.summary.addedLogs} 条记录，但该 sync.json 尚不含词库；请在 Mac 端打开一次自动写入，或直接导入 数字桩.md`,
          'info'
        );
      } else {
        const parts: string[] = [`新增 ${merged.summary.addedLogs} 条复习`];
        if ((merged.summary.updatedDailyQuests ?? 0) > 0) {
          parts.push(`同步 ${merged.summary.updatedDailyQuests} 个闯关小关`);
        }
        if ((merged.summary.addedSessions ?? 0) > 0) {
          parts.push(`新增 ${merged.summary.addedSessions} 轮热身/实战`);
        }
        if ((merged.summary.updatedDailyNotes ?? 0) > 0) {
          parts.push(`更新 ${merged.summary.updatedDailyNotes} 篇笔记`);
        }
        if (merged.summary.updatedOverrides > 0) {
          parts.push(`更新 ${merged.summary.updatedOverrides} 条自定义桩`);
        }
        if (merged.summary.pegsMarkdownUpdated) {
          parts.push('已同步私有词库');
        }
        toast(`导入合并成功：${parts.join('，')}`, 'success');
      }
      scheduleAutoSave();
      void refreshBackups();
      return merged.summary;
    },
    [refreshBackups, savePreRestoreLocalSnapshot, scheduleAutoSave, toast]
  );

  const importPegsMarkdownFile = useCallback(
    async (file: File): Promise<number> => {
      const text = await file.text();
      const parsed = parsePegsMarkdown(text);
      if (parsed.length !== 110) {
        throw new Error(`数字桩文件校验失败：期望 110 条记录，当前仅解析到 ${parsed.length} 条`);
      }

      const now = Date.now();
      await savePegsMarkdown(text, now);

      stateRef.current = {
        ...stateRef.current,
        rawMarkdown: text,
        pegsMarkdownUpdatedAt: now,
      };
      setRawMarkdown(text);

      toast(`已成功导入 ${parsed.length} 条私有数字桩词库（已保存至本机离线存储）`, 'success');
      scheduleAutoSave();
      return parsed.length;
    },
    [scheduleAutoSave, toast]
  );

  const exportSyncFile = useCallback(async () => {
    const snap = stateRef.current;
    const bundle = buildBundleFromSnapshot(snap);
    const json = JSON.stringify(bundle, null, 2);
    const mode = await exportFileForDevice('sync.json', json, 'application/json');
    const now = Date.now();
    setLastSyncedAt(now);
    await saveLastSyncedAt(now);
    void saveTodayLocalSnapshot().catch(() => {});
    toast(
      mode === 'shared'
        ? '已调起系统分享，请选择「存储到文件 → iCloud 云盘 → 文稿 → Code → Memory」覆盖 sync.json'
        : '已导出 sync.json，请存入 Memory 文件夹覆盖 sync.json',
      'success'
    );
  }, [saveTodayLocalSnapshot, toast]);

  const exportUpdatedMarkdown = useCallback(async () => {
    if (!rawMarkdown) {
      toast('尚未加载数字桩词库，无法导出', 'error');
      return;
    }
    const md = serializePegsMarkdown(rawMarkdown, pegs);
    await exportFileForDevice('数字桩.md', md, 'text/markdown;charset=utf-8');
    toast('已导出更新后的 数字桩.md', 'success');
  }, [pegs, rawMarkdown, toast]);

  const writeUpdatedMarkdownToDisk = useCallback(async () => {
    if (!rawMarkdown) {
      toast('尚未加载数字桩词库，无法写回', 'error');
      return;
    }
    const md = serializePegsMarkdown(rawMarkdown, pegs);
    const res = await writePegsMdToProject(md);
    const now = Date.now();
    lastKnownPegsMdMtimeRef.current = res.mtimeMs;
    await savePegsMarkdown(md, now);
    stateRef.current = {
      ...stateRef.current,
      rawMarkdown: md,
      pegsMarkdownUpdatedAt: now,
    };
    setRawMarkdown(md);
    setAutoSaveState((prev) => ({ ...prev, mdSavedAt: now }));
    toast('已安全写回项目根目录 数字桩.md', 'success');
    scheduleAutoSave();
  }, [pegs, rawMarkdown, scheduleAutoSave, toast]);

  const resetAllProgress = useCallback(async () => {
    await savePreRestoreLocalSnapshot();
    await clearAllProgress();
    stateRef.current = {
      ...stateRef.current,
      cards: {},
      reviewLogs: [],
      studySessions: [],
      dailyQuests: {},
    };
    setCards({});
    setReviewLogs([]);
    setStudySessions([]);
    setDailyQuests({});
    void refreshBackups();
    toast('已清空全部学习进度与复习记录（保留个人笔记与自定义桩；已自动留存恢复快照）', 'info');
  }, [refreshBackups, savePreRestoreLocalSnapshot, toast]);

  const value: AppContextValue = {
    ready,
    hasPegLibrary,
    rawMarkdown,
    basePegs,
    pegs,
    pegMap,
    deviceId,
    cards,
    reviewLogs,
    studySessions,
    dailyNotes,
    dailyQuests,
    overrides,
    settings,
    lastSyncedAt,
    localBridge,
    autoSaveState,
    corruptedSyncInfo,
    macBackups,
    localSnapshots,
    activeTab,
    setActiveTab,
    trainIntent,
    launchTrain,
    launchQuestStage,
    launchNextDailyQuest,
    completeDailyQuest,
    editingPegNum,
    setEditingPegNum,
    recordReview,
    recordStudySession,
    saveDailyStudyNote,
    savePegOverride,
    resetPegOverride,
    flagPegsWeak,
    updateSettings,
    syncWithMacICloud,
    retryAutoSave,
    refreshBackups,
    restoreFromBackup,
    importSyncFile,
    importPegsMarkdownFile,
    exportSyncFile,
    exportUpdatedMarkdown,
    writeUpdatedMarkdownToDisk,
    resetAllProgress,
    refreshLocalBridge,
    toast,
    toasts,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
