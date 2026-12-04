import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { formatLocalDate } from './curriculum';
import { DEFAULT_TARGET_RETENTION, normalizeFsrsCard } from './fsrsEngine';
import {
  hashDataUrl,
  normalizeIncomingSyncBundle,
  stripImageFromOverride,
} from './syncSchema';
import type {
  AnySyncBundle,
  BackupSafetyReason,
  BackupTierKind,
  CardKey,
  CorePegOverride,
  DailyQuestCompletion,
  DailyStudyNote,
  GistSyncConfig,
  LocalSnapshotRecord,
  MediaAssetRecord,
  MediaIndexEntry,
  PegOverride,
  ReviewLogEvent,
  SnapshotMetaRecord,
  SnapshotPayloadRecord,
  StoredCardState,
  StudySessionEvent,
  SyncBundleV2,
  UserSettings,
} from '../types/peg';

interface MemoryPegDB extends DBSchema {
  cards: {
    key: CardKey;
    value: StoredCardState;
  };
  reviewLogs: {
    key: string;
    value: ReviewLogEvent;
    indexes: { 'by-ts': number; 'by-cardKey': CardKey };
  };
  overrides: {
    key: string;
    value: CorePegOverride;
  };
  media: {
    key: string;
    value: MediaAssetRecord;
  };
  meta: {
    key: string;
    value: unknown;
  };
  studySessions: {
    key: string;
    value: StudySessionEvent;
    indexes: { 'by-ts': number };
  };
  dailyNotes: {
    key: string;
    value: DailyStudyNote;
  };
  dailyQuests: {
    key: string;
    value: DailyQuestCompletion;
  };
  snapshotMeta: {
    key: string;
    value: SnapshotMetaRecord;
    indexes: { 'by-savedAt': number };
  };
  snapshotPayloads: {
    key: string;
    value: SnapshotPayloadRecord;
  };
  /** Legacy v3 store kept only for lossless migration during v3 -> v4 upgrade */
  snapshots: {
    key: string;
    value: LocalSnapshotRecord;
    indexes: { 'by-savedAt': number };
  };
}

const DB_NAME = 'memory-peg-trainer-db';
const DB_VERSION = 4;
export const LOCAL_RECENT_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_LOCAL_RECENT_SNAPSHOTS = 6;
export const MAX_LOCAL_DAILY_SNAPSHOTS = 14;
export const MAX_LOCAL_WEEKLY_SNAPSHOTS = 4;
export const MAX_LOCAL_MONTHLY_SNAPSHOTS = 6;
export const MAX_LOCAL_SAFETY_SNAPSHOTS = 5;

let dbPromise: Promise<IDBPDatabase<MemoryPegDB>> | null = null;

export function formatLocalIsoWeek(date: Date): string {
  // Use UTC calendar arithmetic to eliminate DST 23h/25h day-length skew
  const utcDate = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utcDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utcDate.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function formatLocalMonth(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function selectSnapshotIdsToPrune(allMetas: SnapshotMetaRecord[]): string[] {
  const toDelete: string[] = [];

  const pruneKind = (filter: (s: SnapshotMetaRecord) => boolean, maxKeep: number) => {
    const matching = allMetas.filter(filter).sort((a, b) => b.savedAt - a.savedAt);
    for (const old of matching.slice(maxKeep)) {
      toDelete.push(old.id);
    }
  };

  pruneKind((s) => s.kind === 'recent', MAX_LOCAL_RECENT_SNAPSHOTS);
  pruneKind((s) => s.kind === 'daily', MAX_LOCAL_DAILY_SNAPSHOTS);
  pruneKind((s) => s.kind === 'weekly', MAX_LOCAL_WEEKLY_SNAPSHOTS);
  pruneKind((s) => s.kind === 'monthly', MAX_LOCAL_MONTHLY_SNAPSHOTS);
  pruneKind((s) => s.kind === 'safety' || s.kind === 'pre-restore', MAX_LOCAL_SAFETY_SNAPSHOTS);

  return toDelete;
}

function buildSnapshotMeta(
  id: string,
  kind: BackupTierKind,
  savedAt: number,
  bundle: SyncBundleV2,
  reason?: BackupSafetyReason
): SnapshotMetaRecord {
  return {
    id,
    kind,
    ...(reason ? { reason } : {}),
    savedAt,
    reviewLogsCount: bundle.reviewLogs.length,
    overridesCount: Object.keys(bundle.overrides).length,
    sessionsCount: Array.isArray(bundle.studySessions) ? bundle.studySessions.length : 0,
    dailyNotesCount: bundle.dailyNotes ? Object.keys(bundle.dailyNotes).length : 0,
    hasPegsMarkdown: Boolean(bundle.pegsMarkdown && bundle.pegsMarkdown.trim()),
  };
}

function getDb(): Promise<IDBPDatabase<MemoryPegDB>> {
  if (!dbPromise) {
    dbPromise = openDB<MemoryPegDB>(DB_NAME, DB_VERSION, {
      blocking(_currentVersion, _blockedVersion, event) {
        try {
          (event.target as IDBDatabase | null)?.close();
        } catch {
          // Ignore close error
        }
        dbPromise = null;
      },
      terminated() {
        dbPromise = null;
      },
      async upgrade(db, oldVersion, _newVersion, tx) {
        if (!db.objectStoreNames.contains('cards')) {
          db.createObjectStore('cards', { keyPath: 'cardKey' });
        }
        if (!db.objectStoreNames.contains('reviewLogs')) {
          const logStore = db.createObjectStore('reviewLogs', { keyPath: 'id' });
          logStore.createIndex('by-ts', 'ts');
          logStore.createIndex('by-cardKey', 'cardKey');
        }
        if (!db.objectStoreNames.contains('overrides')) {
          db.createObjectStore('overrides', { keyPath: 'num' });
        }
        if (!db.objectStoreNames.contains('media')) {
          db.createObjectStore('media', { keyPath: 'num' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
        if (!db.objectStoreNames.contains('studySessions')) {
          const sessionStore = db.createObjectStore('studySessions', { keyPath: 'id' });
          sessionStore.createIndex('by-ts', 'ts');
        }
        if (!db.objectStoreNames.contains('dailyNotes')) {
          db.createObjectStore('dailyNotes', { keyPath: 'date' });
        }
        if (!db.objectStoreNames.contains('dailyQuests')) {
          db.createObjectStore('dailyQuests', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('snapshotMeta')) {
          const metaSnapStore = db.createObjectStore('snapshotMeta', { keyPath: 'id' });
          metaSnapStore.createIndex('by-savedAt', 'savedAt');
        }
        if (!db.objectStoreNames.contains('snapshotPayloads')) {
          db.createObjectStore('snapshotPayloads', { keyPath: 'id' });
        }

        // Lossless v3 -> v4 data migration inside upgrade transaction
        if (oldVersion > 0 && oldVersion < 4) {
          const ovStore = tx.objectStore('overrides');
          const mediaStore = tx.objectStore('media');
          const metaStore = tx.objectStore('meta');

          const existingOverrides = (await ovStore.getAll()) as PegOverride[];
          const savedIndex = (await metaStore.get('mediaIndex')) as
            | Record<string, MediaIndexEntry>
            | undefined;
          const nextMediaIndex: Record<string, MediaIndexEntry> = {
            ...(savedIndex && typeof savedIndex === 'object' ? savedIndex : {}),
          };

          let migratedMediaCount = 0;
          const ovOps: Promise<unknown>[] = [];

          for (const ov of existingOverrides) {
            if (typeof ov.imageDataUrl === 'string' && ov.imageDataUrl.trim().length > 0) {
              const hash = hashDataUrl(ov.imageDataUrl);
              const updatedAt =
                typeof ov.updatedAt === 'number' && Number.isFinite(ov.updatedAt)
                  ? ov.updatedAt
                  : Date.now();
              const asset: MediaAssetRecord = {
                num: ov.num,
                hash,
                dataUrl: ov.imageDataUrl,
                updatedAt,
              };
              ovOps.push(mediaStore.put(asset));
              nextMediaIndex[ov.num] = { hash, updatedAt };
              ovOps.push(ovStore.put(stripImageFromOverride(ov)));
              migratedMediaCount += 1;
            }
          }

          if (migratedMediaCount > 0 || savedIndex === undefined) {
            ovOps.push(metaStore.put(nextMediaIndex, 'mediaIndex'));
          }
          if (ovOps.length > 0) {
            await Promise.all(ovOps);
          }

          // Migrate legacy full-blob `snapshots` store into `snapshotMeta` + `snapshotPayloads`
          if (db.objectStoreNames.contains('snapshots')) {
            const legacyStore = tx.objectStore('snapshots');
            const snapMetaStore = tx.objectStore('snapshotMeta');
            const snapPayloadStore = tx.objectStore('snapshotPayloads');
            const legacySnaps = await legacyStore.getAll();

            const snapOps: Promise<unknown>[] = [];
            for (const snap of legacySnaps) {
              try {
                const { core } = normalizeIncomingSyncBundle(snap.bundle);
                const metaRec = buildSnapshotMeta(snap.id, snap.kind, snap.savedAt, core);
                const payloadRec: SnapshotPayloadRecord = { id: snap.id, bundle: core };
                snapOps.push(snapMetaStore.put(metaRec));
                snapOps.push(snapPayloadStore.put(payloadRec));
              } catch {
                // Skip corrupted legacy snapshot so DB upgrade never aborts
              }
            }
            if (snapOps.length > 0) {
              await Promise.all(snapOps);
            }
            // Clear legacy blobs to immediately reclaim iOS/Safari storage quota
            await legacyStore.clear();
          }
        }
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

export const LEGACY_DEFAULT_SYNC_PATHS = [
  '~/Library/Mobile Documents/com~apple~CloudDocs/MemoryPegSync/sync.json',
  '~/Documents/Code/Memory/sync.json',
] as const;
export const DEFAULT_SYNC_PATH = '~/Downloads/Code/Memory/sync.json';

export function normalizeSyncPath(syncPath?: string): string {
  const trimmed = syncPath?.trim();
  if (!trimmed || (LEGACY_DEFAULT_SYNC_PATHS as readonly string[]).includes(trimmed)) {
    return DEFAULT_SYNC_PATH;
  }
  return trimmed;
}

export function createDefaultSettings(): UserSettings {
  return {
    primaryTrack: 'zh',
    dailyNewLimit: 10,
    targetResponseMs: 1500,
    targetRetention: DEFAULT_TARGET_RETENTION,
    planStartDate: formatLocalDate(new Date()),
    ttsAutoPlay: true,
    ttsRate: 0.95,
    ttsVoiceName: '',
    showTimerDuringCard: true,
    showCardActionButtons: false,
    theme: 'system',
    icloudSyncPath: DEFAULT_SYNC_PATH,
    autoSaveEnabled: true,
    updatedAt: 0,
  };
}

export async function getOrCreateDeviceId(): Promise<string> {
  const db = await getDb();
  const existing = (await db.get('meta', 'deviceId')) as string | undefined;
  if (existing) return existing;
  const generated = `dev-${Math.random().toString(36).slice(2, 10)}`;
  await db.put('meta', generated, 'deviceId');
  return generated;
}

export async function loadAllLocalData(): Promise<{
  deviceId: string;
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, CorePegOverride>;
  mediaAssets: Record<string, MediaAssetRecord>;
  mediaIndex: Record<string, MediaIndexEntry>;
  settings: UserSettings;
  lastSyncedAt: number | null;
  pegsMarkdown: string | null;
  pegsMarkdownUpdatedAt: number;
  studySessions: StudySessionEvent[];
  dailyNotes: Record<string, DailyStudyNote>;
  dailyQuests: Record<string, DailyQuestCompletion>;
  pegResetAt: Record<string, number>;
  progressResetAt: number;
  deletedReviewLogIds: string[];
  gistDirtyFlags: { core: boolean; media: boolean };
  gistConfig: GistSyncConfig;
  gistEtag: string | null;
}> {
  const db = await getDb();
  const [
    deviceId,
    allCards,
    allLogs,
    allOverrides,
    allMedia,
    savedMediaIndex,
    savedSettings,
    lastSyncedAt,
    pegsMarkdown,
    pegsMarkdownUpdatedAt,
    allSessions,
    allNotes,
    allQuests,
    savedPegResetAt,
    savedProgressResetAt,
    savedDeletedReviewLogIds,
    savedGistDirtyFlags,
    savedGistConfig,
    savedGistEtag,
  ] = await Promise.all([
    getOrCreateDeviceId(),
    db.getAll('cards'),
    db.getAllFromIndex('reviewLogs', 'by-ts'),
    db.getAll('overrides'),
    db.getAll('media'),
    db.get('meta', 'mediaIndex') as Promise<Record<string, MediaIndexEntry> | undefined>,
    db.get('meta', 'settings') as Promise<UserSettings | undefined>,
    db.get('meta', 'lastSyncedAt') as Promise<number | undefined>,
    db.get('meta', 'pegsMarkdown') as Promise<string | undefined>,
    db.get('meta', 'pegsMarkdownUpdatedAt') as Promise<number | undefined>,
    db.getAllFromIndex('studySessions', 'by-ts'),
    db.getAll('dailyNotes'),
    db.getAll('dailyQuests'),
    db.get('meta', 'pegResetAt') as Promise<Record<string, number> | undefined>,
    db.get('meta', 'progressResetAt') as Promise<number | undefined>,
    db.get('meta', 'deletedReviewLogIds') as Promise<string[] | undefined>,
    db.get('meta', 'gistDirtyFlags') as Promise<{ core?: boolean; media?: boolean } | undefined>,
    db.get('meta', 'gistSyncConfig') as Promise<GistSyncConfig | undefined>,
    db.get('meta', 'gistEtag') as Promise<string | null | undefined>,
  ]);

  const cards: Record<CardKey, StoredCardState> = {};
  for (const item of allCards) {
    cards[item.cardKey] = {
      ...item,
      card: normalizeFsrsCard(item.card),
    };
  }

  const overrides: Record<string, CorePegOverride> = {};
  for (const ov of allOverrides) {
    overrides[ov.num] = stripImageFromOverride(ov);
  }

  const mediaAssets: Record<string, MediaAssetRecord> = {};
  for (const asset of allMedia) {
    mediaAssets[asset.num] = asset;
  }

  const mediaIndex: Record<string, MediaIndexEntry> =
    savedMediaIndex && typeof savedMediaIndex === 'object' ? { ...savedMediaIndex } : {};

  // Reconcile mediaIndex with media store if any asset exists without an index entry
  for (const [num, asset] of Object.entries(mediaAssets)) {
    if (!mediaIndex[num]) {
      mediaIndex[num] = {
        hash: asset.hash || hashDataUrl(asset.dataUrl),
        updatedAt: asset.updatedAt,
      };
    }
  }

  const dailyNotes: Record<string, DailyStudyNote> = {};
  for (const note of allNotes) {
    dailyNotes[note.date] = note;
  }

  const dailyQuests: Record<string, DailyQuestCompletion> = {};
  for (const q of allQuests) {
    dailyQuests[q.key] = q;
  }

  const settings: UserSettings = {
    ...createDefaultSettings(),
    ...(savedSettings ?? {}),
    showCardActionButtons: Boolean(savedSettings?.showCardActionButtons ?? false),
  };

  const normalizedSyncPath = normalizeSyncPath(settings.icloudSyncPath);
  if (settings.icloudSyncPath !== normalizedSyncPath) {
    settings.icloudSyncPath = normalizedSyncPath;
    await db.put('meta', settings, 'settings');
  }

  const pegResetAt: Record<string, number> =
    savedPegResetAt && typeof savedPegResetAt === 'object' ? savedPegResetAt : {};

  const progressResetAt =
    typeof savedProgressResetAt === 'number' && Number.isFinite(savedProgressResetAt) && savedProgressResetAt > 0
      ? savedProgressResetAt
      : 0;

  const gistConfig: GistSyncConfig = {
    token: savedGistConfig?.token ?? '',
    gistId: savedGistConfig?.gistId ?? '',
    autoSync: savedGistConfig?.autoSync ?? true,
  };

  const gistEtag = typeof savedGistEtag === 'string' && savedGistEtag ? savedGistEtag : null;
  const deletedReviewLogIds = Array.isArray(savedDeletedReviewLogIds)
    ? savedDeletedReviewLogIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  const gistDirtyFlags = {
    core: Boolean(savedGistDirtyFlags?.core),
    media: Boolean(savedGistDirtyFlags?.media),
  };

  return {
    deviceId,
    cards,
    reviewLogs: allLogs,
    overrides,
    mediaAssets,
    mediaIndex,
    settings,
    lastSyncedAt: lastSyncedAt ?? null,
    pegsMarkdown: typeof pegsMarkdown === 'string' && pegsMarkdown.trim() ? pegsMarkdown : null,
    pegsMarkdownUpdatedAt: typeof pegsMarkdownUpdatedAt === 'number' ? pegsMarkdownUpdatedAt : 0,
    studySessions: allSessions,
    dailyNotes,
    dailyQuests,
    pegResetAt,
    progressResetAt,
    deletedReviewLogIds,
    gistDirtyFlags,
    gistConfig,
    gistEtag,
  };
}

export async function saveCardAndLog(cardState: StoredCardState, log: ReviewLogEvent): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['cards', 'reviewLogs'], 'readwrite');
  await Promise.all([tx.objectStore('cards').put(cardState), tx.objectStore('reviewLogs').put(log), tx.done]);
}

export async function saveReviewLogOnly(log: ReviewLogEvent): Promise<void> {
  const db = await getDb();
  await db.put('reviewLogs', log);
}

export async function revertCardAndLog(
  cardKey: CardKey,
  rebuiltCard: StoredCardState | null,
  removedLogId: string
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['cards', 'reviewLogs'], 'readwrite');
  await Promise.all([
    rebuiltCard
      ? tx.objectStore('cards').put(rebuiltCard)
      : tx.objectStore('cards').delete(cardKey),
    tx.objectStore('reviewLogs').delete(removedLogId),
    tx.done,
  ]);
}

export async function saveStudySession(session: StudySessionEvent): Promise<void> {
  const db = await getDb();
  await db.put('studySessions', session);
}

export async function saveDailyNote(note: DailyStudyNote): Promise<void> {
  const db = await getDb();
  await db.put('dailyNotes', note);
}

export async function saveDailyQuest(quest: DailyQuestCompletion): Promise<void> {
  const db = await getDb();
  await db.put('dailyQuests', quest);
}

export async function saveOverride(override: PegOverride | CorePegOverride): Promise<void> {
  const db = await getDb();
  await db.put('overrides', stripImageFromOverride(override));
}

export async function deleteOverride(num: string): Promise<void> {
  const db = await getDb();
  await db.delete('overrides', num);
}

export async function saveMediaAsset(asset: MediaAssetRecord): Promise<void> {
  const db = await getDb();
  const normalized: MediaAssetRecord = {
    ...asset,
    hash: asset.hash || hashDataUrl(asset.dataUrl),
  };
  await db.put('media', normalized);
}

export async function deleteMediaAsset(num: string): Promise<void> {
  const db = await getDb();
  await db.delete('media', num);
}

export async function saveMediaIndex(mediaIndex: Record<string, MediaIndexEntry>): Promise<void> {
  const db = await getDb();
  await db.put('meta', mediaIndex, 'mediaIndex');
}

export async function replaceMediaStore(
  mediaAssets: Record<string, MediaAssetRecord>,
  mediaIndex: Record<string, MediaIndexEntry>
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['media', 'meta'], 'readwrite');
  const mediaStore = tx.objectStore('media');
  const metaStore = tx.objectStore('meta');
  await mediaStore.clear();
  await Promise.all([
    ...Object.values(mediaAssets).map((asset) => mediaStore.put(asset)),
    metaStore.put(mediaIndex, 'mediaIndex'),
    tx.done,
  ]);
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  const db = await getDb();
  await db.put('meta', settings, 'settings');
}

export async function saveLastSyncedAt(ts: number): Promise<void> {
  const db = await getDb();
  await db.put('meta', ts, 'lastSyncedAt');
}

export async function savePegsMarkdown(content: string, updatedAt: number): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('meta', 'readwrite');
  await Promise.all([
    tx.store.put(content, 'pegsMarkdown'),
    tx.store.put(updatedAt, 'pegsMarkdownUpdatedAt'),
    tx.done,
  ]);
}

export async function savePegResetAt(pegResetAt: Record<string, number>): Promise<void> {
  const db = await getDb();
  await db.put('meta', pegResetAt, 'pegResetAt');
}

export async function saveProgressResetAt(ts: number): Promise<void> {
  const db = await getDb();
  await db.put('meta', ts, 'progressResetAt');
}

export async function saveDeletedReviewLogIds(ids: string[]): Promise<void> {
  const db = await getDb();
  await db.put('meta', ids, 'deletedReviewLogIds');
}

export async function saveGistDirtyFlags(flags: { core: boolean; media: boolean }): Promise<void> {
  const db = await getDb();
  await db.put('meta', flags, 'gistDirtyFlags');
}

export async function saveGistSyncConfig(config: GistSyncConfig): Promise<void> {
  const db = await getDb();
  await db.put('meta', config, 'gistSyncConfig');
}

export async function saveGistEtag(etag: string | null): Promise<void> {
  const db = await getDb();
  if (etag) {
    await db.put('meta', etag, 'gistEtag');
  } else {
    await db.delete('meta', 'gistEtag');
  }
}

export async function replaceCardsStore(cards: Record<CardKey, StoredCardState>): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('cards', 'readwrite');
  await tx.store.clear();
  await Promise.all([
    ...Object.values(cards).map((card) => tx.store.put(card)),
    tx.done,
  ]);
}

export async function saveLocalSnapshot(record: LocalSnapshotRecord): Promise<void> {
  const db = await getDb();
  const { core } = normalizeIncomingSyncBundle(record.bundle);
  const metaRecord = buildSnapshotMeta(record.id, record.kind, record.savedAt, core, record.reason);
  const payloadRecord: SnapshotPayloadRecord = {
    id: record.id,
    bundle: core,
  };

  const tx = db.transaction(['snapshotMeta', 'snapshotPayloads'], 'readwrite');
  const metaStore = tx.objectStore('snapshotMeta');
  const payloadStore = tx.objectStore('snapshotPayloads');

  await Promise.all([metaStore.put(metaRecord), payloadStore.put(payloadRecord)]);

  // Prune using ONLY lightweight `snapshotMeta` — never loads snapshot payloads!
  const allMetas = await metaStore.getAll();
  const toDelete = selectSnapshotIdsToPrune(allMetas);

  if (toDelete.length > 0) {
    await Promise.all(
      toDelete.flatMap((id) => [metaStore.delete(id), payloadStore.delete(id)])
    );
  }

  await tx.done;
}

function isQuotaExceededError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

/**
 * Saves lightweight GFS tiers (`daily`, `weekly`, `monthly`, plus 10-min throttled `recent`)
 * inside a single IndexedDB transaction and prunes expired snapshots using metadata only.
 */
export async function saveLocalGfsSnapshots(
  bundle: AnySyncBundle,
  savedAt: number = Date.now()
): Promise<void> {
  const db = await getDb();
  const { core } = normalizeIncomingSyncBundle(bundle);
  const date = new Date(savedAt);

  const writeOnce = async (skipRecent: boolean) => {
    const tx = db.transaction(['snapshotMeta', 'snapshotPayloads'], 'readwrite');
    const metaStore = tx.objectStore('snapshotMeta');
    const payloadStore = tx.objectStore('snapshotPayloads');

    const existingMetas = await metaStore.getAll();
    const newestRecent = existingMetas
      .filter((s) => s.kind === 'recent')
      .sort((a, b) => b.savedAt - a.savedAt)[0];

    const entries: Array<{ id: string; kind: BackupTierKind }> = [
      { id: `daily-${formatLocalDate(date)}`, kind: 'daily' },
      { id: `weekly-${formatLocalIsoWeek(date)}`, kind: 'weekly' },
      { id: `monthly-${formatLocalMonth(date)}`, kind: 'monthly' },
    ];

    const nextMetaSample = buildSnapshotMeta('probe', 'recent', savedAt, core);
    const sameStatsAsNewestRecent =
      newestRecent &&
      newestRecent.reviewLogsCount === nextMetaSample.reviewLogsCount &&
      newestRecent.overridesCount === nextMetaSample.overridesCount &&
      newestRecent.sessionsCount === nextMetaSample.sessionsCount &&
      newestRecent.dailyNotesCount === nextMetaSample.dailyNotesCount &&
      newestRecent.hasPegsMarkdown === nextMetaSample.hasPegsMarkdown;

    if (
      !skipRecent &&
      (!newestRecent ||
        (savedAt - newestRecent.savedAt >= LOCAL_RECENT_INTERVAL_MS && !sameStatsAsNewestRecent))
    ) {
      entries.push({ id: `recent-${savedAt}`, kind: 'recent' });
    }

    await Promise.all(
      entries.flatMap(({ id, kind }) => [
        metaStore.put(buildSnapshotMeta(id, kind, savedAt, core)),
        payloadStore.put({ id, bundle: core }),
      ])
    );

    const allMetas = await metaStore.getAll();
    const toDelete = selectSnapshotIdsToPrune(allMetas);
    if (toDelete.length > 0) {
      await Promise.all(
        toDelete.flatMap((id) => [metaStore.delete(id), payloadStore.delete(id)])
      );
    }

    await tx.done;
  };

  try {
    await writeOnce(false);
  } catch (err) {
    if (!isQuotaExceededError(err)) throw err;
    // Quota recovery: purge old recent/daily snapshots and retry without creating a new recent copy
    const tx = db.transaction(['snapshotMeta', 'snapshotPayloads'], 'readwrite');
    const metas = await tx.objectStore('snapshotMeta').getAll();
    const purgeIds = metas
      .filter((m) => m.kind === 'recent' || m.kind === 'daily')
      .sort((a, b) => a.savedAt - b.savedAt)
      .slice(0, Math.max(2, Math.ceil(metas.length / 2)))
      .map((m) => m.id);
    if (purgeIds.length > 0) {
      await Promise.all(
        purgeIds.flatMap((id) => [
          tx.objectStore('snapshotMeta').delete(id),
          tx.objectStore('snapshotPayloads').delete(id),
        ])
      );
    }
    await tx.done;
    await writeOnce(true);
  }
}

/**
 * Loads ONLY lightweight snapshot metadata (<5 KB) without touching any snapshot payloads.
 */
export async function loadLocalSnapshotMetas(): Promise<SnapshotMetaRecord[]> {
  const db = await getDb();
  const all = await db.getAll('snapshotMeta');
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function getLocalSnapshotPayload(id: string): Promise<SyncBundleV2 | undefined> {
  const db = await getDb();
  const rec = await db.get('snapshotPayloads', id);
  return rec?.bundle;
}

/** @deprecated Prefer `loadLocalSnapshotMetas` + `getLocalSnapshotPayload` to avoid loading blobs */
export async function loadLocalSnapshots(): Promise<LocalSnapshotRecord[]> {
  const db = await getDb();
  const [metas, payloads] = await Promise.all([
    db.getAll('snapshotMeta'),
    db.getAll('snapshotPayloads'),
  ]);
  const payloadMap = new Map(payloads.map((p) => [p.id, p.bundle]));
  const combined: LocalSnapshotRecord[] = [];
  for (const meta of metas) {
    const bundle = payloadMap.get(meta.id);
    if (bundle) {
      combined.push({
        id: meta.id,
        kind: meta.kind,
        savedAt: meta.savedAt,
        bundle,
      });
    }
  }
  return combined.sort((a, b) => b.savedAt - a.savedAt);
}

export async function getLocalSnapshot(id: string): Promise<LocalSnapshotRecord | undefined> {
  const db = await getDb();
  const [meta, payload] = await Promise.all([
    db.get('snapshotMeta', id),
    db.get('snapshotPayloads', id),
  ]);
  if (!meta || !payload) return undefined;
  return {
    id: meta.id,
    kind: meta.kind,
    savedAt: meta.savedAt,
    bundle: payload.bundle,
  };
}

export async function replaceAllAfterMerge(params: {
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, PegOverride | CorePegOverride>;
  mediaAssets?: Record<string, MediaAssetRecord>;
  mediaIndex?: Record<string, MediaIndexEntry>;
  settings: UserSettings;
  syncedAt: number;
  pegsMarkdown?: string;
  pegsMarkdownUpdatedAt?: number;
  studySessions?: StudySessionEvent[];
  dailyNotes?: Record<string, DailyStudyNote>;
  dailyQuests?: Record<string, DailyQuestCompletion>;
  pegResetAt?: Record<string, number>;
  progressResetAt?: number;
  deletedReviewLogIds?: string[];
  gistEtag?: string | null;
}): Promise<void> {
  const db = await getDb();
  const storeNames: Array<
    | 'cards'
    | 'reviewLogs'
    | 'overrides'
    | 'media'
    | 'meta'
    | 'studySessions'
    | 'dailyNotes'
    | 'dailyQuests'
  > = ['cards', 'reviewLogs', 'overrides', 'meta', 'studySessions', 'dailyNotes', 'dailyQuests'];
  if (params.mediaAssets !== undefined) {
    storeNames.push('media');
  }

  const tx = db.transaction(storeNames, 'readwrite');
  const cardStore = tx.objectStore('cards');
  const logStore = tx.objectStore('reviewLogs');
  const ovStore = tx.objectStore('overrides');
  const metaStore = tx.objectStore('meta');
  const sessionStore = tx.objectStore('studySessions');
  const noteStore = tx.objectStore('dailyNotes');
  const questStore = tx.objectStore('dailyQuests');

  const clearOps: Promise<unknown>[] = [
    cardStore.clear(),
    logStore.clear(),
    ovStore.clear(),
    sessionStore.clear(),
    noteStore.clear(),
    questStore.clear(),
  ];
  if (params.mediaAssets !== undefined) {
    clearOps.push(tx.objectStore('media').clear());
  }
  await Promise.all(clearOps);

  const putOps: Promise<unknown>[] = [
    ...Object.values(params.cards).map((card) => cardStore.put(card)),
    ...params.reviewLogs.map((log) => logStore.put(log)),
    ...Object.values(params.overrides).map((ov) => ovStore.put(stripImageFromOverride(ov))),
    ...(params.studySessions ?? []).map((session) => sessionStore.put(session)),
    ...Object.values(params.dailyNotes ?? {}).map((note) => noteStore.put(note)),
    ...Object.values(params.dailyQuests ?? {}).map((quest) => questStore.put(quest)),
    metaStore.put(params.settings, 'settings'),
    metaStore.put(params.syncedAt, 'lastSyncedAt'),
  ];

  if (params.mediaAssets !== undefined) {
    const mediaStore = tx.objectStore('media');
    for (const asset of Object.values(params.mediaAssets)) {
      putOps.push(mediaStore.put(asset));
    }
  }
  if (params.mediaIndex !== undefined) {
    putOps.push(metaStore.put(params.mediaIndex, 'mediaIndex'));
  }
  if (params.pegResetAt !== undefined) {
    putOps.push(metaStore.put(params.pegResetAt, 'pegResetAt'));
  }
  if (params.progressResetAt !== undefined) {
    putOps.push(metaStore.put(params.progressResetAt, 'progressResetAt'));
  }
  if (params.deletedReviewLogIds !== undefined) {
    putOps.push(metaStore.put(params.deletedReviewLogIds, 'deletedReviewLogIds'));
  }
  if (params.gistEtag !== undefined) {
    putOps.push(
      params.gistEtag ? metaStore.put(params.gistEtag, 'gistEtag') : metaStore.delete('gistEtag')
    );
  }
  if (typeof params.pegsMarkdown === 'string' && params.pegsMarkdown.trim()) {
    putOps.push(metaStore.put(params.pegsMarkdown, 'pegsMarkdown'));
    putOps.push(
      metaStore.put(params.pegsMarkdownUpdatedAt ?? params.syncedAt, 'pegsMarkdownUpdatedAt')
    );
  }

  await Promise.all([...putOps, tx.done]);
}

export async function clearAllProgress(progressResetAt?: number): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['cards', 'reviewLogs', 'studySessions', 'dailyQuests', 'meta'],
    'readwrite'
  );
  const ops: Promise<unknown>[] = [
    tx.objectStore('cards').clear(),
    tx.objectStore('reviewLogs').clear(),
    tx.objectStore('studySessions').clear(),
    tx.objectStore('dailyQuests').clear(),
    tx.objectStore('meta').put([], 'deletedReviewLogIds'),
  ];
  if (typeof progressResetAt === 'number' && Number.isFinite(progressResetAt) && progressResetAt > 0) {
    ops.push(tx.objectStore('meta').put(progressResetAt, 'progressResetAt'));
  }
  await Promise.all([...ops, tx.done]);
}
