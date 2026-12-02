import { create } from 'zustand';
import {
  absorbOverridesIntoMarkdown,
  detectChangedMarkdownPegNums,
  detectChangedPegTracks,
  didMarkdownFieldsChange,
  formatPegNumList,
  mergePegsWithOverrides,
  parsePegsMarkdown,
  resolveWeakTracks,
  serializePegsMarkdown,
} from '../core/pegParser';
import {
  deleteMediaAsset,
  deleteOverride,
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
  setMarkdown: (rawMarkdown: string, pegsMarkdownUpdatedAt: number) => void;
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
): Promise<void> {
  const { rawMarkdown, overrides } = usePegStore.getState();
  const { localBridge, settings } = useSyncStore.getState();
  if (!localBridge.available || localBridge.pathError || !settings.autoSaveEnabled || !rawMarkdown) {
    return;
  }

  const prevPeg = prevPegs.find((p) => p.num === num);
  const nextPeg = nextPegs.find((p) => p.num === num);
  if (!didMarkdownFieldsChange(prevPeg, nextPeg)) return;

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
  } catch (err) {
    const msg = err instanceof Error ? err.message : '自动回写失败';
    useUiStore.getState().toast(`自动回写 数字桩.md 失败：${msg}`, 'error');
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

  setMarkdown: (rawMarkdown, pegsMarkdownUpdatedAt) => {
    const { overrides, mediaAssets, diskBasePegs } = get();
    const basePegs = rawMarkdown.trim() ? parsePegsMarkdown(rawMarkdown) : [];
    const derived = computeDerivedPegs(basePegs, overrides, mediaAssets, diskBasePegs);
    set({ rawMarkdown, pegsMarkdownUpdatedAt, basePegs, ...derived });
  },

  savePegOverride: async (num, patch) => {
    const prev = get();
    const prevPegs = prev.pegs;
    const now = Date.now();

    const hasImagePatch = Object.prototype.hasOwnProperty.call(patch, 'imageDataUrl');
    const { imageDataUrl, ...corePatch } = patch;

    const updatedOverride = cleanCoreOverride({
      ...(prev.overrides[num] ?? { num, updatedAt: 0 }),
      ...corePatch,
      num,
      updatedAt: now,
    });
    const nextOverrides: Record<string, CorePegOverride> = {
      ...prev.overrides,
      [num]: updatedOverride,
    };

    let nextMediaAssets = prev.mediaAssets;
    let nextMediaIndex = prev.mediaIndex;
    let mediaMutated = false;

    if (hasImagePatch) {
      mediaMutated = true;
      nextMediaAssets = { ...prev.mediaAssets };
      nextMediaIndex = { ...prev.mediaIndex };

      if (typeof imageDataUrl === 'string' && imageDataUrl.trim().length > 0) {
        const hash = hashDataUrl(imageDataUrl);
        const asset: MediaAssetRecord = {
          num,
          hash,
          dataUrl: imageDataUrl,
          updatedAt: now,
        };
        nextMediaAssets[num] = asset;
        nextMediaIndex[num] = { hash, updatedAt: now };
        await Promise.all([saveMediaAsset(asset), saveMediaIndex(nextMediaIndex)]);
      } else {
        delete nextMediaAssets[num];
        nextMediaIndex[num] = { hash: '', updatedAt: now, deleted: true };
        await Promise.all([deleteMediaAsset(num), saveMediaIndex(nextMediaIndex)]);
      }
    }

    const derived = computeDerivedPegs(prev.basePegs, nextOverrides, nextMediaAssets, prev.diskBasePegs);
    const changes = detectChangedPegTracks(prevPegs, derived.pegs);

    set({
      overrides: nextOverrides,
      mediaAssets: nextMediaAssets,
      mediaIndex: nextMediaIndex,
      ...derived,
    });

    await saveOverride(updatedOverride);
    if (changes.length > 0) {
      await useProgressStore.getState().applyPegTrackResets(changes, now);
    }
    await autoWriteMarkdownIfNeeded(prevPegs, get().pegs, num);
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation({ mediaChanged: mediaMutated });
  },

  resetPegOverride: async (num) => {
    const prev = get();
    const prevPegs = prev.pegs;
    const now = Date.now();

    const nextOverrides = { ...prev.overrides };
    delete nextOverrides[num];

    let nextMediaAssets = prev.mediaAssets;
    let nextMediaIndex = prev.mediaIndex;
    let mediaMutated = false;

    const hadActiveMedia =
      Boolean(prev.mediaAssets[num]) ||
      Boolean(prev.mediaIndex[num] && !prev.mediaIndex[num].deleted);

    if (hadActiveMedia) {
      mediaMutated = true;
      nextMediaAssets = { ...prev.mediaAssets };
      delete nextMediaAssets[num];
      nextMediaIndex = {
        ...prev.mediaIndex,
        [num]: { hash: '', updatedAt: now, deleted: true },
      };
      await Promise.all([deleteMediaAsset(num), saveMediaIndex(nextMediaIndex)]);
    }

    const derived = computeDerivedPegs(prev.basePegs, nextOverrides, nextMediaAssets, prev.diskBasePegs);
    const changes = detectChangedPegTracks(prevPegs, derived.pegs);

    set({
      overrides: nextOverrides,
      mediaAssets: nextMediaAssets,
      mediaIndex: nextMediaIndex,
      ...derived,
    });

    await deleteOverride(num);
    if (changes.length > 0) {
      await useProgressStore.getState().applyPegTrackResets(changes, now);
    }
    await autoWriteMarkdownIfNeeded(prevPegs, get().pegs, num);
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation({ mediaChanged: mediaMutated });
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

    const prev = get();
    const changes = prev.basePegs.length > 0 ? detectChangedPegTracks(prev.basePegs, parsed) : [];

    const now = Date.now();
    await savePegsMarkdown(text, now);

    const derived = computeDerivedPegs(parsed, prev.overrides, prev.mediaAssets, prev.diskBasePegs);
    set({
      rawMarkdown: text,
      pegsMarkdownUpdatedAt: now,
      basePegs: parsed,
      ...derived,
    });

    if (changes.length > 0) {
      await useProgressStore.getState().applyPegTrackResets(changes, now);
      useUiStore
        .getState()
        .toast(
          `已导入 ${parsed.length} 条词库，并自动归零变动数字桩：${changes.map((c) => c.num).join('、')}`,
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
    const { rawMarkdown, overrides, diskBasePegs, basePegs, mediaAssets, mediaIndex } = get();
    if (!rawMarkdown) {
      useUiStore.getState().toast('尚未加载数字桩词库，无法写回', 'error');
      return;
    }
    const absorbed = absorbOverridesIntoMarkdown({
      rawMarkdown,
      overrides,
      now: Date.now(),
    });
    const compareBase = diskBasePegs.length > 0 ? diskBasePegs : basePegs;
    const nextPegs = parsePegsMarkdown(absorbed.markdown);
    const changedNums = detectChangedMarkdownPegNums(compareBase, nextPegs);

    const res = await writePegsMdToProject(absorbed.markdown);
    syncCoordinator.setLastKnownPegsMdMtime(res.mtimeMs);
    await Promise.all([
      savePegsMarkdown(absorbed.markdown, absorbed.absorbedAt),
      ...absorbed.absorbedNums.map((n) => saveOverride(absorbed.overrides[n])),
    ]);
    get().hydrate({
      rawMarkdown: absorbed.markdown,
      pegsMarkdownUpdatedAt: absorbed.absorbedAt,
      overrides: absorbed.overrides,
      mediaAssets,
      mediaIndex,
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
