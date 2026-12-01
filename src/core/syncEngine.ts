import { replayLogsToCardStates } from './fsrsEngine';
import type {
  CardKey,
  MergeSummary,
  PegOverride,
  ReviewLogEvent,
  StoredCardState,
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

/**
 * Conflict-free merge between local state and an incoming SyncBundleV1:
 * - reviewLogs: set union by unique event id, sorted chronologically, then deterministic FSRS replay.
 * - overrides: per-peg Last-Write-Wins by updatedAt.
 * - settings: Last-Write-Wins by updatedAt.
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

  const mergedOverrides: Record<string, PegOverride> = { ...local.overrides };
  let updatedOverrides = 0;

  for (const [num, inOv] of Object.entries(incoming.overrides)) {
    const localOv = mergedOverrides[num];
    if (!localOv || (inOv.updatedAt ?? 0) > (localOv.updatedAt ?? 0)) {
      mergedOverrides[num] = inOv;
      updatedOverrides += 1;
    }
  }

  const settingsUpdated = (incoming.settings.updatedAt ?? 0) > (local.settings.updatedAt ?? 0);
  const chosenSettings = settingsUpdated ? incoming.settings : local.settings;
  const mergedSettings: UserSettings = {
    ...local.settings,
    ...chosenSettings,
    autoSaveEnabled: chosenSettings.autoSaveEnabled ?? local.settings.autoSaveEnabled ?? true,
  };

  const rebuiltCards = replayLogsToCardStates(mergedLogs);

  const hasLocalMd = Boolean(local.pegsMarkdown && local.pegsMarkdown.trim());
  const hasIncomingMd = Boolean(incoming.pegsMarkdown && incoming.pegsMarkdown.trim());
  const localMdTs = hasLocalMd ? (local.pegsMarkdownUpdatedAt ?? 0) : -1;
  const incomingMdTs = hasIncomingMd ? (incoming.pegsMarkdownUpdatedAt ?? incoming.exportedAt ?? 0) : -1;
  const pegsMarkdownUpdated =
    hasIncomingMd &&
    (!hasLocalMd ||
      (incomingMdTs > localMdTs && incoming.pegsMarkdown !== local.pegsMarkdown));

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
    overrides: mergedOverrides,
    settings: mergedSettings,
    ...(mergedPegsMarkdown
      ? {
          pegsMarkdown: mergedPegsMarkdown,
          pegsMarkdownUpdatedAt: mergedPegsMarkdownUpdatedAt ?? Date.now(),
        }
      : {}),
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
      rebuiltCards: Object.keys(rebuiltCards).length,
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
  pegsMdExists?: boolean;
  pegsMdMtimeMs?: number | null;
  pathError?: string | null;
}

export async function checkLocalBridgeStatus(syncPath?: string): Promise<LocalBridgeStatus> {
  // Local bridge API only exists in Vite dev server; skip network probe in production PWA builds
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
  bundle: SyncBundleV1 | null;
  mtimeMs?: number;
  resolvedPath?: string;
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
  options?: { keepalive?: boolean }
): Promise<{ ok: boolean; savedPath: string; mtimeMs: number }> {
  const payload = JSON.stringify({ syncPath, bundle });
  // Browser fetch keepalive has a ~64KB body cap; only enable when safely below limit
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

export async function exportFileForDevice(filename: string, content: string, mimeType: string): Promise<'shared' | 'downloaded'> {
  const blob = new Blob([content], { type: mimeType });
  const file = new File([blob], filename, { type: mimeType });

  // On iOS Safari / PWA, Web Share API lets the user tap "Save to Files -> iCloud Drive" cleanly
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { files?: File[]; title?: string }) => Promise<void>;
  };

  if (typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: filename });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
      // Fall back to anchor download if share fails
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
