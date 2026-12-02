import type {
  AnySyncBundle,
  CorePegOverride,
  MediaAssetRecord,
  MediaIndexEntry,
  PegOverride,
  SyncBundleV1,
  SyncBundleV2,
  SyncMediaBundleV2,
} from '../types/peg';

export interface NormalizedSyncBundle {
  core: SyncBundleV2;
  extractedMedia: Record<string, MediaAssetRecord>;
  migratedFromV1: boolean;
}

export interface MediaDiffResult {
  /** Peg nums whose binary image must be fetched from remote */
  needPull: string[];
  /** Peg nums whose binary image must be pushed to remote */
  needPush: string[];
  /** Peg nums deleted on remote (newer tombstone) that should be removed locally */
  remoteDeleted: string[];
  /** Peg nums deleted locally (newer tombstone) that should be removed on remote */
  localDeleted: string[];
  /** True if remote media file needs to be fetched */
  hasPull: boolean;
  /** True if remote media file needs to be pushed/updated */
  hasPush: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Fast, deterministic 64-bit content hash for image data URLs (16 lowercase hex chars).
 * Returns empty string for empty input (matching deleted tombstones in MediaIndexEntry).
 */
export function hashDataUrl(dataUrl: string): string {
  if (!dataUrl) return '';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9 ^ 0x01000193;

  for (let i = 0; i < dataUrl.length; i += 1) {
    const ch = dataUrl.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ ((i & 0xff) + 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }

  // Mix length to further guard against prefix/suffix collisions
  h1 ^= dataUrl.length;
  h1 = Math.imul(h1, 0x01000193);
  h2 ^= dataUrl.length;
  h2 = Math.imul(h2, 0xc2b2ae35);

  // Final avalanche
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b);
  h1 ^= h1 >>> 13;
  h1 = Math.imul(h1, 0xc2b2ae35);
  h1 ^= h1 >>> 16;

  h2 ^= h2 >>> 16;
  h2 = Math.imul(h2, 0xc2b2ae35);
  h2 ^= h2 >>> 13;
  h2 = Math.imul(h2, 0x85ebca6b);
  h2 ^= h2 >>> 16;

  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function stripImageFromOverride(override: PegOverride | CorePegOverride): CorePegOverride {
  const copy = { ...override } as PegOverride;
  delete copy.imageDataUrl;
  return copy;
}

export function isValidMediaIndexEntry(data: unknown): data is MediaIndexEntry {
  if (!isRecord(data)) return false;
  if (typeof data.hash !== 'string') return false;
  if (typeof data.updatedAt !== 'number' || !Number.isFinite(data.updatedAt)) return false;
  if (data.deleted !== undefined && typeof data.deleted !== 'boolean') return false;
  return true;
}

export function isValidMediaAssetRecord(data: unknown): data is MediaAssetRecord {
  if (!isRecord(data)) return false;
  if (typeof data.num !== 'string' || data.num.length === 0) return false;
  if (typeof data.hash !== 'string') return false;
  if (typeof data.dataUrl !== 'string') return false;
  if (typeof data.updatedAt !== 'number' || !Number.isFinite(data.updatedAt)) return false;
  return true;
}

function hasValidOptionalCoreFields(data: Record<string, unknown>): boolean {
  if (data.pegsMarkdown !== undefined && typeof data.pegsMarkdown !== 'string') return false;
  if (
    data.pegsMarkdownUpdatedAt !== undefined &&
    (typeof data.pegsMarkdownUpdatedAt !== 'number' || !Number.isFinite(data.pegsMarkdownUpdatedAt))
  ) {
    return false;
  }
  if (data.studySessions !== undefined && !Array.isArray(data.studySessions)) return false;
  if (data.dailyNotes !== undefined && !isRecord(data.dailyNotes)) return false;
  if (data.dailyQuests !== undefined && !isRecord(data.dailyQuests)) return false;
  if (data.pegResetAt !== undefined && !isRecord(data.pegResetAt)) return false;
  return true;
}

export function isValidSyncBundleV1(data: unknown): data is SyncBundleV1 {
  if (!isRecord(data)) return false;
  if (data.version !== 1) return false;
  if (!Array.isArray(data.reviewLogs)) return false;
  if (!isRecord(data.overrides)) return false;
  if (!isRecord(data.settings)) return false;
  if (
    data.exportedAt !== undefined &&
    (typeof data.exportedAt !== 'number' || !Number.isFinite(data.exportedAt))
  ) {
    return false;
  }
  if (data.deviceId !== undefined && typeof data.deviceId !== 'string') return false;
  return hasValidOptionalCoreFields(data);
}

export function isValidSyncBundleV2(data: unknown): data is SyncBundleV2 {
  if (!isRecord(data)) return false;
  if (data.version !== 2) return false;
  if (typeof data.exportedAt !== 'number' || !Number.isFinite(data.exportedAt)) return false;
  if (typeof data.deviceId !== 'string') return false;
  if (!Array.isArray(data.reviewLogs)) return false;
  if (!isRecord(data.overrides)) return false;
  if (!isRecord(data.mediaIndex)) return false;
  if (!isRecord(data.settings)) return false;
  if (!hasValidOptionalCoreFields(data)) return false;

  if (
    data.progressResetAt !== undefined &&
    (typeof data.progressResetAt !== 'number' ||
      !Number.isFinite(data.progressResetAt) ||
      data.progressResetAt < 0)
  ) {
    return false;
  }

  for (const entry of Object.values(data.mediaIndex)) {
    if (!isValidMediaIndexEntry(entry)) return false;
  }

  if (data.embeddedMedia !== undefined) {
    if (!isRecord(data.embeddedMedia)) return false;
    for (const asset of Object.values(data.embeddedMedia)) {
      if (!isValidMediaAssetRecord(asset)) return false;
    }
  }

  return true;
}

export function isValidSyncBundle(data: unknown): data is AnySyncBundle {
  return isValidSyncBundleV2(data) || isValidSyncBundleV1(data);
}

export function isValidSyncMediaBundle(data: unknown): data is SyncMediaBundleV2 {
  if (!isRecord(data)) return false;
  if (data.version !== 2) return false;
  if (typeof data.updatedAt !== 'number' || !Number.isFinite(data.updatedAt)) return false;
  if (!isRecord(data.assets)) return false;
  for (const asset of Object.values(data.assets)) {
    if (!isValidMediaAssetRecord(asset)) return false;
  }
  return true;
}

export function createSyncMediaBundle(
  assets: Record<string, MediaAssetRecord>,
  updatedAt = Date.now()
): SyncMediaBundleV2 {
  const cloned: Record<string, MediaAssetRecord> = {};
  for (const [num, asset] of Object.entries(assets)) {
    if (!asset.dataUrl) continue;
    cloned[num] = {
      num: asset.num || num,
      hash: asset.hash || hashDataUrl(asset.dataUrl),
      dataUrl: asset.dataUrl,
      updatedAt: asset.updatedAt,
    };
  }
  return {
    version: 2,
    updatedAt,
    assets: cloned,
  };
}

/**
 * Losslessly normalizes an incoming V1 or V2 sync bundle into a pure lightweight SyncBundleV2
 * (no inline base64 in `overrides` or `embeddedMedia`) plus `extractedMedia`.
 */
export function normalizeIncomingSyncBundle(raw: unknown): NormalizedSyncBundle {
  if (!isValidSyncBundle(raw)) {
    throw new Error('无效的同步数据包格式');
  }

  const extractedMedia: Record<string, MediaAssetRecord> = {};
  const cleanOverrides: Record<string, CorePegOverride> = {};

  if (isValidSyncBundleV1(raw)) {
    const mediaIndex: Record<string, MediaIndexEntry> = {};
    const exportedAt =
      typeof raw.exportedAt === 'number' && Number.isFinite(raw.exportedAt)
        ? raw.exportedAt
        : Date.now();

    for (const [num, ov] of Object.entries(raw.overrides)) {
      if (!ov || typeof ov !== 'object') continue;
      cleanOverrides[num] = stripImageFromOverride(ov);

      if (typeof ov.imageDataUrl === 'string' && ov.imageDataUrl.trim().length > 0) {
        const hash = hashDataUrl(ov.imageDataUrl);
        const updatedAt =
          typeof ov.updatedAt === 'number' && Number.isFinite(ov.updatedAt)
            ? ov.updatedAt
            : exportedAt;
        mediaIndex[num] = { hash, updatedAt };
        extractedMedia[num] = {
          num,
          hash,
          dataUrl: ov.imageDataUrl,
          updatedAt,
        };
      }
    }

    const core: SyncBundleV2 = {
      version: 2,
      exportedAt,
      deviceId: typeof raw.deviceId === 'string' && raw.deviceId ? raw.deviceId : 'legacy-v1',
      reviewLogs: raw.reviewLogs,
      overrides: cleanOverrides,
      mediaIndex,
      settings: raw.settings,
      ...(raw.pegsMarkdown !== undefined ? { pegsMarkdown: raw.pegsMarkdown } : {}),
      ...(raw.pegsMarkdownUpdatedAt !== undefined
        ? { pegsMarkdownUpdatedAt: raw.pegsMarkdownUpdatedAt }
        : {}),
      ...(raw.studySessions !== undefined ? { studySessions: raw.studySessions } : {}),
      ...(raw.dailyNotes !== undefined ? { dailyNotes: raw.dailyNotes } : {}),
      ...(raw.dailyQuests !== undefined ? { dailyQuests: raw.dailyQuests } : {}),
      ...(raw.pegResetAt !== undefined ? { pegResetAt: raw.pegResetAt } : {}),
    };

    return {
      core,
      extractedMedia,
      migratedFromV1: true,
    };
  }

  // V2 bundle: defensively strip any stray imageDataUrl on overrides and separate embeddedMedia
  const mediaIndex: Record<string, MediaIndexEntry> = {};
  for (const [num, entry] of Object.entries(raw.mediaIndex)) {
    mediaIndex[num] = { ...entry };
  }

  for (const [num, ov] of Object.entries(raw.overrides)) {
    if (!ov || typeof ov !== 'object') continue;
    const maybeLegacy = ov as PegOverride;
    cleanOverrides[num] = stripImageFromOverride(maybeLegacy);

    if (typeof maybeLegacy.imageDataUrl === 'string' && maybeLegacy.imageDataUrl.trim().length > 0) {
      const hash = hashDataUrl(maybeLegacy.imageDataUrl);
      const updatedAt =
        typeof maybeLegacy.updatedAt === 'number' && Number.isFinite(maybeLegacy.updatedAt)
          ? maybeLegacy.updatedAt
          : raw.exportedAt;
      const existingIdx = mediaIndex[num];
      if (!existingIdx || updatedAt > existingIdx.updatedAt) {
        mediaIndex[num] = { hash, updatedAt };
        extractedMedia[num] = {
          num,
          hash,
          dataUrl: maybeLegacy.imageDataUrl,
          updatedAt,
        };
      }
    }
  }

  if (raw.embeddedMedia) {
    for (const [num, asset] of Object.entries(raw.embeddedMedia)) {
      if (!asset.dataUrl) continue;
      const hash = asset.hash || hashDataUrl(asset.dataUrl);
      const assetNum = asset.num || num;
      extractedMedia[assetNum] = {
        num: assetNum,
        hash,
        dataUrl: asset.dataUrl,
        updatedAt: asset.updatedAt,
      };
      const existingIdx = mediaIndex[assetNum];
      if (!existingIdx || asset.updatedAt > existingIdx.updatedAt) {
        mediaIndex[assetNum] = {
          hash,
          updatedAt: asset.updatedAt,
        };
      }
    }
  }

  const core: SyncBundleV2 = {
    version: 2,
    exportedAt: raw.exportedAt,
    deviceId: raw.deviceId,
    reviewLogs: raw.reviewLogs,
    overrides: cleanOverrides,
    mediaIndex,
    settings: raw.settings,
    ...(raw.pegsMarkdown !== undefined ? { pegsMarkdown: raw.pegsMarkdown } : {}),
    ...(raw.pegsMarkdownUpdatedAt !== undefined
      ? { pegsMarkdownUpdatedAt: raw.pegsMarkdownUpdatedAt }
      : {}),
    ...(raw.studySessions !== undefined ? { studySessions: raw.studySessions } : {}),
    ...(raw.dailyNotes !== undefined ? { dailyNotes: raw.dailyNotes } : {}),
    ...(raw.dailyQuests !== undefined ? { dailyQuests: raw.dailyQuests } : {}),
    ...(raw.pegResetAt !== undefined ? { pegResetAt: raw.pegResetAt } : {}),
    ...(typeof raw.progressResetAt === 'number' && raw.progressResetAt > 0
      ? { progressResetAt: raw.progressResetAt }
      : {}),
  };

  return {
    core,
    extractedMedia,
    migratedFromV1: false,
  };
}

/**
 * Computes exact peg-level media differences between local and remote media indices.
 * If both `hasPull` and `hasPush` are false, callers can completely skip media network/disk I/O.
 */
export function computeMediaDiff(
  localIndex: Record<string, MediaIndexEntry> = {},
  remoteIndex: Record<string, MediaIndexEntry> = {}
): MediaDiffResult {
  const allNums = new Set<string>([...Object.keys(localIndex), ...Object.keys(remoteIndex)]);
  const needPull: string[] = [];
  const needPush: string[] = [];
  const remoteDeleted: string[] = [];
  const localDeleted: string[] = [];

  for (const num of allNums) {
    const loc = localIndex[num];
    const rem = remoteIndex[num];

    if (!loc && rem) {
      if (!rem.deleted && rem.hash) {
        needPull.push(num);
      }
      continue;
    }

    if (loc && !rem) {
      if (!loc.deleted && loc.hash) {
        needPush.push(num);
      }
      continue;
    }

    if (!loc || !rem) continue;

    const locDel = Boolean(loc.deleted);
    const remDel = Boolean(rem.deleted);

    // Identical content/deleted state regardless of timestamp -> no binary transfer needed
    if (locDel === remDel && loc.hash === rem.hash) {
      continue;
    }

    if (rem.updatedAt > loc.updatedAt) {
      if (remDel) {
        if (!locDel) {
          remoteDeleted.push(num);
        }
      } else if (rem.hash && rem.hash !== loc.hash) {
        needPull.push(num);
      }
    } else {
      // Local wins when local.updatedAt >= remote.updatedAt (matches mergeSyncBundles LWW tie-break)
      if (locDel) {
        if (!remDel) {
          localDeleted.push(num);
        }
      } else if (loc.hash && (remDel || loc.hash !== rem.hash)) {
        needPush.push(num);
      }
    }
  }

  needPull.sort();
  needPush.sort();
  remoteDeleted.sort();
  localDeleted.sort();

  return {
    needPull,
    needPush,
    remoteDeleted,
    localDeleted,
    hasPull: needPull.length > 0,
    hasPush: needPush.length > 0 || localDeleted.length > 0,
  };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (typeof a === 'object' && typeof b === 'object') {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;

    const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
    const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
    if (keysA.length !== keysB.length) return false;

    for (const key of keysA) {
      if (!(key in objB) || objB[key] === undefined) return false;
      if (!deepEqual(objA[key], objB[key])) return false;
    }
    return true;
  }

  return false;
}

function overridesEqual(
  a: Record<string, CorePegOverride>,
  b: Record<string, CorePegOverride>
): boolean {
  const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
  const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    const ovA = a[key];
    const ovB = b[key];
    if (!ovB) return false;
    if (!deepEqual(stripImageFromOverride(ovA), stripImageFromOverride(ovB))) {
      return false;
    }
  }
  return true;
}

/**
 * Lightweight, key-order-independent structural equality check for two SyncBundleV2 core payloads.
 * Ignores transient transport fields (`exportedAt`, `deviceId`, `embeddedMedia`) and avoids JSON.stringify.
 */
export function coreBundlesEqual(a: SyncBundleV2, b: SyncBundleV2): boolean {
  if ((a.pegsMarkdown ?? '') !== (b.pegsMarkdown ?? '')) return false;
  if ((a.progressResetAt ?? 0) !== (b.progressResetAt ?? 0)) return false;

  if (a.reviewLogs.length !== b.reviewLogs.length) return false;
  for (let i = 0; i < a.reviewLogs.length; i += 1) {
    const la = a.reviewLogs[i];
    const lb = b.reviewLogs[i];
    if (
      la.id !== lb.id ||
      la.ts !== lb.ts ||
      la.rating !== lb.rating ||
      la.cardKey !== lb.cardKey ||
      la.responseMs !== lb.responseMs ||
      la.mode !== lb.mode ||
      Boolean(la.isRetry) !== Boolean(lb.isRetry) ||
      Boolean(la.isContextFeedback) !== Boolean(lb.isContextFeedback)
    ) {
      return false;
    }
  }

  const aSessions = a.studySessions ?? [];
  const bSessions = b.studySessions ?? [];
  if (aSessions.length !== bSessions.length) return false;
  for (let i = 0; i < aSessions.length; i += 1) {
    const sa = aSessions[i];
    const sb = bSessions[i];
    if (
      sa.id !== sb.id ||
      sa.ts !== sb.ts ||
      sa.mode !== sb.mode ||
      sa.track !== sb.track ||
      sa.durationMs !== sb.durationMs ||
      sa.totalItems !== sb.totalItems ||
      sa.correctItems !== sb.correctItems ||
      sa.detail !== sb.detail
    ) {
      return false;
    }
  }

  if (!overridesEqual(a.overrides, b.overrides)) return false;
  if (!deepEqual(a.mediaIndex ?? {}, b.mediaIndex ?? {})) return false;
  if (!deepEqual(a.dailyNotes ?? {}, b.dailyNotes ?? {})) return false;
  if (!deepEqual(a.dailyQuests ?? {}, b.dailyQuests ?? {})) return false;
  if (!deepEqual(a.pegResetAt ?? {}, b.pegResetAt ?? {})) return false;
  if (!deepEqual(a.settings, b.settings)) return false;

  return true;
}
