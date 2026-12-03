import { create } from 'zustand';
import {
  absorbOverridesIntoMarkdown,
  detectChangedMarkdownPegNums,
  detectChangedPegTracks,
  didMarkdownFieldsChange,
  formatPegNumList,
  mergePegsWithOverrides,
  parsePegsMarkdown,
  reconcileDiskMarkdownWithOverrides,
  resolveWeakTracks,
  serializePegsMarkdown,
} from '../core/pegParser';
import {
  deleteMediaAsset,
  saveMediaAsset,
  saveMediaIndex,
  saveOverride,
  savePegsMarkdown,
} from '../core/storage';
import { exportFileForDevice, writePegsMdToProject } from '../core/syncEngine';
import { hashDataUrl, stripImageFromOverride } from '../core/syncSchema';
import { syncCoordinator } from '../services/syncCoordinator';
import type {
  CorePegOverride,
  MediaAssetRecord,
  MediaIndexEntry,
  MergedPeg,
  PegItem,
  PegOverride,
  Track,
} from '../types/peg';
import { useProgressStore } from './useProgressStore';
import { useSyncStore } from './useSyncStore';
import { useUiStore } from './useUiStore';

const TRACK_LABELS_MAP: Record<Track, string> = {
  zh: '中文数字桩',
  en: 'Major System 英文',
  both: '双语联合',
};

export function cleanCoreOverride(ov: PegOverride | CorePegOverride): CorePegOverride {
  const base = stripImageFromOverride(ov);
  const cleaned: CorePegOverride = { num: base.num, updatedAt: base.updatedAt };
  if (base.zhWord !== undefined) cleaned.zhWord = base.zhWord;
  if (base.zhHint !== undefined) cleaned.zhHint = base.zhHint;
  if (base.enWord !== undefined) cleaned.enWord = base.enWord;
  if (base.enMeaning !== undefined) cleaned.enMeaning = base.enMeaning;
  if (base.enKK !== undefined) cleaned.enKK = base.enKK;
  if (base.enCode !== undefined) cleaned.enCode = base.enCode;
  if (base.personalNote !== undefined && base.personalNote !== '') {
    cleaned.personalNote = base.personalNote;
  }
  if (base.flaggedWeakTracks !== undefined) {
    const wt: Partial<Record<Track, boolean>> = {};
    if (base.flaggedWeakTracks.zh) wt.zh = true;
    if (base.flaggedWeakTracks.en) wt.en = true;
    if (base.flaggedWeakTracks.both) wt.both = true;
    cleaned.flaggedWeakTracks = wt;
  } else if (base.flaggedWeak !== undefined) {
    cleaned.flaggedWeak = base.flaggedWeak;
  }
  return cleaned;
}

function computeDerivedPegs(
  basePegs: PegItem[],
  overrides: Record<string, CorePegOverride>,
  mediaAssets: Record<string, MediaAssetRecord>,
  diskBasePegs: PegItem[]
): {
  pegs: MergedPeg[];
  pegMap: Map<string, MergedPeg>;
  hasPegLibrary: boolean;
  pendingMdWriteNums: string[];
} {
  const merged = mergePegsWithOverrides(basePegs, overrides);
  const pegs: MergedPeg[] = merged.map((peg) => {
    const media = mediaAssets[peg.num];
    return media?.dataUrl ? { ...peg, imageDataUrl: media.dataUrl } : peg;
  });
  const pegMap = new Map(pegs.map((p) => [p.num, p]));
  const pendingMdWriteNums =
    diskBasePegs.length > 0 && pegs.length > 0
      ? detectChangedMarkdownPegNums(diskBasePegs, pegs)
      : [];
  return {
    pegs,
    pegMap,
    hasPegLibrary: basePegs.length > 0,
    pendingMdWriteNums,
  };
}

export interface PegStoreState {
  rawMarkdown: string;
  pegsMarkdownUpdatedAt: number;
  diskMarkdown: string | null;
  diskBasePegs: PegItem[];
  basePegs: PegItem[];
  overrides: Record<string, CorePegOverride>;
  mediaAssets: Record<string, MediaAssetRecord>;
  mediaIndex: Record<string, MediaIndexEntry>;
  pegs: MergedPeg[];
  pegMap: Map<string, MergedPeg>;
  hasPegLibrary: boolean;
  pendingMdWriteNums: string[];
  hydrate: (data: {
    rawMarkdown: string;
    pegsMarkdownUpdatedAt: number;
    overrides: Record<string, CorePegOverride>;
    mediaAssets: Record<string, MediaAssetRecord>;
    mediaIndex: Record<string, MediaIndexEntry>;
    diskMarkdown?: string | null;
  }) => void;
  setDiskMarkdown: (diskMarkdown: string | null) => void;
  setOverrides: (overrides: Record<string, CorePegOverride>) => void;
  savePegOverride: (
    num: string,
    patch: Partial<Omit<PegOverride, 'num' | 'updatedAt'>>
  ) => Promise<void>;
  resetPegOverride: (num: string) => Promise<void>;
  flagPegsWeak: (nums: string[], track: Track) => Promise<void>;
  togglePegWeakTrack: (num: string, track: Track) => Promise<boolean>;
  importPegsMarkdownFile: (file: File) => Promise<number>;
  exportUpdatedMarkdown: () => Promise<void>;
  writeUpdatedMarkdownToDisk: () => Promise<void>;
}

async function autoWriteMarkdownIfNeeded(
  prevPegs: MergedPeg[],
  nextPegs: MergedPeg[],
  num: string
): Promise<number | null> {
  const { rawMarkdown, overrides } = usePegStore.getState();
  const { localBridge, settings } = useSyncStore.getState();
  if (!localBridge.available || localBridge.pathError || !settings.autoSaveEnabled || !rawMarkdown) {
    return null;
  }

  const prevPeg = prevPegs.find((p) => p.num === num);
  const nextPeg = nextPegs.find((p) => p.num === num);
  if (!didMarkdownFieldsChange(prevPeg, nextPeg)) return null;

  try {
    const absorbed = absorbOverridesIntoMarkdown({
      rawMarkdown,
      overrides,
      now: Date.now(),
    });
    const res = await writePegsMdToProject(absorbed.markdown);
    syncCoordinator.setLastKnownPegsMdMtime(res.mtimeMs);
    await Promise.all([
      savePegsMarkdown(absorbed.markdown, absorbed.absorbedAt),
      ...absorbed.absorbedNums.map((n) => saveOverride(absorbed.overrides[n])),
    ]);
    const latest = usePegStore.getState();
    usePegStore.getState().hydrate({
      rawMarkdown: absorbed.markdown,
      pegsMarkdownUpdatedAt: absorbed.absorbedAt,
      overrides: absorbed.overrides,
      mediaAssets: latest.mediaAssets,
      mediaIndex: latest.mediaIndex,
      diskMarkdown: absorbed.markdown,
    });
    useSyncStore.getState().setAutoSaveState({ mdSavedAt: absorbed.absorbedAt });
    return absorbed.absorbedAt;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '自动回写失败';
    useUiStore.getState().toast(`自动回写 数字桩.md 失败：${msg}`, 'error');
    return null;
  }
}

export const usePegStore = create<PegStoreState>((set, get) => ({
  rawMarkdown: '',
  pegsMarkdownUpdatedAt: 0,
  diskMarkdown: null,
  diskBasePegs: [],
  basePegs: [],
  overrides: {},
  mediaAssets: {},
  mediaIndex: {},
  pegs: [],
  pegMap: new Map(),
  hasPegLibrary: false,
  pendingMdWriteNums: [],

  hydrate: (data) => {
    const prev = get();
    const basePegs =
      data.rawMarkdown === prev.rawMarkdown && prev.basePegs.length > 0
        ? prev.basePegs
        : data.rawMarkdown.trim()
          ? parsePegsMarkdown(data.rawMarkdown)
          : [];
    const nextDiskMarkdown =
      data.diskMarkdown !== undefined ? data.diskMarkdown : prev.diskMarkdown;
    const nextDiskBasePegs =
      nextDiskMarkdown === prev.diskMarkdown
        ? prev.diskBasePegs
        : nextDiskMarkdown && nextDiskMarkdown.trim()
          ? parsePegsMarkdown(nextDiskMarkdown)
          : [];
    const derived = computeDerivedPegs(
      basePegs,
      data.overrides,
      data.mediaAssets,
      nextDiskBasePegs
    );
    set({
      rawMarkdown: data.rawMarkdown,
      pegsMarkdownUpdatedAt: data.pegsMarkdownUpdatedAt,
      diskMarkdown: nextDiskMarkdown,
      diskBasePegs: nextDiskBasePegs,
      basePegs,
      overrides: data.overrides,
      mediaAssets: data.mediaAssets,
      mediaIndex: data.mediaIndex,
      ...derived,
    });
  },

  setDiskMarkdown: (diskMarkdown) => {
    const prev = get();
    if (diskMarkdown === prev.diskMarkdown) return;
    const diskBasePegs =
      diskMarkdown && diskMarkdown.trim() ? parsePegsMarkdown(diskMarkdown) : [];
    const derived = computeDerivedPegs(prev.basePegs, prev.overrides, prev.mediaAssets, diskBasePegs);
    set({ diskMarkdown, diskBasePegs, ...derived });
  },

  setOverrides: (overrides) => {
    const { basePegs, mediaAssets, diskBasePegs } = get();
    const derived = computeDerivedPegs(basePegs, overrides, mediaAssets, diskBasePegs);
    set({ overrides, ...derived });
  },

  savePegOverride: async (num, patch) => {
    const initial = get();
    const prevPegs = initial.pegs;
    const now = Math.max(Date.now(), (initial.overrides[num]?.updatedAt ?? 0) + 1);

    const hasImagePatch = Object.prototype.hasOwnProperty.call(patch, 'imageDataUrl');
    const { imageDataUrl, ...corePatch } = patch;

    const updatedOverride = cleanCoreOverride({
      ...(initial.overrides[num] ?? { num, updatedAt: 0 }),
      ...corePatch,
      num,
      updatedAt: now,
    });

    let persistedAsset: MediaAssetRecord | null = null;
    let deletedMedia = false;

    if (hasImagePatch) {
      if (typeof imageDataUrl === 'string' && imageDataUrl.trim().length > 0) {
        const hash = hashDataUrl(imageDataUrl);
        persistedAsset = {
          num,
          hash,
          dataUrl: imageDataUrl,
          updatedAt: now,
        };
        const idxSnapshot = { ...get().mediaIndex, [num]: { hash, updatedAt: now } };
        await Promise.all([saveMediaAsset(persistedAsset), saveMediaIndex(idxSnapshot)]);
      } else {
        deletedMedia = true;
        const idxSnapshot = {
          ...get().mediaIndex,
          [num]: { hash: '', updatedAt: now, deleted: true },
        };
        await Promise.all([deleteMediaAsset(num), saveMediaIndex(idxSnapshot)]);
      }
    }

    // Re-read latest store state after await to prevent overwriting concurrent hydrate
    const latest = get();
    const nextOverrides: Record<string, CorePegOverride> = {
      ...latest.overrides,
      [num]: updatedOverride,
    };
    let nextMediaAssets = latest.mediaAssets;
    let nextMediaIndex = latest.mediaIndex;
    if (persistedAsset) {
      nextMediaAssets = { ...latest.mediaAssets, [num]: persistedAsset };
      nextMediaIndex = {
        ...latest.mediaIndex,
        [num]: { hash: persistedAsset.hash, updatedAt: persistedAsset.updatedAt },
      };
    } else if (deletedMedia) {
      nextMediaAssets = { ...latest.mediaAssets };
      delete nextMediaAssets[num];
      nextMediaIndex = {
        ...latest.mediaIndex,
        [num]: { hash: '', updatedAt: now, deleted: true },
      };
    }

    const derived = computeDerivedPegs(
      latest.basePegs,
      nextOverrides,
      nextMediaAssets,
      latest.diskBasePegs
    );
    const changes = detectChangedPegTracks(prevPegs, derived.pegs);

    set({
      overrides: nextOverrides,
      mediaAssets: nextMediaAssets,
      mediaIndex: nextMediaIndex,
      ...derived,
    });

    await saveOverride(updatedOverride);
    const absorbedAt = await autoWriteMarkdownIfNeeded(prevPegs, get().pegs, num);
    if (changes.length > 0) {
      const resetTs = absorbedAt !== null ? Math.max(now, absorbedAt) : now;
      await useProgressStore.getState().applyPegTrackResets(changes, resetTs);
    }
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation({ mediaChanged: hasImagePatch });
  },

  resetPegOverride: async (num) => {
    const initial = get();
    const prevPegs = initial.pegs;
    const now = Math.max(Date.now(), (initial.overrides[num]?.updatedAt ?? 0) + 1);

    // Write LWW tombstone (updatedAt > previous) instead of deleting override so reset syncs cleanly
    const tombstoneOverride: CorePegOverride = { num, updatedAt: now };

    const hadActiveMedia =
      Boolean(initial.mediaAssets[num]) ||
      Boolean(initial.mediaIndex[num] && !initial.mediaIndex[num].deleted);

    if (hadActiveMedia) {
      const idxSnapshot = {
        ...get().mediaIndex,
        [num]: { hash: '', updatedAt: now, deleted: true },
      };
      await Promise.all([deleteMediaAsset(num), saveMediaIndex(idxSnapshot)]);
    }

    // Re-read latest state after await
    const latest = get();
    const nextOverrides: Record<string, CorePegOverride> = {
      ...latest.overrides,
      [num]: tombstoneOverride,
    };
    let nextMediaAssets = latest.mediaAssets;
    let nextMediaIndex = latest.mediaIndex;
    if (hadActiveMedia) {
      nextMediaAssets = { ...latest.mediaAssets };
      delete nextMediaAssets[num];
      nextMediaIndex = {
        ...latest.mediaIndex,
        [num]: { hash: '', updatedAt: now, deleted: true },
      };
    }

    const derived = computeDerivedPegs(
      latest.basePegs,
      nextOverrides,
      nextMediaAssets,
      latest.diskBasePegs
    );
    const changes = detectChangedPegTracks(prevPegs, derived.pegs);

    set({
      overrides: nextOverrides,
      mediaAssets: nextMediaAssets,
      mediaIndex: nextMediaIndex,
      ...derived,
    });

    await saveOverride(tombstoneOverride);
    const absorbedAt = await autoWriteMarkdownIfNeeded(prevPegs, get().pegs, num);
    if (changes.length > 0) {
      const resetTs = absorbedAt !== null ? Math.max(now, absorbedAt) : now;
      await useProgressStore.getState().applyPegTrackResets(changes, resetTs);
    }
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation({ mediaChanged: hadActiveMedia });
  },

  flagPegsWeak: async (nums, track) => {
    const prev = get();
    const unique = Array.from(new Set(nums));
    if (unique.length === 0) return;

    const now = Date.now();
    const nextOverrides: Record<string, CorePegOverride> = { ...prev.overrides };
    const toPersist: CorePegOverride[] = [];

    for (const num of unique) {
      const existing = nextOverrides[num];
      const wt = resolveWeakTracks(existing);
      wt[track] = true;
      const updated = cleanCoreOverride({
        ...(existing ?? { num, updatedAt: 0 }),
        flaggedWeak: undefined,
        flaggedWeakTracks: wt,
        updatedAt: now,
      });
      nextOverrides[num] = updated;
      toPersist.push(updated);
    }

    const derived = computeDerivedPegs(prev.basePegs, nextOverrides, prev.mediaAssets, prev.diskBasePegs);
    set({ overrides: nextOverrides, ...derived });

    await Promise.all(toPersist.map((ov) => saveOverride(ov)));
    useUiStore
      .getState()
      .toast(`已将 ${unique.length} 个数字标为【${TRACK_LABELS_MAP[track]}】弱桩（不影响其他体系）`, 'success');
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
  },

  togglePegWeakTrack: async (num, track) => {
    const prev = get();
    const existing = prev.overrides[num];
    const wt = resolveWeakTracks(existing);
    const nextVal = !wt[track];
    wt[track] = nextVal;
    const now = Date.now();

    const updated = cleanCoreOverride({
      ...(existing ?? { num, updatedAt: 0 }),
      flaggedWeak: undefined,
      flaggedWeakTracks: wt,
      updatedAt: now,
    });
    const nextOverrides: Record<string, CorePegOverride> = {
      ...prev.overrides,
      [num]: updated,
    };

    const derived = computeDerivedPegs(prev.basePegs, nextOverrides, prev.mediaAssets, prev.diskBasePegs);
    set({ overrides: nextOverrides, ...derived });

    await saveOverride(updated);
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
    return nextVal;
  },

  importPegsMarkdownFile: async (file) => {
    const text = await file.text();
    const parsed = parsePegsMarkdown(text);
    if (parsed.length !== 110) {
      throw new Error(`数字桩文件校验失败：期望 110 条记录，当前仅解析到 ${parsed.length} 条`);
    }

    const initial = get();
    const now = Math.max(Date.now(), initial.pegsMarkdownUpdatedAt + 1);
    const reconciled = reconcileDiskMarkdownWithOverrides({
      prevMarkdown: initial.rawMarkdown,
      diskMarkdown: text,
      diskMtimeMs: now,
      overrides: initial.overrides,
      now,
    });

    await Promise.all([
      savePegsMarkdown(text, now),
      ...reconciled.clearedOverrideNums.map((num) => saveOverride(reconciled.overrides[num])),
    ]);

    // Re-read latest state after await
    const latest = get();
    const latestReconciled =
      latest.overrides === initial.overrides
        ? reconciled
        : reconcileDiskMarkdownWithOverrides({
            prevMarkdown: latest.rawMarkdown,
            diskMarkdown: text,
            diskMtimeMs: now,
            overrides: latest.overrides,
            now,
          });
    const derived = computeDerivedPegs(
      parsed,
      latestReconciled.overrides,
      latest.mediaAssets,
      latest.diskBasePegs
    );
    set({
      rawMarkdown: text,
      pegsMarkdownUpdatedAt: now,
      basePegs: parsed,
      overrides: latestReconciled.overrides,
      ...derived,
    });

    if (latestReconciled.effectiveTrackChanges.length > 0) {
      await useProgressStore.getState().applyPegTrackResets(latestReconciled.effectiveTrackChanges, now);
      useUiStore
        .getState()
        .toast(
          `已导入 ${parsed.length} 条词库，并自动归零变动数字桩：${latestReconciled.effectiveTrackChanges.map((c) => c.num).join('、')}`,
          'success'
        );
    } else {
      useUiStore
        .getState()
        .toast(`已成功导入 ${parsed.length} 条私有数字桩词库（已保存至本机离线存储）`, 'success');
    }

    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
    return parsed.length;
  },

  exportUpdatedMarkdown: async () => {
    const { rawMarkdown, pegs } = get();
    if (!rawMarkdown) {
      useUiStore.getState().toast('尚未加载数字桩词库，无法导出', 'error');
      return;
    }
    const md = serializePegsMarkdown(rawMarkdown, pegs);
    await exportFileForDevice('数字桩.md', md, 'text/markdown;charset=utf-8');
    useUiStore.getState().toast('已导出更新后的 数字桩.md', 'success');
  },

  writeUpdatedMarkdownToDisk: async () => {
    const initial = get();
    if (!initial.rawMarkdown) {
      useUiStore.getState().toast('尚未加载数字桩词库，无法写回', 'error');
      return;
    }
    const absorbed = absorbOverridesIntoMarkdown({
      rawMarkdown: initial.rawMarkdown,
      overrides: initial.overrides,
      now: Date.now(),
    });
    const compareBase = initial.diskBasePegs.length > 0 ? initial.diskBasePegs : initial.basePegs;
    const nextPegs = parsePegsMarkdown(absorbed.markdown);
    const changedNums = detectChangedMarkdownPegNums(compareBase, nextPegs);

    const res = await writePegsMdToProject(absorbed.markdown);
    syncCoordinator.setLastKnownPegsMdMtime(res.mtimeMs);
    await Promise.all([
      savePegsMarkdown(absorbed.markdown, absorbed.absorbedAt),
      ...absorbed.absorbedNums.map((n) => saveOverride(absorbed.overrides[n])),
    ]);
    const latest = get();
    get().hydrate({
      rawMarkdown: absorbed.markdown,
      pegsMarkdownUpdatedAt: absorbed.absorbedAt,
      overrides: absorbed.overrides,
      mediaAssets: latest.mediaAssets,
      mediaIndex: latest.mediaIndex,
      diskMarkdown: absorbed.markdown,
    });
    useSyncStore.getState().setAutoSaveState({ mdSavedAt: absorbed.absorbedAt });
    useUiStore.getState().toast(
      changedNums.length > 0
        ? `已写回项目根目录 数字桩.md（更新：${formatPegNumList(changedNums)}）`
        : '已安全写回项目根目录 数字桩.md',
      'success'
    );
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
  },
}));
