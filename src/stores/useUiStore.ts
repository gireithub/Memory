import { create } from 'zustand';
import { formatLocalDate } from '../core/curriculum';
import {
  generateDailyQuests,
  getDailyQuestTrackOrder,
  getValidDailyQuestCompletion,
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

export interface UiStoreState {
  activeTab: AppTab;
  mobileTrainingActive: boolean;
  trainIntent: TrainLaunchIntent;
  editingPegNum: string | null;
  toasts: ToastItem[];
  setActiveTab: (tab: AppTab) => void;
  setMobileTrainingActive: (active: boolean) => void;
  setEditingPegNum: (num: string | null) => void;
  launchTrain: (intent: Omit<TrainLaunchIntent, 'nonce'>) => void;
  launchQuestStage: (stage: DailyQuestStage) => void;
  launchNextDailyQuest: (track: Track, afterQuestId?: string) => boolean;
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

export const useUiStore = create<UiStoreState>((set, get) => ({
  activeTab: 'dashboard',
  mobileTrainingActive: false,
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

  launchNextDailyQuest: (track, afterQuestId) => {
    const { pegs } = usePegStore.getState();
    const { cards, reviewLogs, cardLogIndex, dailyQuests, pegResetAt, progressResetAt } =
      useProgressStore.getState();
    const { settings } = useSyncStore.getState();

    const todayStr = formatLocalDate(new Date());
    const buildStages = (t: Track) =>
      generateDailyQuests({
        date: todayStr,
        track: t,
        pegs,
        cards,
        reviewLogs,
        cardLogIndex,
        settings,
        dailyQuests,
        pegResetAt,
        progressResetAt,
      });

    const isDone = (t: Track, s: DailyQuestStage) =>
      Boolean(getValidDailyQuestCompletion(dailyQuests, todayStr, t, s.id, progressResetAt));

    const stages = buildStages(track);

    let candidate: DailyQuestStage | undefined;
    if (afterQuestId) {
      const curIdx = stages.findIndex((s) => s.id === afterQuestId);
      if (curIdx >= 0) {
        candidate = stages.slice(curIdx + 1).find((s) => !isDone(track, s));
      }
    }
    if (!candidate) {
      candidate = stages.find((s) => !isDone(track, s));
    }

    if (candidate) {
      get().launchQuestStage(candidate);
      return true;
    }

    // Current track is 100% done today -> seamlessly jump to the next unfinished track in priority order
    const trackOrder = getDailyQuestTrackOrder(settings.primaryTrack);
    for (const nextTrack of trackOrder) {
      if (nextTrack === track) continue;
      const nextStages = buildStages(nextTrack);
      const nextCandidate = nextStages.find((s) => !isDone(nextTrack, s));
      if (nextCandidate) {
        get().launchQuestStage(nextCandidate);
        get().toast(
          `🎉 今日【${TRACK_LABELS[track]}】闯关已通关！已自动进入【${TRACK_LABELS[nextTrack]}】第 ${nextCandidate.order} 关`,
          'success'
        );
        return true;
      }
    }

    get().setActiveTab('dashboard');
    get().toast('🎉 今日全部 3 个体系闯关已完美通关！', 'success');
    return false;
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
