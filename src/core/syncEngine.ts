import { makeResetKey, replayLogsToCardStates } from './fsrsEngine';
import {
  detectChangedMarkdownPegNums,
  detectChangedPegTracks,
  hasMarkdownOverrideFields,
  mergePegsWithOverrides,
  migrateLegacyWeakOverrides,
  parsePegsMarkdown,
  stripMarkdownFieldsFromOverride,
} from './pegParser';
import { normalizeSyncPath } from './storage';
import {
  hashDataUrl,
  isValidSyncBundle,
  isValidSyncMediaBundle,
  normalizeIncomingSyncBundle,
  stripImageFromOverride,
} from './syncSchema';
import type {
  AnySyncBundle,
  BackupSnapshotMeta,
  CardKey,
  CorePegOverride,
  DailyQuestCompletion,
  DailyStudyNote,
  LocalSnapshotRecord,
  MediaAssetRecord,
  MediaIndexEntry,
  MergeSummary,
  PegOverride,
  ReviewLogEvent,
  SnapshotMetaRecord,
  StoredCardState,
  StudySessionEvent,
  SyncBundleV2,
  SyncMediaBundleV2,
  UserSettings,
} from '../types/peg';

export { isValidSyncBundle };

const DEFAULT_LOCAL_TIMEOUT_MS = 15_000;
const STATUS_LOCAL_TIMEOUT_MS = 5_000;
const MEDIA_LOCAL_TIMEOUT_MS = 20_000;

async function fetchLocalWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_LOCAL_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw new Error('本地桥接请求超时，请检查本地开发服务是否运行');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function buildSyncBundle(params: {
  deviceId: string;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, PegOverride | CorePegOverride>;
  mediaIndex?: Record<string, MediaIndexEntry>;
  settings: UserSettings;
  pegsMarkdown?: string | null;
  pegsMarkdownUpdatedAt?: number;
  studySessions?: StudySessionEvent[];
  dailyNotes?: Record<string, DailyStudyNote>;
  dailyQuests?: Record<string, DailyQuestCompletion>;
  pegResetAt?: Record<string, number>;
  progressResetAt?: number;
  deletedReviewLogIds?: string[];
  embeddedMedia?: Record<string, MediaAssetRecord>;
  exportedAt?: number;
}): SyncBundleV2 {
  const exportedAt = params.exportedAt ?? Date.now();
  const cleanOverrides: Record<string, CorePegOverride> = {};
  const mediaIndex: Record<string, MediaIndexEntry> = {};

  if (params.mediaIndex) {
    for (const [num, entry] of Object.entries(params.mediaIndex)) {
      mediaIndex[num] = { ...entry };
    }
  }

  for (const [num, ov] of Object.entries(params.overrides)) {
    const legacyOv = ov as PegOverride;
    cleanOverrides[num] = stripImageFromOverride(legacyOv);
    if (
      !mediaIndex[num] &&
      typeof legacyOv.imageDataUrl === 'string' &&
      legacyOv.imageDataUrl.trim().length > 0
    ) {
      mediaIndex[num] = {
        hash: hashDataUrl(legacyOv.imageDataUrl),
        updatedAt: legacyOv.updatedAt ?? exportedAt,
      };
    }
  }

  const bundle: SyncBundleV2 = {
    version: 2,
    exportedAt,
    deviceId: params.deviceId,
    reviewLogs: [...params.reviewLogs].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id)),
    overrides: cleanOverrides,
    mediaIndex,
    settings: params.settings,
  };

  if (typeof params.pegsMarkdown === 'string' && params.pegsMarkdown.trim()) {
    bundle.pegsMarkdown = params.pegsMarkdown;
    bundle.pegsMarkdownUpdatedAt = params.pegsMarkdownUpdatedAt ?? bundle.exportedAt;
  }
  if (params.studySessions && params.studySessions.length > 0) {
    bundle.studySessions = [...params.studySessions].sort(
      (a, b) => a.ts - b.ts || a.id.localeCompare(b.id)
    );
  }
  if (params.dailyNotes && Object.keys(params.dailyNotes).length > 0) {
    bundle.dailyNotes = params.dailyNotes;
  }
  if (params.dailyQuests && Object.keys(params.dailyQuests).length > 0) {
    bundle.dailyQuests = params.dailyQuests;
  }
  if (params.pegResetAt && Object.keys(params.pegResetAt).length > 0) {
    bundle.pegResetAt = { ...params.pegResetAt };
  }
  if (
    typeof params.progressResetAt === 'number' &&
    Number.isFinite(params.progressResetAt) &&
    params.progressResetAt > 0
  ) {
    bundle.progressResetAt = params.progressResetAt;
  }
  if (params.deletedReviewLogIds && params.deletedReviewLogIds.length > 0) {
    bundle.deletedReviewLogIds = Array.from(
      new Set(params.deletedReviewLogIds.filter((id) => typeof id === 'string' && id.length > 0))
    ).sort();
  }
  if (params.embeddedMedia && Object.keys(params.embeddedMedia).length > 0) {
    bundle.embeddedMedia = { ...params.embeddedMedia };
  }

  return bundle;
}

export function snapshotRecordToMeta(
  rec: LocalSnapshotRecord | SnapshotMetaRecord
): BackupSnapshotMeta {
  if ('bundle' in rec) {
    const b = rec.bundle;
    return {
      id: rec.id,
      source: 'browser-local',
      kind: rec.kind,
      ...(rec.reason ? { reason: rec.reason } : {}),
      filename: rec.id,
      savedAt: rec.savedAt,
      reviewLogsCount: b.reviewLogs.length,
      overridesCount: Object.keys(b.overrides).length,
      sessionsCount: Array.isArray(b.studySessions) ? b.studySessions.length : 0,
      dailyNotesCount: b.dailyNotes ? Object.keys(b.dailyNotes).length : 0,
      hasPegsMarkdown: Boolean(b.pegsMarkdown && b.pegsMarkdown.trim()),
    };
  }

  return {
    id: rec.id,
    source: 'browser-local',
    kind: rec.kind,
    ...(rec.reason ? { reason: rec.reason } : {}),
    filename: rec.id,
    savedAt: rec.savedAt,
    reviewLogsCount: rec.reviewLogsCount,
    overridesCount: rec.overridesCount,
    sessionsCount: rec.sessionsCount,
    dailyNotesCount: rec.dailyNotesCount,
    hasPegsMarkdown: rec.hasPegsMarkdown,
  };
}

/**
 * Merges local & incoming binary media assets against the final merged `mediaIndex`.
 * Retains ONLY active (non-deleted) assets whose hash matches `mergedMediaIndex[num].hash`,
 * automatically garbage-collecting deleted or overwritten images.
 */
export function mergeMediaAssets(
  localAssets: Record<string, MediaAssetRecord>,
  incomingAssets: Record<string, MediaAssetRecord>,
  mergedMediaIndex: Record<string, MediaIndexEntry>
): Record<string, MediaAssetRecord> {
  const result: Record<string, MediaAssetRecord> = {};

  for (const [num, entry] of Object.entries(mergedMediaIndex)) {
    if (entry.deleted || !entry.hash) continue;

    const loc = localAssets[num];
    const inc = incomingAssets[num];
    const locHash = loc ? loc.hash || hashDataUrl(loc.dataUrl) : '';
    const incHash = inc ? inc.hash || hashDataUrl(inc.dataUrl) : '';

    let chosen: MediaAssetRecord | undefined;
    if (loc && loc.dataUrl && locHash === entry.hash && inc && inc.dataUrl && incHash === entry.hash) {
      chosen = inc.updatedAt > loc.updatedAt ? inc : loc;
    } else if (inc && inc.dataUrl && incHash === entry.hash) {
      chosen = inc;
    } else if (loc && loc.dataUrl && locHash === entry.hash) {
      chosen = loc;
    }

    if (chosen) {
      result[num] = {
        num,
        hash: entry.hash,
        dataUrl: chosen.dataUrl,
        updatedAt: entry.updatedAt,
      };
    }
  }

  return result;
}

function mediaAssetsMapChanged(
  prev: Record<string, MediaAssetRecord>,
  next: Record<string, MediaAssetRecord>
): boolean {
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return true;
  for (const key of nextKeys) {
    const a = prev[key];
    const b = next[key];
    if (!a || !b) return true;
    if (a.hash !== b.hash || a.dataUrl !== b.dataUrl) return true;
  }
  return false;
}

/**
 * Conflict-free merge between local state and an incoming SyncBundle (V1 or V2):
 * - Transparently normalizes V1 or V2 inputs into V2.
 * - progressResetAt: CRDT max-register; filters out reviewLogs / studySessions / dailyQuests older than watermark.
 * - reviewLogs & studySessions: set union by unique event id, sorted chronologically.
 * - overrides, dailyNotes, dailyQuests, mediaIndex: per-key Last-Write-Wins by updatedAt/completedAt.
 * - mediaIndex supports deleted tombstones; mediaAssets only keeps active assets matching final mediaIndex.
 * - settings & pegsMarkdown: Last-Write-Wins by updatedAt.
 * - pegResetAt: CRDT max-register; also auto-resets changed peg words when newer markdown arrives.
 */
export function mergeSyncBundles(
  local: AnySyncBundle,
  incoming: AnySyncBundle,
  localMedia?: Record<string, MediaAssetRecord>,
  incomingMedia?: Record<string, MediaAssetRecord>
): {
  mergedBundle: SyncBundleV2;
  mergedMediaAssets: Record<string, MediaAssetRecord>;
  mediaChanged: boolean;
  rebuiltCards: Record<CardKey, StoredCardState>;
  summary: MergeSummary;
} {
  const normLocal = normalizeIncomingSyncBundle(local);
  const normIncoming = normalizeIncomingSyncBundle(incoming);

  const localCore = normLocal.core;
  const incomingCore = normIncoming.core;

  const effectiveLocalMedia: Record<string, MediaAssetRecord> = {
    ...normLocal.extractedMedia,
    ...(localMedia ?? {}),
  };
  const effectiveIncomingMedia: Record<string, MediaAssetRecord> = {
    ...normIncoming.extractedMedia,
    ...(incomingMedia ?? {}),
  };

  // Ensure any explicitly passed mediaAssets without an index entry are reflected in index
  // (never overwrite an existing entry such as a deleted tombstone!)
  const localMediaIndex: Record<string, MediaIndexEntry> = { ...localCore.mediaIndex };
  for (const [num, asset] of Object.entries(effectiveLocalMedia)) {
    if (!localMediaIndex[num] && asset.dataUrl) {
      localMediaIndex[num] = {
        hash: asset.hash || hashDataUrl(asset.dataUrl),
        updatedAt: asset.updatedAt,
      };
    }
  }
  const incomingMediaIndex: Record<string, MediaIndexEntry> = { ...incomingCore.mediaIndex };
  for (const [num, asset] of Object.entries(effectiveIncomingMedia)) {
    if (!incomingMediaIndex[num] && asset.dataUrl) {
      incomingMediaIndex[num] = {
        hash: asset.hash || hashDataUrl(asset.dataUrl),
        updatedAt: asset.updatedAt,
      };
    }
  }

  // Merge global progressResetAt watermark (CRDT max-register)
  const localProgressResetAt = localCore.progressResetAt ?? 0;
  const incomingProgressResetAt = incomingCore.progressResetAt ?? 0;
  const mergedProgressResetAt = Math.max(localProgressResetAt, incomingProgressResetAt);
  const progressResetUpdated = mergedProgressResetAt > localProgressResetAt;

  // Merge deletedReviewLogIds tombstones (set union) so undone reviews never resurrect across devices
  const deletedIdSet = new Set<string>();
  for (const id of localCore.deletedReviewLogIds ?? []) {
    if (id) deletedIdSet.add(id);
  }
  for (const id of incomingCore.deletedReviewLogIds ?? []) {
    if (id) deletedIdSet.add(id);
  }
  const mergedDeletedIds = Array.from(deletedIdSet).sort();

  // Merge review logs (set union by id, discarding deleted tombstones & anything older than mergedProgressResetAt)
  const logMap = new Map<string, ReviewLogEvent>();
  for (const log of localCore.reviewLogs) {
    if (deletedIdSet.has(log.id)) continue;
    if (mergedProgressResetAt === 0 || log.ts >= mergedProgressResetAt) {
      logMap.set(log.id, log);
    }
  }

  let addedLogs = 0;
  for (const log of incomingCore.reviewLogs) {
    if (deletedIdSet.has(log.id)) continue;
    if (mergedProgressResetAt > 0 && log.ts < mergedProgressResetAt) {
      continue;
    }
    if (!logMap.has(log.id)) {
      logMap.set(log.id, log);
      addedLogs += 1;
    }
  }

  const mergedLogs = Array.from(logMap.values()).sort(
    (a, b) => a.ts - b.ts || a.id.localeCompare(b.id)
  );

  // Merge immutable study sessions (warmup & digit practice), respecting mergedProgressResetAt
  const sessionMap = new Map<string, StudySessionEvent>();
  for (const s of localCore.studySessions ?? []) {
    if (mergedProgressResetAt === 0 || s.ts >= mergedProgressResetAt) {
      sessionMap.set(s.id, s);
    }
  }
  let addedSessions = 0;
  for (const s of incomingCore.studySessions ?? []) {
    if (mergedProgressResetAt > 0 && s.ts < mergedProgressResetAt) {
      continue;
    }
    if (!sessionMap.has(s.id)) {
      sessionMap.set(s.id, s);
      addedSessions += 1;
    }
  }
  const mergedSessions = Array.from(sessionMap.values()).sort(
    (a, b) => a.ts - b.ts || a.id.localeCompare(b.id)
  );

  // Merge overrides (LWW by updatedAt, strictly image-free)
  const mergedOverrides: Record<string, CorePegOverride> = {};
  for (const [num, ov] of Object.entries(localCore.overrides)) {
    mergedOverrides[num] = stripImageFromOverride(ov);
  }
  let updatedOverrides = 0;
  for (const [num, inOv] of Object.entries(incomingCore.overrides)) {
    const localOv = mergedOverrides[num];
    if (!localOv || (inOv.updatedAt ?? 0) > (localOv.updatedAt ?? 0)) {
      mergedOverrides[num] = stripImageFromOverride(inOv);
      updatedOverrides += 1;
    }
  }

  // Merge mediaIndex (LWW by updatedAt, supporting deleted: true tombstones)
  const mergedMediaIndex: Record<string, MediaIndexEntry> = {};
  for (const [num, entry] of Object.entries(localMediaIndex)) {
    mergedMediaIndex[num] = { ...entry };
  }
  let updatedMedia = 0;
  for (const [num, inEntry] of Object.entries(incomingMediaIndex)) {
    const locEntry = mergedMediaIndex[num];
    if (!locEntry) {
      mergedMediaIndex[num] = { ...inEntry };
      if (!inEntry.deleted) {
        updatedMedia += 1;
      }
    } else if ((inEntry.updatedAt ?? 0) > (locEntry.updatedAt ?? 0)) {
      const stateChanged =
        inEntry.hash !== locEntry.hash || Boolean(inEntry.deleted) !== Boolean(locEntry.deleted);
      mergedMediaIndex[num] = { ...inEntry };
      if (stateChanged) {
        updatedMedia += 1;
      }
    }
  }

  const mergedMediaAssets = mergeMediaAssets(
    effectiveLocalMedia,
    effectiveIncomingMedia,
    mergedMediaIndex
  );
  const mediaChanged =
    updatedMedia > 0 ||
    (normLocal.migratedFromV1 && Object.keys(mergedMediaAssets).length > 0) ||
    mediaAssetsMapChanged(effectiveLocalMedia, mergedMediaAssets);

  // Merge daily study notes (LWW by updatedAt; personal journal notes are kept across progress resets)
  const mergedDailyNotes: Record<string, DailyStudyNote> = { ...(localCore.dailyNotes ?? {}) };
  let updatedDailyNotes = 0;
  for (const [date, inNote] of Object.entries(incomingCore.dailyNotes ?? {})) {
    const localNote = mergedDailyNotes[date];
    if (!localNote || (inNote.updatedAt ?? 0) > (localNote.updatedAt ?? 0)) {
      mergedDailyNotes[date] = inNote;
      updatedDailyNotes += 1;
    }
  }

  // Merge daily quest completions (LWW by completedAt), respecting mergedProgressResetAt
  const mergedDailyQuests: Record<string, DailyQuestCompletion> = {};
  for (const [key, q] of Object.entries(localCore.dailyQuests ?? {})) {
    if (mergedProgressResetAt === 0 || (q.completedAt ?? 0) >= mergedProgressResetAt) {
      mergedDailyQuests[key] = q;
    }
  }
  let updatedDailyQuests = 0;
  for (const [key, inQuest] of Object.entries(incomingCore.dailyQuests ?? {})) {
    if (mergedProgressResetAt > 0 && (inQuest.completedAt ?? 0) < mergedProgressResetAt) {
      continue;
    }
    const localQuest = mergedDailyQuests[key];
    if (!localQuest || (inQuest.completedAt ?? 0) > (localQuest.completedAt ?? 0)) {
      mergedDailyQuests[key] = inQuest;
      updatedDailyQuests += 1;
    }
  }

  const localSettingsTs = localCore.settings.updatedAt ?? 0;
  const incomingSettingsTs = incomingCore.settings.updatedAt ?? 0;
  // Deterministic tie-break when both devices still have untouched default settings (updatedAt === 0)
  // so differing installation planStartDates converge instead of ping-ponging across syncs.
  const defaultPlanTieIncomingWins =
    localSettingsTs === 0 &&
    incomingSettingsTs === 0 &&
    Boolean(incomingCore.settings.planStartDate) &&
    Boolean(localCore.settings.planStartDate) &&
    incomingCore.settings.planStartDate < localCore.settings.planStartDate;
  const settingsUpdated = incomingSettingsTs > localSettingsTs || defaultPlanTieIncomingWins;
  const chosenSettings = settingsUpdated ? incomingCore.settings : localCore.settings;
  const mergedSettings: UserSettings = {
    ...localCore.settings,
    ...chosenSettings,
    icloudSyncPath: normalizeSyncPath(
      chosenSettings.icloudSyncPath ?? localCore.settings.icloudSyncPath
    ),
    autoSaveEnabled: chosenSettings.autoSaveEnabled ?? localCore.settings.autoSaveEnabled ?? true,
    showCardActionButtons:
      chosenSettings.showCardActionButtons ?? localCore.settings.showCardActionButtons ?? false,
  };

  // Migrate any legacy global flaggedWeak overrides into per-track flaggedWeakTracks
  const migratedOvResult = migrateLegacyWeakOverrides(
    mergedOverrides,
    mergedLogs,
    mergedSettings.primaryTrack
  );
  const finalOverrides: Record<string, CorePegOverride> = {};
  for (const [num, ov] of Object.entries(migratedOvResult.overrides)) {
    finalOverrides[num] = stripImageFromOverride(ov);
  }

  // Merge per-peg reset timestamps (CRDT max-register)
  const mergedPegResetAt: Record<string, number> = { ...(localCore.pegResetAt ?? {}) };
  for (const [key, inTs] of Object.entries(incomingCore.pegResetAt ?? {})) {
    if (typeof inTs === 'number' && inTs > (mergedPegResetAt[key] ?? 0)) {
      mergedPegResetAt[key] = inTs;
    }
  }

  const hasLocalMd = Boolean(localCore.pegsMarkdown && localCore.pegsMarkdown.trim());
  const hasIncomingMd = Boolean(incomingCore.pegsMarkdown && incomingCore.pegsMarkdown.trim());
  const localMdTs = hasLocalMd ? (localCore.pegsMarkdownUpdatedAt ?? 0) : -1;
  const incomingMdTs = hasIncomingMd
    ? (incomingCore.pegsMarkdownUpdatedAt ?? incomingCore.exportedAt ?? 0)
    : -1;
  const pegsMarkdownUpdated =
    hasIncomingMd &&
    (!hasLocalMd ||
      (incomingMdTs > localMdTs && incomingCore.pegsMarkdown !== localCore.pegsMarkdown));

  const mergedPegsMarkdown = pegsMarkdownUpdated
    ? incomingCore.pegsMarkdown
    : hasLocalMd
      ? localCore.pegsMarkdown
      : undefined;
  const mergedPegsMarkdownUpdatedAt = pegsMarkdownUpdated
    ? incomingMdTs
    : hasLocalMd
      ? localMdTs
      : undefined;

  // Commutative conflict resolution between a newer pegsMarkdown edit and an older word override:
  // If one side has strictly newer markdown that changed peg X, and finalOverrides[X] still holds
  // word fields with an older timestamp (< winnerMdTs), clear those stale word fields so the newer
  // markdown edit wins deterministically in both merge directions (A+B == B+A).
  if (
    hasLocalMd &&
    hasIncomingMd &&
    localCore.pegsMarkdown &&
    incomingCore.pegsMarkdown &&
    localCore.pegsMarkdown !== incomingCore.pegsMarkdown &&
    localMdTs !== incomingMdTs
  ) {
    const incomingIsNewer = incomingMdTs > localMdTs;
    const winnerMd = incomingIsNewer ? incomingCore.pegsMarkdown : localCore.pegsMarkdown;
    const loserMd = incomingIsNewer ? localCore.pegsMarkdown : incomingCore.pegsMarkdown;
    const winnerTs = incomingIsNewer ? incomingMdTs : localMdTs;

    const loserPegs = parsePegsMarkdown(loserMd);
    const winnerPegs = parsePegsMarkdown(winnerMd);
    if (loserPegs.length > 0 && winnerPegs.length > 0) {
      const winnerChangedNums = detectChangedMarkdownPegNums(loserPegs, winnerPegs);
      for (const num of winnerChangedNums) {
        const ov = finalOverrides[num];
        if (ov && hasMarkdownOverrideFields(ov) && (ov.updatedAt ?? 0) < winnerTs) {
          finalOverrides[num] = stripMarkdownFieldsFromOverride(ov, winnerTs);
        }
      }
    }
  }

  // If newer markdown arrived, compare EFFECTIVE merged pegs (base + overrides) before vs after
  // so round-tripping an absorbed override back to the originating device never triggers a
  // spurious progress reset, while genuine word changes still reset affected tracks cleanly.
  if (
    pegsMarkdownUpdated &&
    hasLocalMd &&
    localCore.pegsMarkdown &&
    mergedPegsMarkdown
  ) {
    const prevBase = parsePegsMarkdown(localCore.pegsMarkdown);
    const nextBase = parsePegsMarkdown(mergedPegsMarkdown);
    if (prevBase.length > 0 && nextBase.length > 0) {
      const prevEffective = mergePegsWithOverrides(prevBase, localCore.overrides);
      const nextEffective = mergePegsWithOverrides(nextBase, finalOverrides);
      const changed = detectChangedPegTracks(prevEffective, nextEffective);
      for (const ch of changed) {
        for (const t of ch.tracks) {
          const rKey = makeResetKey(ch.num, t);
          // Preserve an existing reset timestamp recorded by the editing device (>= incomingMdTs)
          // and use deterministic incomingMdTs (never Date.now()) so post-edit reviews aren't wiped.
          if ((mergedPegResetAt[rKey] ?? 0) < incomingMdTs) {
            mergedPegResetAt[rKey] = incomingMdTs;
          }
        }
      }
    }
  }

  // mergedLogs is already filtered >= mergedProgressResetAt, ensuring type & runtime safety
  const rebuiltCards = replayLogsToCardStates(
    mergedLogs,
    mergedPegResetAt,
    0,
    mergedSettings.targetRetention
  );

  const mergedBundle: SyncBundleV2 = {
    version: 2,
    exportedAt: Date.now(),
    deviceId: localCore.deviceId,
    reviewLogs: mergedLogs,
    overrides: finalOverrides,
    mediaIndex: mergedMediaIndex,
    settings: mergedSettings,
    ...(mergedPegsMarkdown
      ? {
          pegsMarkdown: mergedPegsMarkdown,
          pegsMarkdownUpdatedAt: mergedPegsMarkdownUpdatedAt ?? Date.now(),
        }
      : {}),
    ...(mergedSessions.length > 0 ? { studySessions: mergedSessions } : {}),
    ...(Object.keys(mergedDailyNotes).length > 0 ? { dailyNotes: mergedDailyNotes } : {}),
    ...(Object.keys(mergedDailyQuests).length > 0 ? { dailyQuests: mergedDailyQuests } : {}),
    ...(Object.keys(mergedPegResetAt).length > 0 ? { pegResetAt: mergedPegResetAt } : {}),
    ...(mergedProgressResetAt > 0 ? { progressResetAt: mergedProgressResetAt } : {}),
    ...(mergedDeletedIds.length > 0 ? { deletedReviewLogIds: mergedDeletedIds } : {}),
  };

  return {
    mergedBundle,
    mergedMediaAssets,
    mediaChanged,
    rebuiltCards,
    summary: {
      addedLogs,
      totalLogs: mergedLogs.length,
      updatedOverrides,
      settingsUpdated,
      pegsMarkdownUpdated,
      addedSessions,
      updatedDailyNotes,
      updatedDailyQuests,
      updatedMedia,
      progressResetUpdated,
      rebuiltCards: Object.keys(rebuiltCards).length,
      sourceExportedAt: incomingCore.exportedAt,
    },
  };
}

export interface LocalBridgeStatus {
  available: boolean;
  icloudRootExists?: boolean;
  defaultSyncPath?: string;
  resolvedSyncPath?: string;
  resolvedMediaPath?: string;
  syncFileExists?: boolean;
  syncFileMtimeMs?: number | null;
  mediaFileExists?: boolean;
  mediaFileMtimeMs?: number | null;
  duplicateSyncCount?: number;
  pegsMdExists?: boolean;
  pegsMdMtimeMs?: number | null;
  backupsDir?: string;
  pathError?: string | null;
}

export async function checkLocalBridgeStatus(syncPath?: string): Promise<LocalBridgeStatus> {
  if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.PROD) {
    return { available: false };
  }
  try {
    const qs = syncPath ? `?syncPath=${encodeURIComponent(syncPath)}` : '';
    const res = await fetchLocalWithTimeout(`/api/local/status${qs}`, {}, STATUS_LOCAL_TIMEOUT_MS);
    if (!res.ok) return { available: false };
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { available: false };
    return (await res.json()) as LocalBridgeStatus;
  } catch {
    return { available: false };
  }
}

export async function pullFromMacICloud(syncPath?: string): Promise<{
  exists: boolean;
  corrupted?: boolean;
  error?: string;
  bundle: AnySyncBundle | null;
  extraBundles?: Array<{ filename: string; bundle: AnySyncBundle; mtimeMs: number }>;
  mtimeMs?: number;
  resolvedPath?: string;
  latestBackup?: Omit<BackupSnapshotMeta, 'source'> | null;
}> {
  const qs = syncPath ? `?syncPath=${encodeURIComponent(syncPath)}` : '';
  const res = await fetchLocalWithTimeout(
    `/api/local/icloud-sync${qs}`,
    { cache: 'no-store' },
    DEFAULT_LOCAL_TIMEOUT_MS
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '读取本地同步文件失败');
  }
  return res.json();
}

export async function pushToMacICloud(
  bundle: AnySyncBundle,
  syncPath?: string,
  options?: { keepalive?: boolean; absorbedDuplicates?: string[]; mode?: 'normal' | 'beacon' }
): Promise<{ ok: boolean; savedPath: string; mtimeMs: number }> {
  const payload = JSON.stringify({
    syncPath,
    bundle,
    absorbedDuplicates: options?.absorbedDuplicates,
    ...(options?.mode ? { mode: options.mode } : {}),
  });
  const useKeepalive = Boolean(options?.keepalive && payload.length < 60_000);
  const res = await fetchLocalWithTimeout(
    '/api/local/icloud-sync',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: useKeepalive,
    },
    DEFAULT_LOCAL_TIMEOUT_MS
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '写入本地同步文件失败');
  }
  return res.json();
}

/** Aliases matching the refactored SyncCoordinator naming */
export const pullFromMacLocal = pullFromMacICloud;
export const pushToMacLocal = pushToMacICloud;

export async function pullMacMedia(syncPath?: string): Promise<{
  exists: boolean;
  bundle: SyncMediaBundleV2 | null;
  mtimeMs?: number;
}> {
  const qs = syncPath ? `?syncPath=${encodeURIComponent(syncPath)}` : '';
  const res = await fetchLocalWithTimeout(
    `/api/local/icloud-media${qs}`,
    { cache: 'no-store' },
    MEDIA_LOCAL_TIMEOUT_MS
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '读取本地配图同步文件失败');
  }
  const data = (await res.json()) as {
    exists: boolean;
    bundle: unknown;
    mtimeMs?: number;
  };
  if (!data.exists || !data.bundle) {
    return { exists: false, bundle: null, mtimeMs: data.mtimeMs };
  }
  if (!isValidSyncMediaBundle(data.bundle)) {
    throw new Error('本地配图同步文件格式无效');
  }
  return {
    exists: true,
    bundle: data.bundle,
    mtimeMs: data.mtimeMs,
  };
}

export async function pushMacMedia(
  bundle: SyncMediaBundleV2,
  syncPath?: string
): Promise<{ ok: boolean; savedPath: string; mtimeMs: number }> {
  const res = await fetchLocalWithTimeout(
    '/api/local/icloud-media',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncPath, bundle }),
    },
    MEDIA_LOCAL_TIMEOUT_MS
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '写入本地配图同步文件失败');
  }
  return res.json();
}

/**
 * Lightweight fire-and-forget keepalive flush for `pagehide` / `visibilitychange (hidden)`.
 * Strips `embeddedMedia` and sends `mode: 'beacon'` so the Mac bridge writes atomically without redundant scans.
 */
export async function sendMacKeepaliveFlush(
  bundle: SyncBundleV2,
  syncPath?: string,
  expectedMtimeMs?: number | null
): Promise<boolean> {
  try {
    const coreOnly: SyncBundleV2 = { ...bundle };
    delete coreOnly.embeddedMedia;
    const payload = JSON.stringify({
      syncPath,
      bundle: coreOnly,
      mode: 'beacon' as const,
      ...(typeof expectedMtimeMs === 'number' && Number.isFinite(expectedMtimeMs)
        ? { expectedMtimeMs }
        : {}),
    });
    const byteLength = new TextEncoder().encode(payload).length;
    if (byteLength >= 60_000) {
      return false;
    }
    const res = await fetch('/api/local/icloud-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchMacBackups(): Promise<BackupSnapshotMeta[]> {
  if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.PROD) {
    return [];
  }
  try {
    const res = await fetchLocalWithTimeout('/api/local/backups', {}, DEFAULT_LOCAL_TIMEOUT_MS);
    if (!res.ok) return [];
    const data = (await res.json()) as { backups?: Omit<BackupSnapshotMeta, 'source'>[] };
    return (data.backups ?? []).map((b) => ({ ...b, source: 'mac-file' as const }));
  } catch {
    return [];
  }
}

export async function createMacManualBackup(
  bundle: SyncBundleV2,
  syncPath?: string
): Promise<{ ok: boolean; backup: BackupSnapshotMeta | null }> {
  const res = await fetchLocalWithTimeout(
    '/api/local/backups/manual',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncPath, bundle }),
    },
    DEFAULT_LOCAL_TIMEOUT_MS
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '创建 Mac 手动备份失败');
  }
  const data = (await res.json()) as {
    ok: boolean;
    backup?: Omit<BackupSnapshotMeta, 'source'> | null;
  };
  return {
    ok: data.ok,
    backup: data.backup ? { ...data.backup, source: 'mac-file' } : null,
  };
}

export async function restoreMacBackupFile(
  id: string,
  syncPath?: string
): Promise<{ ok: boolean; bundle: AnySyncBundle; mtimeMs: number; restoredFrom: string }> {
  const res = await fetchLocalWithTimeout(
    '/api/local/backups/restore',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, syncPath }),
    },
    DEFAULT_LOCAL_TIMEOUT_MS
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '从备份文件恢复失败');
  }
  return res.json();
}

export async function fetchPegsMdFromProject(): Promise<{
  exists: boolean;
  content: string | null;
  mtimeMs: number | null;
  path?: string;
}> {
  const res = await fetchLocalWithTimeout(
    '/api/local/pegs-md',
    { cache: 'no-store' },
    DEFAULT_LOCAL_TIMEOUT_MS
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '读取本地 数字桩.md 失败');
  }
  return res.json();
}

export async function writePegsMdToProject(
  content: string
): Promise<{ ok: boolean; count: number; path: string; mtimeMs: number }> {
  const res = await fetchLocalWithTimeout(
    '/api/local/write-pegs-md',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    },
    DEFAULT_LOCAL_TIMEOUT_MS
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '写回 数字桩.md 失败');
  }
  return res.json();
}

export async function exportFileForDevice(
  filename: string,
  content: string,
  mimeType: string
): Promise<'shared' | 'downloaded'> {
  const blob = new Blob([content], { type: mimeType });
  const file = new File([blob], filename, { type: mimeType });

  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { files?: File[]; title?: string }) => Promise<void>;
  };

  if (
    typeof nav.share === 'function' &&
    typeof nav.canShare === 'function' &&
    nav.canShare({ files: [file] })
  ) {
    try {
      // Omit `title` so iOS Share Sheet "Save to Files" does not create an extra "文本.txt" file
      await nav.share({ files: [file] });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
