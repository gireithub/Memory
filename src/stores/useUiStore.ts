import { create } from 'zustand';
import { formatLocalDate } from '../core/curriculum';
import {
  generateDailyQuests,
  getDailyQuestCycleOrder,
  getValidDailyQuestCompletion,
  isDailyQuestTrackAllDone,
  resolveDefaultDailyQuestTrack,
  type DailyQuestStage,
} from '../core/dailyQuests';
import type { Direction, Track } from '../types/peg';
import { usePegStore } from './usePegStore';
import { useProgressStore } from './useProgressStore';
import { useSyncStore } from './useSyncStore';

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

export interface NextDailyQuestTarget {
  stage: DailyQuestStage;
  isCrossTrack: boolean;
}

export interface UiStoreState {
  activeTab: AppTab;
  mobileTrainingActive: boolean;
  selectedQuestTrack: Track | null;
  trainIntent: TrainLaunchIntent;
  editingPegNum: string | null;
  toasts: ToastItem[];
  setActiveTab: (tab: AppTab) => void;
  setMobileTrainingActive: (active: boolean) => void;
  setSelectedQuestTrack: (track: Track | null) => void;
  setEditingPegNum: (num: string | null) => void;
  launchTrain: (intent: Omit<TrainLaunchIntent, 'nonce'>) => void;
  launchQuestStage: (stage: DailyQuestStage) => void;
  hasNextDailyQuestInTrack: (track: Track, afterQuestId?: string) => boolean;
  getNextDailyQuest: (track: Track, afterQuestId?: string) => NextDailyQuestTarget | null;
  launchNextDailyQuest: (track: Track, afterQuestId?: string) => boolean;
  returnToDashboardFromQuest: (completedTrack?: Track) => void;
  openTrainFromNav: () => void;
  toast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: number) => void;
  clearToasts: () => void;
}

const TOAST_TTL_MS = 3800;
const MAX_VISIBLE_TOASTS = 4;

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

let nextToastId = 1;
let nextIntentNonce = 1;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();

function clearToastTimer(id: number): void {
  const timer = toastTimers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    toastTimers.delete(id);
  }
}

function buildTodayStagesForTrack(track: Track, todayStr: string): DailyQuestStage[] {
  const { pegs } = usePegStore.getState();
  const { cards, reviewLogs, cardLogIndex, dailyQuests, pegResetAt, progressResetAt } =
    useProgressStore.getState();
  const { settings } = useSyncStore.getState();

  return generateDailyQuests({
    date: todayStr,
    track,
    pegs,
    cards,
    reviewLogs,
    cardLogIndex,
    settings,
    dailyQuests,
    pegResetAt,
    progressResetAt,
  });
}

function findNextUnfinishedStageInTrack(
  track: Track,
  todayStr: string,
  afterQuestId?: string
): DailyQuestStage | undefined {
  const { dailyQuests, progressResetAt } = useProgressStore.getState();
  const stages = buildTodayStagesForTrack(track, todayStr);
  const isDone = (s: DailyQuestStage) =>
    Boolean(getValidDailyQuestCompletion(dailyQuests, todayStr, track, s.id, progressResetAt));

  if (afterQuestId) {
    const curIdx = stages.findIndex((s) => s.id === afterQuestId);
    if (curIdx >= 0) {
      const after = stages.slice(curIdx + 1).find((s) => !isDone(s));
      if (after) return after;
    }
  }
  return stages.find((s) => !isDone(s) && s.id !== afterQuestId);
}

function findNextDailyQuestAcrossTracks(
  currentTrack: Track,
  todayStr: string,
  afterQuestId?: string
): NextDailyQuestTarget | null {
  const sameTrackNext = findNextUnfinishedStageInTrack(currentTrack, todayStr, afterQuestId);
  if (sameTrackNext) {
    return { stage: sameTrackNext, isCrossTrack: false };
  }

  const { settings } = useSyncStore.getState();
  const otherTracks = getDailyQuestCycleOrder(settings.primaryTrack, currentTrack);
  for (const nextTrack of otherTracks) {
    const stage = findNextUnfinishedStageInTrack(nextTrack, todayStr);
    if (stage) {
      return { stage, isCrossTrack: true };
    }
  }
  return null;
}

export const useUiStore = create<UiStoreState>((set, get) => ({
  activeTab: 'dashboard',
  mobileTrainingActive: false,
  selectedQuestTrack: null,
  trainIntent: { subTab: 'flashcard', nonce: 0 },
  editingPegNum: null,
  toasts: [],

  setActiveTab: (tab) => {
    set((state) => ({
      activeTab: tab,
      mobileTrainingActive: tab === 'train' ? state.mobileTrainingActive : false,
    }));
  },

  setMobileTrainingActive: (active) => {
    set({ mobileTrainingActive: active });
  },

  setSelectedQuestTrack: (track) => {
    set({ selectedQuestTrack: track });
  },

  setEditingPegNum: (num) => {
    set({ editingPegNum: num });
  },

  launchTrain: (intent) => {
    const nonce = nextIntentNonce++;
    set({
      trainIntent: { ...intent, nonce },
      activeTab: 'train',
    });
  },

  launchQuestStage: (stage) => {
    const nonce = nextIntentNonce++;
    set({
      selectedQuestTrack: stage.track,
      trainIntent: {
        subTab: stage.category,
        track: stage.track,
        direction: stage.direction,
        groupId: stage.groupId,
        specificNums: stage.targetNums,
        questStage: stage,
        nonce,
      },
      activeTab: 'train',
    });
  },

  hasNextDailyQuestInTrack: (track, afterQuestId) => {
    const todayStr = formatLocalDate(new Date());
    return Boolean(findNextUnfinishedStageInTrack(track, todayStr, afterQuestId));
  },

  getNextDailyQuest: (track, afterQuestId) => {
    const todayStr = formatLocalDate(new Date());
    return findNextDailyQuestAcrossTracks(track, todayStr, afterQuestId);
  },

  launchNextDailyQuest: (track, afterQuestId) => {
    const todayStr = formatLocalDate(new Date());
    const target = findNextDailyQuestAcrossTracks(track, todayStr, afterQuestId);

    if (target) {
      if (target.isCrossTrack) {
        get().toast(
          `🎉 今日【${TRACK_LABELS[track]}】全部通关！继续【${TRACK_LABELS[target.stage.track]}】第 ${target.stage.orderLabel} 关`,
          'success'
        );
      }
      get().launchQuestStage(target.stage);
      return true;
    }

    // All 3 tracks are 100% done today -> return cleanly to dashboard
    set({ selectedQuestTrack: null });
    get().setActiveTab('dashboard');
    get().toast('🎉 今日中文、英文、双语闯关已全部通关！', 'success');
    return false;
  },

  returnToDashboardFromQuest: (completedTrack) => {
    if (completedTrack) {
      const todayStr = formatLocalDate(new Date());
      const hasRemainingInTrack = Boolean(findNextUnfinishedStageInTrack(completedTrack, todayStr));
      if (!hasRemainingInTrack) {
        // Clear manual lock so Dashboard automatically switches to the next unfinished track
        set({ selectedQuestTrack: null });
      }
    }
    get().setActiveTab('dashboard');
  },

  openTrainFromNav: () => {
    if (get().activeTab === 'train') return;

    const todayStr = formatLocalDate(new Date());
    const { dailyQuests, progressResetAt } = useProgressStore.getState();
    const { settings } = useSyncStore.getState();

    let activeTrack = get().selectedQuestTrack;
    if (!activeTrack) {
      const stagesByTrack: Record<Track, DailyQuestStage[]> = {
        zh: buildTodayStagesForTrack('zh', todayStr),
        en: buildTodayStagesForTrack('en', todayStr),
        both: buildTodayStagesForTrack('both', todayStr),
      };
      const completedByTrack: Record<Track, boolean> = {
        zh: isDailyQuestTrackAllDone(stagesByTrack.zh, dailyQuests, todayStr, 'zh', progressResetAt),
        en: isDailyQuestTrackAllDone(stagesByTrack.en, dailyQuests, todayStr, 'en', progressResetAt),
        both: isDailyQuestTrackAllDone(
          stagesByTrack.both,
          dailyQuests,
          todayStr,
          'both',
          progressResetAt
        ),
      };
      activeTrack = resolveDefaultDailyQuestTrack(settings.primaryTrack, completedByTrack);
    }

    const nextTarget = findNextDailyQuestAcrossTracks(activeTrack, todayStr);
    if (nextTarget) {
      get().launchQuestStage(nextTarget.stage);
      return;
    }

    get().launchTrain({
      subTab: 'flashcard',
      track: activeTrack,
    });
  },

  toast: (message, tone = 'info') => {
    const id = nextToastId++;
    set((state) => {
      const next = [...state.toasts, { id, message, tone }];
      if (next.length > MAX_VISIBLE_TOASTS) {
        const evicted = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
        for (const item of evicted) {
          clearToastTimer(item.id);
        }
        return { toasts: next.slice(-MAX_VISIBLE_TOASTS) };
      }
      return { toasts: next };
    });

    const timer = setTimeout(() => {
      toastTimers.delete(id);
      set((state) => ({
        toasts: state.toasts.filter((t) => t.id !== id),
      }));
    }, TOAST_TTL_MS);
    toastTimers.set(id, timer);
  },

  dismissToast: (id) => {
    clearToastTimer(id);
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }));
  },

  clearToasts: () => {
    for (const id of toastTimers.keys()) {
      clearToastTimer(id);
    }
    set({ toasts: [] });
  },
}));
