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
import {
  applyReviewToCard,
  makeCardKey,
  makeResetKey,
  replayLogsToCardStates,
} from '../core/fsrsEngine';
import { pullFromGitHubGist, pushToGitHubGist } from '../core/gistSync';
import {
  detectChangedPegTracks,
  mergePegsWithOverrides,
  migrateLegacyWeakOverrides,
  parsePegsMarkdown,
  resolveWeakTracks,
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
  replaceCardsStore,
  saveCardAndLog,
  saveDailyNote,
  saveDailyQuest,
  saveGistSyncConfig,
  saveLastSyncedAt,
  saveLocalSnapshot,
  saveOverride,
  savePegResetAt,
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
  GistSyncConfig,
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

export interface GistSyncState {
  status: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncedAt: number | null;
  errorMessage: string | null;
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
  pegResetAt: Record<string, number>;
  gistConfig: GistSyncConfig;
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
  if (ov.flaggedWeakTracks !== undefined) {
    const wt: Partial<Record<Track, boolean>> = {};
    if (ov.flaggedWeakTracks.zh) wt.zh = true;
    if (ov.flaggedWeakTracks.en) wt.en = true;
    if (ov.flaggedWeakTracks.both) wt.both = true;
    cleaned.flaggedWeakTracks = wt;
  } else if (ov.flaggedWeak !== undefined) {
    cleaned.flaggedWeak = ov.flaggedWeak;
  }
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
    JSON.stringify(a.pegResetAt ?? {}) === JSON.stringify(b.pegResetAt ?? {}) &&
    JSON.stringify(a.settings) === JSON.stringify(b.settings)
  );
}

const AUTO_SAVE_DEBOUNCE_MS = 1500;
const GIST_AUTO_SYNC_DEBOUNCE_MS = 3000;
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
  pegResetAt: Record<string, number>;
  overrides: Record<string, PegOverride>;
  settings: UserSettings;
  gistConfig: GistSyncConfig;
  gistSyncState: GistSyncState;
  lastSyncedAt: number | null;
  localBridge: LocalBridgeStatus;
  autoSaveState: AutoSaveState;
  corruptedSyncInfo: CorruptedSyncInfo | null;
  macBackups: BackupSnapshotMeta[];
  localSnapshots: BackupSnapshotMeta[];
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  mobileTrainingActive: boolean;
  setMobileTrainingActive: (active: boolean) => void;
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
  flagPegsWeak: (nums: string[], track: Track) => Promise<void>;
  togglePegWeakTrack: (num: string, track: Track) => Promise<boolean>;
  updateSettings: (patch: Partial<Omit<UserSettings, 'updatedAt'>>) => Promise<void>;
  updateGistConfig: (patch: Partial<GistSyncConfig>) => Promise<void>;
  syncWithGitHubGist: (options?: {
    silent?: boolean;
    reason?: 'manual' | 'startup' | 'focus' | 'mutation';
  }) => Promise<MergeSummary>;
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
    pegResetAt: snap.pegResetAt,
  });
}

const TRACK_LABELS_MAP: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [rawMarkdown, setRawMarkdown] = useState('');
  const [deviceId, setDeviceId] = useState('dev-init');
  const [cards, setCards] = useState<Record<CardKey, StoredCardState>>({});
  const [reviewLogs, setReviewLogs] = useState<ReviewLogEvent[]>([]);
  const [studySessions, setStudySessions] = useState<StudySessionEvent[]>([]);
  const [dailyNotes, setDailyNotes] = useState<Record<string, DailyStudyNote>>({});
  const [dailyQuests, setDailyQuests] = useState<Record<string, DailyQuestCompletion>>({});
  const [pegResetAt, setPegResetAt] = useState<Record<string, number>>({});
  const [overrides, setOverrides] = useState<Record<string, PegOverride>>({});
  const [settings, setSettings] = useState<UserSettings>(() => createDefaultSettings());
  const [gistConfig, setGistConfig] = useState<GistSyncConfig>({
    token: '',
    gistId: '',
    autoSync: true,
  });
  const [gistSyncState, setGistSyncState] = useState<GistSyncState>({
    status: 'idle',
    lastSyncedAt: null,
    errorMessage: null,
  });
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

  const [activeTab, setActiveTabState] = useState<AppTab>('dashboard');
  const [mobileTrainingActive, setMobileTrainingActive] = useState(false);
  const setActiveTab = useCallback((tab: AppTab) => {
    setActiveTabState(tab);
    if (tab !== 'train') {
      setMobileTrainingActive(false);
    }
  }, []);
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
    pegResetAt: {},
    gistConfig: { token: '', gistId: '', autoSync: true },
  });

  const syncInFlightRef = useRef<Promise<MergeSummary | null> | null>(null);
  const gistSyncInFlightRef = useRef<Promise<MergeSummary | null> | null>(null);
  const pendingAutoSaveRef = useRef(false);
  const pendingGistSyncRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const gistDebounceTimerRef = useRef<number | null>(null);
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
        const absorbedDuplicates: string[] = [];
        if (remote.exists && remote.bundle) {
          if (!isValidSyncBundle(remote.bundle)) {
            throw new Error('iCloud 同步文件格式无效');
          }
          remoteBundleValid = remote.bundle;
          const merged = mergeSyncBundles(localBundle, remote.bundle);
          finalBundle = merged.mergedBundle;
          summary = merged.summary;
        }

        if (Array.isArray(remote.extraBundles) && remote.extraBundles.length > 0) {
          for (const extra of remote.extraBundles) {
            if (!isValidSyncBundle(extra.bundle)) continue;
            const mergedExtra = mergeSyncBundles(finalBundle, extra.bundle);
            finalBundle = mergedExtra.mergedBundle;
            summary = {
              addedLogs: summary.addedLogs + mergedExtra.summary.addedLogs,
              totalLogs: mergedExtra.summary.totalLogs,
              updatedOverrides: summary.updatedOverrides + mergedExtra.summary.updatedOverrides,
              settingsUpdated: summary.settingsUpdated || mergedExtra.summary.settingsUpdated,
              pegsMarkdownUpdated:
                Boolean(summary.pegsMarkdownUpdated) || Boolean(mergedExtra.summary.pegsMarkdownUpdated),
              addedSessions: (summary.addedSessions ?? 0) + (mergedExtra.summary.addedSessions ?? 0),
              updatedDailyNotes:
                (summary.updatedDailyNotes ?? 0) + (mergedExtra.summary.updatedDailyNotes ?? 0),
              updatedDailyQuests:
                (summary.updatedDailyQuests ?? 0) + (mergedExtra.summary.updatedDailyQuests ?? 0),
              rebuiltCards: mergedExtra.summary.rebuiltCards,
              sourceExportedAt: Math.max(
                summary.sourceExportedAt ?? 0,
                mergedExtra.summary.sourceExportedAt ?? 0
              ),
            };
            absorbedDuplicates.push(extra.filename);
          }
        }

        const remoteAlreadyMatches = Boolean(
          absorbedDuplicates.length === 0 &&
            remoteBundleValid &&
            bundlesEqualContent(remoteBundleValid, finalBundle)
        );
        const shouldPush =
          options.reason === 'manual' ||
          !remote.exists ||
          absorbedDuplicates.length > 0 ||
          options.reason === 'mutation' ||
          !remoteAlreadyMatches;

        if (shouldPush) {
          const pushed = await pushToMacICloud(finalBundle, syncPath, {
            keepalive: options.keepalive,
            absorbedDuplicates,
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
          (summary.updatedDailyQuests ?? 0) > 0 ||
          JSON.stringify(finalBundle.pegResetAt ?? {}) !==
            JSON.stringify(snapAfterPull.pegResetAt ?? {});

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
          const mergedResets = safeMerged.mergedBundle.pegResetAt ?? {};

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
            pegResetAt: mergedResets,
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
            pegResetAt: mergedResets,
          };

          setCards(safeMerged.rebuiltCards);
          setReviewLogs(safeMerged.mergedBundle.reviewLogs);
          setOverrides(safeMerged.mergedBundle.overrides);
          setSettings(safeMerged.mergedBundle.settings);
          setStudySessions(mergedSessions);
          setDailyNotes(mergedNotes);
          setDailyQuests(mergedQuests);
          setPegResetAt(mergedResets);
          if (mergedMd !== snapLatest.rawMarkdown) {
            setRawMarkdown(mergedMd);
          }
        } else {
          await saveLastSyncedAt(now);
        }

        if (absorbedDuplicates.length > 0 && options.reason !== 'manual') {
          toast(`已自动合并并清理 ${absorbedDuplicates.length} 个 iCloud 副本文件`, 'success');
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

  const syncWithGitHubGist = useCallback(
    async (options?: {
      silent?: boolean;
      reason?: 'manual' | 'startup' | 'focus' | 'mutation';
    }): Promise<MergeSummary> => {
      const reason = options?.reason ?? 'manual';
      const silent = Boolean(options?.silent ?? reason !== 'manual');

      const execute = async (): Promise<MergeSummary> => {
        const cfg = stateRef.current.gistConfig;
        if (!cfg.token.trim()) {
          throw new Error('请先在同步页配置 GitHub Token（仅需 gist 权限）');
        }

        setGistSyncState((prev) => ({ ...prev, status: 'syncing', errorMessage: null }));
        const remote = await pullFromGitHubGist(cfg);

        // Save discovered gistId if found
        let activeConfig = cfg;
        if (remote.gistId && remote.gistId !== cfg.gistId) {
          activeConfig = { ...cfg, gistId: remote.gistId };
          stateRef.current = { ...stateRef.current, gistConfig: activeConfig };
          setGistConfig(activeConfig);
          await saveGistSyncConfig(activeConfig);
        }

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
          updatedDailyQuests: 0,
          rebuiltCards: Object.keys(snapAfterPull.cards).length,
        };

        let remoteBundleValid: SyncBundleV1 | null = null;
        if (remote.exists && remote.bundle) {
          remoteBundleValid = remote.bundle;
          const merged = mergeSyncBundles(localBundle, remote.bundle);
          finalBundle = merged.mergedBundle;
          summary = merged.summary;
        }

        const remoteAlreadyMatches = Boolean(
          remoteBundleValid && bundlesEqualContent(remoteBundleValid, finalBundle)
        );
        const shouldPush =
          reason === 'manual' || !remote.exists || reason === 'mutation' || !remoteAlreadyMatches;

        if (shouldPush) {
          const pushed = await pushToGitHubGist(activeConfig, finalBundle);
          if (pushed.gistId && pushed.gistId !== activeConfig.gistId) {
            const updatedCfg = { ...activeConfig, gistId: pushed.gistId };
            stateRef.current = { ...stateRef.current, gistConfig: updatedCfg };
            setGistConfig(updatedCfg);
            await saveGistSyncConfig(updatedCfg);
          }
        }

        const now = Date.now();
        const remoteBroughtChanges =
          summary.addedLogs > 0 ||
          summary.updatedOverrides > 0 ||
          summary.settingsUpdated ||
          Boolean(summary.pegsMarkdownUpdated) ||
          (summary.addedSessions ?? 0) > 0 ||
          (summary.updatedDailyNotes ?? 0) > 0 ||
          (summary.updatedDailyQuests ?? 0) > 0 ||
          JSON.stringify(finalBundle.pegResetAt ?? {}) !==
            JSON.stringify(snapAfterPull.pegResetAt ?? {});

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
          const mergedResets = safeMerged.mergedBundle.pegResetAt ?? {};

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
            pegResetAt: mergedResets,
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
            pegResetAt: mergedResets,
          };

          setCards(safeMerged.rebuiltCards);
          setReviewLogs(safeMerged.mergedBundle.reviewLogs);
          setOverrides(safeMerged.mergedBundle.overrides);
          setSettings(safeMerged.mergedBundle.settings);
          setStudySessions(mergedSessions);
          setDailyNotes(mergedNotes);
          setDailyQuests(mergedQuests);
          setPegResetAt(mergedResets);
          if (mergedMd !== snapLatest.rawMarkdown) {
            setRawMarkdown(mergedMd);
          }
        } else {
          await saveLastSyncedAt(now);
        }

        setLastSyncedAt(now);
        setGistSyncState({
          status: 'synced',
          lastSyncedAt: now,
          errorMessage: null,
        });

        if (!silent) {
          const parts: string[] = [`合入 ${summary.addedLogs} 条复习`];
          if ((summary.updatedDailyQuests ?? 0) > 0) parts.push(`${summary.updatedDailyQuests} 个闯关`);
          if ((summary.addedSessions ?? 0) > 0) parts.push(`${summary.addedSessions} 轮热身/实战`);
          if (summary.updatedOverrides > 0) parts.push(`${summary.updatedOverrides} 条自定义桩`);
          toast(`私有 Gist 云同步成功：${parts.join('、')}`, 'success');
        }

        return summary;
      };

      const task = (async () => {
        try {
          if (reason === 'mutation') {
            pendingGistSyncRef.current = false;
          }
          return await execute();
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'GitHub Gist 同步失败';
          setGistSyncState((prev) => ({ ...prev, status: 'error', errorMessage: msg }));
          if (!silent) {
            toast(`Gist 云同步失败：${msg}`, 'error');
          }
          throw err;
        } finally {
          gistSyncInFlightRef.current = null;
          if (
            pendingGistSyncRef.current &&
            stateRef.current.gistConfig.token.trim() &&
            stateRef.current.gistConfig.autoSync
          ) {
            if (gistDebounceTimerRef.current !== null) {
              window.clearTimeout(gistDebounceTimerRef.current);
            }
            gistDebounceTimerRef.current = window.setTimeout(() => {
              gistDebounceTimerRef.current = null;
              if (!gistSyncInFlightRef.current) {
                void syncWithGitHubGist({ silent: true, reason: 'mutation' }).catch(() => {});
              }
            }, 1200);
          }
        }
      })();

      gistSyncInFlightRef.current = task.catch(() => null);
      return task;
    },
    [toast]
  );

  const scheduleAutoSave = useCallback(() => {
    scheduleLocalDailySnapshot();

    const snap = stateRef.current;

    // 1. Schedule Mac local iCloud file auto-save
    if (snap.localBridge.available && !snap.localBridge.pathError && snap.settings.autoSaveEnabled) {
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
    }

    // 2. Schedule private GitHub Gist cloud auto-sync (works on both iPhone & Mac!)
    if (snap.gistConfig.token.trim() && snap.gistConfig.autoSync) {
      pendingGistSyncRef.current = true;
      if (gistDebounceTimerRef.current !== null) {
        window.clearTimeout(gistDebounceTimerRef.current);
      }
      gistDebounceTimerRef.current = window.setTimeout(() => {
        gistDebounceTimerRef.current = null;
        if (!gistSyncInFlightRef.current) {
          void syncWithGitHubGist({ silent: true, reason: 'mutation' }).catch(() => {});
        }
      }, GIST_AUTO_SYNC_DEBOUNCE_MS);
    }
  }, [runMacSyncCycle, scheduleLocalDailySnapshot, syncWithGitHubGist]);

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
        let initialPegResetAt = { ...data.pegResetAt };
        let initialOverrides = { ...data.overrides };
        let initialCards = data.cards;

        // One-time migration of legacy global `flaggedWeak` into per-track `flaggedWeakTracks`
        const migrated = migrateLegacyWeakOverrides(
          initialOverrides,
          data.reviewLogs,
          data.settings.primaryTrack
        );
        if (migrated.changed) {
          initialOverrides = migrated.overrides;
          for (const ov of Object.values(initialOverrides)) {
            await saveOverride(ov);
          }
        }

        const status = await checkLocalBridgeStatus(data.settings.icloudSyncPath);
        if (!active) return;

        if (status.syncFileMtimeMs) {
          lastKnownSyncMtimeRef.current = status.syncFileMtimeMs;
        }
        if (status.pegsMdMtimeMs) {
          lastKnownPegsMdMtimeRef.current = status.pegsMdMtimeMs;
        }

        let startupAutoResetNums: string[] = [];

        if (status.available && status.pegsMdExists) {
          try {
            const diskMd = await fetchPegsMdFromProject();
            if (active && diskMd.exists && diskMd.content) {
              const parsed = parsePegsMarkdown(diskMd.content);
              if (parsed.length === 110) {
                lastKnownPegsMdMtimeRef.current = diskMd.mtimeMs ?? lastKnownPegsMdMtimeRef.current;
                if (!initialMd || diskMd.content !== initialMd) {
                  // Detect changed peg words between previous stored markdown and updated disk markdown
                  if (initialMd) {
                    const prevParsed = parsePegsMarkdown(initialMd);
                    const changes = detectChangedPegTracks(prevParsed, parsed);
                    if (changes.length > 0) {
                      const resetNow = Date.now();
                      for (const ch of changes) {
                        for (const t of ch.tracks) {
                          initialPegResetAt[makeResetKey(ch.num, t)] = resetNow;
                        }
                        const existingOv = initialOverrides[ch.num];
                        if (existingOv) {
                          const wt = resolveWeakTracks(existingOv);
                          for (const t of ch.tracks) wt[t] = false;
                          const cleaned = cleanOverride({
                            ...existingOv,
                            flaggedWeakTracks: wt,
                            updatedAt: resetNow,
                          });
                          initialOverrides[ch.num] = cleaned;
                          await saveOverride(cleaned);
                        }
                      }
                      await savePegResetAt(initialPegResetAt);
                      initialCards = replayLogsToCardStates(data.reviewLogs, initialPegResetAt);
                      await replaceCardsStore(initialCards);
                      startupAutoResetNums = changes.map((c) => c.num);
                    }
                  }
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

        // Ensure card states always reflect pegResetAt
        if (Object.keys(initialPegResetAt).length > 0 && startupAutoResetNums.length === 0) {
          initialCards = replayLogsToCardStates(data.reviewLogs, initialPegResetAt);
        }

        stateRef.current = {
          deviceId: data.deviceId,
          cards: initialCards,
          reviewLogs: data.reviewLogs,
          overrides: initialOverrides,
          settings: data.settings,
          localBridge: status,
          rawMarkdown: initialMd,
          pegsMarkdownUpdatedAt: initialMdTs,
          studySessions: data.studySessions,
          dailyNotes: data.dailyNotes,
          dailyQuests: data.dailyQuests,
          pegResetAt: initialPegResetAt,
          gistConfig: data.gistConfig,
        };

        setDeviceId(data.deviceId);
        setCards(initialCards);
        setReviewLogs(data.reviewLogs);
        setStudySessions(data.studySessions);
        setDailyNotes(data.dailyNotes);
        setDailyQuests(data.dailyQuests);
        setPegResetAt(initialPegResetAt);
        setOverrides(initialOverrides);
        setSettings(data.settings);
        setGistConfig(data.gistConfig);
        setLastSyncedAt(data.lastSyncedAt);
        setLocalBridge(status);
        setRawMarkdown(initialMd);
        setReady(true);

        if (startupAutoResetNums.length > 0) {
          toast(
            `检测到词库更新，已自动归零重新记忆：${startupAutoResetNums.join('、')}`,
            'info'
          );
        }

        void saveTodayLocalSnapshot().catch(() => {});
        void refreshBackups();

        if (status.available && !status.pathError && data.settings.autoSaveEnabled) {
          const hasLocalData =
            Boolean(initialMd) ||
            data.reviewLogs.length > 0 ||
            data.studySessions.length > 0 ||
            Object.keys(initialOverrides).length > 0;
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

        if (data.gistConfig.token.trim() && data.gistConfig.autoSync) {
          void syncWithGitHubGist({ silent: true, reason: 'startup' }).catch(() => {});
        }
      } catch (err) {
        console.error('Failed to load IndexedDB:', err);
        if (active) setReady(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [refreshBackups, runMacSyncCycle, saveTodayLocalSnapshot, syncWithGitHubGist, toast]);

  const applyPegTrackResets = useCallback(
    async (changes: Array<{ num: string; tracks: Track[] }>, now = Date.now()) => {
      if (changes.length === 0) return;
      const snap = stateRef.current;
      const nextResetAt = { ...snap.pegResetAt };
      const nextOverrides = { ...snap.overrides };
      const changedOverrides: PegOverride[] = [];

      for (const ch of changes) {
        for (const t of ch.tracks) {
          nextResetAt[makeResetKey(ch.num, t)] = now;
        }
        const existingOv = nextOverrides[ch.num];
        if (existingOv) {
          const wt = resolveWeakTracks(existingOv);
          let cleared = false;
          for (const t of ch.tracks) {
            if (wt[t]) {
              wt[t] = false;
              cleared = true;
            }
          }
          if (cleared) {
            const cleaned = cleanOverride({
              ...existingOv,
              flaggedWeakTracks: wt,
              updatedAt: now,
            });
            nextOverrides[ch.num] = cleaned;
            changedOverrides.push(cleaned);
          }
        }
      }

      const rebuiltCards = replayLogsToCardStates(snap.reviewLogs, nextResetAt);

      stateRef.current = {
        ...stateRef.current,
        pegResetAt: nextResetAt,
        overrides: nextOverrides,
        cards: rebuiltCards,
      };
      setPegResetAt(nextResetAt);
      setOverrides(nextOverrides);
      setCards(rebuiltCards);

      await savePegResetAt(nextResetAt);
      await replaceCardsStore(rebuiltCards);
      for (const ov of changedOverrides) {
        await saveOverride(ov);
      }
    },
    []
  );

  // Refocus auto-pull + hide/unload flush
  useEffect(() => {
    const checkExternalFilesOnReturn = async () => {
      const snap = stateRef.current;
      const now = Date.now();
      if (now - lastFocusCheckRef.current < FOCUS_PULL_COOLDOWN_MS) return;
      lastFocusCheckRef.current = now;

      // Cloud Gist refocus pull (iPhone & Mac)
      if (
        snap.gistConfig.token.trim() &&
        snap.gistConfig.autoSync &&
        !gistSyncInFlightRef.current
      ) {
        void syncWithGitHubGist({ silent: true, reason: 'focus' }).catch(() => {});
      }

      if (!snap.localBridge.available || snap.localBridge.pathError || !snap.settings.autoSaveEnabled) {
        return;
      }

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
              const prevParsed = stateRef.current.rawMarkdown
                ? parsePegsMarkdown(stateRef.current.rawMarkdown)
                : [];
              const changes = prevParsed.length > 0 ? detectChangedPegTracks(prevParsed, parsed) : [];
              const updatedAt = Date.now();
              await savePegsMarkdown(diskMd.content, updatedAt);
              stateRef.current = {
                ...stateRef.current,
                rawMarkdown: diskMd.content,
                pegsMarkdownUpdatedAt: updatedAt,
              };
              setRawMarkdown(diskMd.content);
              if (changes.length > 0) {
                await applyPegTrackResets(changes, updatedAt);
                toast(
                  `检测到 数字桩.md 修改，已自动归零重新记忆：${changes.map((c) => c.num).join('、')}`,
                  'info'
                );
              }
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
      if (gistDebounceTimerRef.current !== null) {
        window.clearTimeout(gistDebounceTimerRef.current);
      }
      if (localSnapshotTimerRef.current !== null) {
        window.clearTimeout(localSnapshotTimerRef.current);
      }
    };
  }, [applyPegTrackResets, flushPendingAutoSave, runMacSyncCycle, scheduleAutoSave, syncWithGitHubGist, toast]);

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
        pegResetAt: snap.pegResetAt,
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
      const currentBase = snap.rawMarkdown.trim() ? parsePegsMarkdown(snap.rawMarkdown) : [];
      const prevMerged = mergePegsWithOverrides(currentBase, prevOverrides);

      const now = Date.now();
      const updated = cleanOverride({
        ...(prevOverrides[num] ?? { num, updatedAt: 0 }),
        ...patch,
        num,
        updatedAt: now,
      });
      const nextOverrides = { ...prevOverrides, [num]: updated };
      const nextMerged = mergePegsWithOverrides(currentBase, nextOverrides);
      const changes = detectChangedPegTracks(prevMerged, nextMerged);

      stateRef.current = { ...snap, overrides: nextOverrides };
      setOverrides(nextOverrides);

      await saveOverride(updated);
      if (changes.length > 0) {
        await applyPegTrackResets(changes, now);
      }
      await autoWriteMarkdownIfNeeded(nextOverrides, prevOverrides, num);
      scheduleAutoSave();
    },
    [applyPegTrackResets, autoWriteMarkdownIfNeeded, scheduleAutoSave]
  );

  const resetPegOverride = useCallback(
    async (num: string) => {
      const snap = stateRef.current;
      const prevOverrides = snap.overrides;
      const currentBase = snap.rawMarkdown.trim() ? parsePegsMarkdown(snap.rawMarkdown) : [];
      const prevMerged = mergePegsWithOverrides(currentBase, prevOverrides);

      const nextOverrides = { ...prevOverrides };
      delete nextOverrides[num];
      const nextMerged = mergePegsWithOverrides(currentBase, nextOverrides);
      const changes = detectChangedPegTracks(prevMerged, nextMerged);

      stateRef.current = { ...snap, overrides: nextOverrides };
      setOverrides(nextOverrides);

      await deleteOverride(num);
      if (changes.length > 0) {
        await applyPegTrackResets(changes, Date.now());
      }
      await autoWriteMarkdownIfNeeded(nextOverrides, prevOverrides, num);
      scheduleAutoSave();
    },
    [applyPegTrackResets, autoWriteMarkdownIfNeeded, scheduleAutoSave]
  );

  const flagPegsWeak = useCallback(
    async (nums: string[], track: Track) => {
      const snap = stateRef.current;
      const unique = Array.from(new Set(nums));
      const now = Date.now();
      const nextOverrides = { ...snap.overrides };
      for (const num of unique) {
        const existing = nextOverrides[num];
        const wt = resolveWeakTracks(existing);
        wt[track] = true;
        const updated = cleanOverride({
          ...(existing ?? { num, updatedAt: 0 }),
          flaggedWeak: undefined,
          flaggedWeakTracks: wt,
          updatedAt: now,
        });
        nextOverrides[num] = updated;
        await saveOverride(updated);
      }
      stateRef.current = { ...snap, overrides: nextOverrides };
      setOverrides(nextOverrides);
      toast(
        `已将 ${unique.length} 个数字标为【${TRACK_LABELS_MAP[track]}】弱桩（不影响其他体系）`,
        'success'
      );
      scheduleAutoSave();
    },
    [scheduleAutoSave, toast]
  );

  const togglePegWeakTrack = useCallback(
    async (num: string, track: Track): Promise<boolean> => {
      const snap = stateRef.current;
      const existing = snap.overrides[num];
      const wt = resolveWeakTracks(existing);
      const nextVal = !wt[track];
      wt[track] = nextVal;
      const now = Date.now();
      const updated = cleanOverride({
        ...(existing ?? { num, updatedAt: 0 }),
        flaggedWeak: undefined,
        flaggedWeakTracks: wt,
        updatedAt: now,
      });
      const nextOverrides = { ...snap.overrides, [num]: updated };
      stateRef.current = { ...snap, overrides: nextOverrides };
      setOverrides(nextOverrides);
      await saveOverride(updated);
      scheduleAutoSave();
      return nextVal;
    },
    [scheduleAutoSave]
  );

  const updateGistConfig = useCallback(async (patch: Partial<GistSyncConfig>) => {
    const snap = stateRef.current;
    const next: GistSyncConfig = {
      ...snap.gistConfig,
      ...patch,
    };
    stateRef.current = { ...snap, gistConfig: next };
    setGistConfig(next);
    await saveGistSyncConfig(next);
  }, []);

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
      const restoredResets = bundle.pegResetAt ?? {};
      const restoredSettings: UserSettings = {
        ...createDefaultSettings(),
        ...bundle.settings,
        autoSaveEnabled: bundle.settings.autoSaveEnabled ?? stateRef.current.settings.autoSaveEnabled ?? true,
      };
      const migratedOv = migrateLegacyWeakOverrides(
        bundle.overrides,
        bundle.reviewLogs,
        restoredSettings.primaryTrack
      ).overrides;
      const rebuiltCards = replayLogsToCardStates(bundle.reviewLogs, restoredResets);
      const now = Date.now();
      const restoredMd = bundle.pegsMarkdown ?? stateRef.current.rawMarkdown;
      const restoredMdTs = bundle.pegsMarkdownUpdatedAt ?? (restoredMd ? now : 0);
      const restoredSessions = bundle.studySessions ?? [];
      const restoredNotes = bundle.dailyNotes ?? {};
      const restoredQuests = bundle.dailyQuests ?? {};

      await replaceAllAfterMerge({
        cards: rebuiltCards,
        reviewLogs: bundle.reviewLogs,
        overrides: migratedOv,
        settings: restoredSettings,
        syncedAt: now,
        pegsMarkdown: restoredMd || undefined,
        pegsMarkdownUpdatedAt: restoredMdTs || undefined,
        studySessions: restoredSessions,
        dailyNotes: restoredNotes,
        dailyQuests: restoredQuests,
        pegResetAt: restoredResets,
      });

      stateRef.current = {
        ...stateRef.current,
        cards: rebuiltCards,
        reviewLogs: bundle.reviewLogs,
        overrides: migratedOv,
        settings: restoredSettings,
        rawMarkdown: restoredMd,
        pegsMarkdownUpdatedAt: restoredMdTs,
        studySessions: restoredSessions,
        dailyNotes: restoredNotes,
        dailyQuests: restoredQuests,
        pegResetAt: restoredResets,
      };

      if (mtimeMs) {
        lastKnownSyncMtimeRef.current = mtimeMs;
      }

      setCards(rebuiltCards);
      setReviewLogs(bundle.reviewLogs);
      setOverrides(migratedOv);
      setSettings(restoredSettings);
      setStudySessions(restoredSessions);
      setDailyNotes(restoredNotes);
      setDailyQuests(restoredQuests);
      setPegResetAt(restoredResets);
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
      const mergedResets = merged.mergedBundle.pegResetAt ?? {};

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
        pegResetAt: mergedResets,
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
        pegResetAt: mergedResets,
      };

      setCards(merged.rebuiltCards);
      setReviewLogs(merged.mergedBundle.reviewLogs);
      setOverrides(merged.mergedBundle.overrides);
      setSettings(merged.mergedBundle.settings);
      setStudySessions(mergedSessions);
      setDailyNotes(mergedNotes);
      setDailyQuests(mergedQuests);
      setPegResetAt(mergedResets);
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

      const prevParsed = stateRef.current.rawMarkdown
        ? parsePegsMarkdown(stateRef.current.rawMarkdown)
        : [];
      const changes = prevParsed.length > 0 ? detectChangedPegTracks(prevParsed, parsed) : [];

      const now = Date.now();
      await savePegsMarkdown(text, now);

      stateRef.current = {
        ...stateRef.current,
        rawMarkdown: text,
        pegsMarkdownUpdatedAt: now,
      };
      setRawMarkdown(text);

      if (changes.length > 0) {
        await applyPegTrackResets(changes, now);
        toast(
          `已导入 ${parsed.length} 条词库，并自动归零变动数字桩：${changes.map((c) => c.num).join('、')}`,
          'success'
        );
      } else {
        toast(`已成功导入 ${parsed.length} 条私有数字桩词库（已保存至本机离线存储）`, 'success');
      }
      scheduleAutoSave();
      return parsed.length;
    },
    [applyPegTrackResets, scheduleAutoSave, toast]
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
    pegResetAt,
    overrides,
    settings,
    gistConfig,
    gistSyncState,
    lastSyncedAt,
    localBridge,
    autoSaveState,
    corruptedSyncInfo,
    macBackups,
    localSnapshots,
    activeTab,
    setActiveTab,
    mobileTrainingActive,
    setMobileTrainingActive,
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
    togglePegWeakTrack,
    updateSettings,
    updateGistConfig,
    syncWithGitHubGist,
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
