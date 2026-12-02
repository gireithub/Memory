import { makeResetKey, replayLogsToCardStates } from './fsrsEngine';
import {
  detectChangedPegTracks,
  migrateLegacyWeakOverrides,
  parsePegsMarkdown,
} from './pegParser';
import type {
  BackupSnapshotMeta,
  CardKey,
  DailyQuestCompletion,
  DailyStudyNote,
  LocalSnapshotRecord,
  MergeSummary,
  PegOverride,
  ReviewLogEvent,
  StoredCardState,
  StudySessionEvent,
  SyncBundleV1,
  UserSettings,
} from '../types/peg';

export function buildSyncBundle(params: {
  deviceId: string;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, PegOverride>;
  settings: UserSettings;
  pegsMarkdown?: string | null;
  pegsMarkdownUpdatedAt?: number;
  studySessions?: StudySessionEvent[];
  dailyNotes?: Record<string, DailyStudyNote>;
  dailyQuests?: Record<string, DailyQuestCompletion>;
  pegResetAt?: Record<string, number>;
  exportedAt?: number;
}): SyncBundleV1 {
  const bundle: SyncBundleV1 = {
    version: 1,
    exportedAt: params.exportedAt ?? Date.now(),
    deviceId: params.deviceId,
    reviewLogs: [...params.reviewLogs].sort((a, b) => a.ts - b.ts),
    overrides: params.overrides,
    settings: params.settings,
  };
  if (typeof params.pegsMarkdown === 'string' && params.pegsMarkdown.trim()) {
    bundle.pegsMarkdown = params.pegsMarkdown;
    bundle.pegsMarkdownUpdatedAt = params.pegsMarkdownUpdatedAt ?? bundle.exportedAt;
  }
  if (params.studySessions && params.studySessions.length > 0) {
    bundle.studySessions = [...params.studySessions].sort((a, b) => a.ts - b.ts);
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
  return bundle;
}

export function isValidSyncBundle(data: unknown): data is SyncBundleV1 {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Partial<SyncBundleV1>;
  return (
    obj.version === 1 &&
    Array.isArray(obj.reviewLogs) &&
    typeof obj.overrides === 'object' &&
    obj.overrides !== null &&
    typeof obj.settings === 'object' &&
    obj.settings !== null
  );
}

export function snapshotRecordToMeta(rec: LocalSnapshotRecord): BackupSnapshotMeta {
  const b = rec.bundle;
  return {
    id: rec.id,
    source: 'browser-local',
    kind: rec.kind,
    filename: rec.id,
    savedAt: rec.savedAt,
    reviewLogsCount: b.reviewLogs.length,
    overridesCount: Object.keys(b.overrides).length,
    sessionsCount: Array.isArray(b.studySessions) ? b.studySessions.length : 0,
    dailyNotesCount: b.dailyNotes ? Object.keys(b.dailyNotes).length : 0,
    hasPegsMarkdown: Boolean(b.pegsMarkdown && b.pegsMarkdown.trim()),
  };
}

/**
 * Conflict-free merge between local state and an incoming SyncBundleV1:
 * - reviewLogs & studySessions: set union by unique event id, sorted chronologically.
 * - overrides & dailyNotes: per-key Last-Write-Wins by updatedAt.
 * - settings & pegsMarkdown: Last-Write-Wins by updatedAt.
 */
export function mergeSyncBundles(
  local: SyncBundleV1,
  incoming: SyncBundleV1
): {
  mergedBundle: SyncBundleV1;
  rebuiltCards: Record<CardKey, StoredCardState>;
  summary: MergeSummary;
} {
  const logMap = new Map<string, ReviewLogEvent>();
  for (const log of local.reviewLogs) {
    logMap.set(log.id, log);
  }

  let addedLogs = 0;
  for (const log of incoming.reviewLogs) {
    if (!logMap.has(log.id)) {
      logMap.set(log.id, log);
      addedLogs += 1;
    }
  }

  const mergedLogs = Array.from(logMap.values()).sort(
    (a, b) => a.ts - b.ts || a.id.localeCompare(b.id)
  );

  // Merge immutable study sessions (warmup & digit practice)
  const sessionMap = new Map<string, StudySessionEvent>();
  for (const s of local.studySessions ?? []) {
    sessionMap.set(s.id, s);
  }
  let addedSessions = 0;
  for (const s of incoming.studySessions ?? []) {
    if (!sessionMap.has(s.id)) {
      sessionMap.set(s.id, s);
      addedSessions += 1;
    }
  }
  const mergedSessions = Array.from(sessionMap.values()).sort(
    (a, b) => a.ts - b.ts || a.id.localeCompare(b.id)
  );

  // Merge overrides (LWW by updatedAt)
  const mergedOverrides: Record<string, PegOverride> = { ...local.overrides };
  let updatedOverrides = 0;
  for (const [num, inOv] of Object.entries(incoming.overrides)) {
    const localOv = mergedOverrides[num];
    if (!localOv || (inOv.updatedAt ?? 0) > (localOv.updatedAt ?? 0)) {
      mergedOverrides[num] = inOv;
      updatedOverrides += 1;
    }
  }

  // Merge daily study notes (LWW by updatedAt)
  const mergedDailyNotes: Record<string, DailyStudyNote> = { ...(local.dailyNotes ?? {}) };
  let updatedDailyNotes = 0;
  for (const [date, inNote] of Object.entries(incoming.dailyNotes ?? {})) {
    const localNote = mergedDailyNotes[date];
    if (!localNote || (inNote.updatedAt ?? 0) > (localNote.updatedAt ?? 0)) {
      mergedDailyNotes[date] = inNote;
      updatedDailyNotes += 1;
    }
  }

  // Merge daily quest completions (LWW by completedAt)
  const mergedDailyQuests: Record<string, DailyQuestCompletion> = { ...(local.dailyQuests ?? {}) };
  let updatedDailyQuests = 0;
  for (const [key, inQuest] of Object.entries(incoming.dailyQuests ?? {})) {
    const localQuest = mergedDailyQuests[key];
    if (!localQuest || (inQuest.completedAt ?? 0) > (localQuest.completedAt ?? 0)) {
      mergedDailyQuests[key] = inQuest;
      updatedDailyQuests += 1;
    }
  }

  const settingsUpdated = (incoming.settings.updatedAt ?? 0) > (local.settings.updatedAt ?? 0);
  const chosenSettings = settingsUpdated ? incoming.settings : local.settings;
  const mergedSettings: UserSettings = {
    ...local.settings,
    ...chosenSettings,
    autoSaveEnabled: chosenSettings.autoSaveEnabled ?? local.settings.autoSaveEnabled ?? true,
  };

  // Migrate any legacy global flaggedWeak overrides into per-track flaggedWeakTracks
  const migratedOvResult = migrateLegacyWeakOverrides(
    mergedOverrides,
    mergedLogs,
    mergedSettings.primaryTrack
  );
  const finalOverrides = migratedOvResult.overrides;

  // Merge per-peg reset timestamps (CRDT max-register)
  const mergedPegResetAt: Record<string, number> = { ...(local.pegResetAt ?? {}) };
  for (const [key, inTs] of Object.entries(incoming.pegResetAt ?? {})) {
    if (typeof inTs === 'number' && inTs > (mergedPegResetAt[key] ?? 0)) {
      mergedPegResetAt[key] = inTs;
    }
  }

  const hasLocalMd = Boolean(local.pegsMarkdown && local.pegsMarkdown.trim());
  const hasIncomingMd = Boolean(incoming.pegsMarkdown && incoming.pegsMarkdown.trim());
  const localMdTs = hasLocalMd ? (local.pegsMarkdownUpdatedAt ?? 0) : -1;
  const incomingMdTs = hasIncomingMd
    ? (incoming.pegsMarkdownUpdatedAt ?? incoming.exportedAt ?? 0)
    : -1;
  const pegsMarkdownUpdated =
    hasIncomingMd &&
    (!hasLocalMd ||
      (incomingMdTs > localMdTs && incoming.pegsMarkdown !== local.pegsMarkdown));

  // If newer markdown arrived with changed peg words, automatically record reset timestamps
  if (pegsMarkdownUpdated && hasLocalMd && local.pegsMarkdown && incoming.pegsMarkdown) {
    const prevPegs = parsePegsMarkdown(local.pegsMarkdown);
    const nextPegs = parsePegsMarkdown(incoming.pegsMarkdown);
    if (prevPegs.length > 0 && nextPegs.length > 0) {
      const changed = detectChangedPegTracks(prevPegs, nextPegs);
      const resetTs = Math.max(incomingMdTs, Date.now());
      for (const ch of changed) {
        for (const t of ch.tracks) {
          const rKey = makeResetKey(ch.num, t);
          if (resetTs > (mergedPegResetAt[rKey] ?? 0)) {
            mergedPegResetAt[rKey] = resetTs;
          }
        }
      }
    }
  }

  const rebuiltCards = replayLogsToCardStates(mergedLogs, mergedPegResetAt);

  const mergedPegsMarkdown = pegsMarkdownUpdated
    ? incoming.pegsMarkdown
    : hasLocalMd
      ? local.pegsMarkdown
      : undefined;
  const mergedPegsMarkdownUpdatedAt = pegsMarkdownUpdated
    ? incomingMdTs
    : hasLocalMd
      ? localMdTs
      : undefined;

  const mergedBundle: SyncBundleV1 = {
    version: 1,
    exportedAt: Date.now(),
    deviceId: local.deviceId,
    reviewLogs: mergedLogs,
    overrides: finalOverrides,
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
  };

  return {
    mergedBundle,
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
      rebuiltCards: Object.keys(rebuiltCards).length,
      sourceExportedAt: incoming.exportedAt,
    },
  };
}

export interface LocalBridgeStatus {
  available: boolean;
  icloudRootExists?: boolean;
  defaultSyncPath?: string;
  resolvedSyncPath?: string;
  syncFileExists?: boolean;
  syncFileMtimeMs?: number | null;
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
    const res = await fetch(`/api/local/status${qs}`);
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
  bundle: SyncBundleV1 | null;
  extraBundles?: Array<{ filename: string; bundle: SyncBundleV1; mtimeMs: number }>;
  mtimeMs?: number;
  resolvedPath?: string;
  latestBackup?: Omit<BackupSnapshotMeta, 'source'> | null;
}> {
  const qs = syncPath ? `?syncPath=${encodeURIComponent(syncPath)}` : '';
  const res = await fetch(`/api/local/icloud-sync${qs}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '读取 iCloud 同步文件失败');
  }
  return res.json();
}

export async function pushToMacICloud(
  bundle: SyncBundleV1,
  syncPath?: string,
  options?: { keepalive?: boolean; absorbedDuplicates?: string[] }
): Promise<{ ok: boolean; savedPath: string; mtimeMs: number }> {
  const payload = JSON.stringify({
    syncPath,
    bundle,
    absorbedDuplicates: options?.absorbedDuplicates,
  });
  const useKeepalive = Boolean(options?.keepalive && payload.length < 60_000);
  const res = await fetch('/api/local/icloud-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: useKeepalive,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '写入 iCloud 同步文件失败');
  }
  return res.json();
}

export async function fetchMacBackups(): Promise<BackupSnapshotMeta[]> {
  if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.PROD) {
    return [];
  }
  const res = await fetch('/api/local/backups');
  if (!res.ok) return [];
  const data = (await res.json()) as { backups?: Omit<BackupSnapshotMeta, 'source'>[] };
  return (data.backups ?? []).map((b) => ({ ...b, source: 'mac-file' as const }));
}

export async function restoreMacBackupFile(
  id: string,
  syncPath?: string
): Promise<{ ok: boolean; bundle: SyncBundleV1; mtimeMs: number; restoredFrom: string }> {
  const res = await fetch('/api/local/backups/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, syncPath }),
  });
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
  const res = await fetch('/api/local/pegs-md');
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || '读取本地 数字桩.md 失败');
  }
  return res.json();
}

export async function writePegsMdToProject(
  content: string
): Promise<{ ok: boolean; count: number; path: string; mtimeMs: number }> {
  const res = await fetch('/api/local/write-pegs-md', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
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
