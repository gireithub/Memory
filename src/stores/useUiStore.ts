import { create } from 'zustand';
import { formatLocalDate } from '../core/curriculum';
import {
  generateDailyQuests,
  getValidDailyQuestCompletion,
  hasTrackLearnedAnyPeg,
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
  launchNextDailyQuest: (track: Track, afterQuestId?: string) => boolean;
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
  return stages.find((s) => !isDone(s));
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

  launchNextDailyQuest: (track, afterQuestId) => {
    const todayStr = formatLocalDate(new Date());
    const candidate = findNextUnfinishedStageInTrack(track, todayStr, afterQuestId);

    if (candidate) {
      get().launchQuestStage(candidate);
      return true;
    }

    // Current track is 100% done today -> return cleanly to dashboard without pushing into another track
    get().setActiveTab('dashboard');
    get().toast(
      `🎉 今日【${TRACK_LABELS[track]}】闯关已全部通关！可在路线页手动切换其他体系`,
      'success'
    );
    return false;
  },

  openTrainFromNav: () => {
    if (get().activeTab === 'train') return;

    const todayStr = formatLocalDate(new Date());
    const { pegs } = usePegStore.getState();
    const { cards, dailyQuests, pegResetAt, progressResetAt } = useProgressStore.getState();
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
      const startedByTrack: Record<Track, boolean> = {
        zh: hasTrackLearnedAnyPeg({ pegs, cards, track: 'zh', pegResetAt, progressResetAt }),
        en: hasTrackLearnedAnyPeg({ pegs, cards, track: 'en', pegResetAt, progressResetAt }),
        both: hasTrackLearnedAnyPeg({ pegs, cards, track: 'both', pegResetAt, progressResetAt }),
      };
      activeTrack = resolveDefaultDailyQuestTrack(
        settings.primaryTrack,
        completedByTrack,
        startedByTrack
      );
    }

    const nextStage = findNextUnfinishedStageInTrack(activeTrack, todayStr);
    if (nextStage) {
      get().launchQuestStage(nextStage);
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
