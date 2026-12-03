import { create } from 'zustand';
import { formatLocalDate } from '../core/curriculum';
import {
  computeQuestStars,
  makeDailyQuestKey,
  type DailyQuestStage,
} from '../core/dailyQuests';
import {
  applyReviewToCard,
  buildCardLogIndex,
  makeCardKey,
  makeResetKey,
  replayLogsToCardStates,
  updateCardLogIndex,
  type CardLogIndex,
} from '../core/fsrsEngine';
import { resolveWeakTracks } from '../core/pegParser';
import {
  clearAllProgress,
  replaceCardsStore,
  revertCardAndLog,
  saveCardAndLog,
  saveDailyNote,
  saveDailyQuest,
  saveDeletedReviewLogIds,
  saveOverride,
  savePegResetAt,
  saveReviewLogOnly,
  saveStudySession,
} from '../core/storage';
import { syncCoordinator } from '../services/syncCoordinator';
import type {
  CardKey,
  CorePegOverride,
  DailyQuestCompletion,
  DailyStudyNote,
  Direction,
  DrillMode,
  RatingLevel,
  ReviewLogEvent,
  StoredCardState,
  StudySessionEvent,
  Track,
} from '../types/peg';
import { cleanCoreOverride, usePegStore } from './usePegStore';
import { useSyncStore } from './useSyncStore';
import { useUiStore } from './useUiStore';

export interface ProgressStoreState {
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  cardLogIndex: CardLogIndex;
  studySessions: StudySessionEvent[];
  dailyNotes: Record<string, DailyStudyNote>;
  dailyQuests: Record<string, DailyQuestCompletion>;
  pegResetAt: Record<string, number>;
  progressResetAt: number;
  deletedReviewLogIds: string[];
  hydrate: (data: {
    cards: Record<CardKey, StoredCardState>;
    reviewLogs: ReviewLogEvent[];
    studySessions: StudySessionEvent[];
    dailyNotes: Record<string, DailyStudyNote>;
    dailyQuests: Record<string, DailyQuestCompletion>;
    pegResetAt: Record<string, number>;
    progressResetAt: number;
    deletedReviewLogIds?: string[];
  }) => void;
  recordReview: (params: {
    num: string;
    track: Track;
    direction: Direction;
    rating: RatingLevel;
    responseMs: number;
    mode: DrillMode;
    isRetry?: boolean;
    isContextFeedback?: boolean;
  }) => Promise<ReviewLogEvent>;
  undoReview: (logId: string) => Promise<boolean>;
  rebuildCardsForRetention: (targetRetention?: number) => Promise<void>;
  recordStudySession: (params: {
    mode: 'warmup' | 'practice';
    track?: Track;
    durationMs: number;
    totalItems: number;
    correctItems: number;
    detail: string;
  }) => Promise<void>;
  saveDailyStudyNote: (date: string, content: string) => Promise<void>;
  completeDailyQuest: (
    stage: DailyQuestStage,
    stats: {
      totalItems: number;
      correctItems: number;
      medianMs?: number | null;
      isMistakeRetry?: boolean;
    }
  ) => Promise<DailyQuestCompletion>;
  applyPegTrackResets: (
    changes: Array<{ num: string; tracks: Track[] }>,
    now?: number
  ) => Promise<void>;
  resetAllProgress: () => Promise<void>;
}

export const useProgressStore = create<ProgressStoreState>((set, get) => ({
  cards: {},
  reviewLogs: [],
  cardLogIndex: new Map(),
  studySessions: [],
  dailyNotes: {},
  dailyQuests: {},
  pegResetAt: {},
  progressResetAt: 0,
  deletedReviewLogIds: [],

  hydrate: (data) => {
    const cardLogIndex = buildCardLogIndex(
      data.reviewLogs,
      data.pegResetAt,
      data.progressResetAt
    );
    set({
      cards: data.cards,
      reviewLogs: data.reviewLogs,
      cardLogIndex,
      studySessions: data.studySessions,
      dailyNotes: data.dailyNotes,
      dailyQuests: data.dailyQuests,
      pegResetAt: data.pegResetAt,
      progressResetAt: data.progressResetAt,
      deletedReviewLogIds: data.deletedReviewLogIds ?? [],
    });
  },

  recordReview: async (params) => {
    const prev = get();
    const { deviceId, settings } = useSyncStore.getState();
    const ts = Date.now();
    const cardKey = makeCardKey(params.num, params.track, params.direction);
    const log: ReviewLogEvent = {
      id: `${deviceId}-${ts}-${Math.random().toString(36).slice(2, 7)}`,
      cardKey,
      num: params.num,
      track: params.track,
      direction: params.direction,
      rating: params.rating,
      responseMs: Math.max(50, Math.round(params.responseMs)),
      mode: params.mode,
      ts,
      ...(params.isRetry ? { isRetry: true } : {}),
      ...(params.isContextFeedback ? { isContextFeedback: true } : {}),
    };

    const existingCard = prev.cards[cardKey];
    const shouldSkipCardWrite =
      (Boolean(log.isRetry) && !existingCard) ||
      (Boolean(log.isContextFeedback) && (!existingCard || existingCard.reps === 0));

    const updatedCard = shouldSkipCardWrite
      ? existingCard
      : applyReviewToCard(existingCard, log, settings.targetRetention);
    const nextCards = updatedCard
      ? { ...prev.cards, [cardKey]: updatedCard }
      : prev.cards;
    const nextLogs = [...prev.reviewLogs, log];
    const nextCardLogIndex = shouldSkipCardWrite
      ? prev.cardLogIndex
      : updateCardLogIndex(prev.cardLogIndex, log);

    set({
      cards: nextCards,
      reviewLogs: nextLogs,
      cardLogIndex: nextCardLogIndex,
    });

    if (updatedCard) {
      await saveCardAndLog(updatedCard, log);
    } else {
      await saveReviewLogOnly(log);
    }
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
    return log;
  },

  undoReview: async (logId) => {
    const prev = get();
    const { settings } = useSyncStore.getState();
    const targetLog = prev.reviewLogs.find((l) => l.id === logId);
    if (!targetLog) return false;

    const cardKey = targetLog.cardKey;
    const nextLogs = prev.reviewLogs.filter((l) => l.id !== logId);
    const cardLogs = nextLogs.filter((l) => l.cardKey === cardKey);
    const rebuiltMap = replayLogsToCardStates(
      cardLogs,
      prev.pegResetAt,
      prev.progressResetAt,
      settings.targetRetention
    );
    const rebuiltCard = rebuiltMap[cardKey] ?? null;

    const nextCards: Record<CardKey, StoredCardState> = { ...prev.cards };
    if (rebuiltCard) {
      nextCards[cardKey] = rebuiltCard;
    } else {
      delete nextCards[cardKey];
    }

    const rebuiltIndex = buildCardLogIndex(cardLogs, prev.pegResetAt, prev.progressResetAt);
    const nextCardLogIndex = new Map(prev.cardLogIndex);
    const cardSummary = rebuiltIndex.get(cardKey);
    if (cardSummary) {
      nextCardLogIndex.set(cardKey, cardSummary);
    } else {
      nextCardLogIndex.delete(cardKey);
    }

    const nextDeletedIds = prev.deletedReviewLogIds.includes(logId)
      ? prev.deletedReviewLogIds
      : [...prev.deletedReviewLogIds, logId];

    set({
      cards: nextCards,
      reviewLogs: nextLogs,
      cardLogIndex: nextCardLogIndex,
      deletedReviewLogIds: nextDeletedIds,
    });

    await Promise.all([
      revertCardAndLog(cardKey, rebuiltCard, logId),
      saveDeletedReviewLogIds(nextDeletedIds),
    ]);
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
    return true;
  },

  rebuildCardsForRetention: async (targetRetention) => {
    const prev = get();
    const rebuiltCards = replayLogsToCardStates(
      prev.reviewLogs,
      prev.pegResetAt,
      prev.progressResetAt,
      targetRetention
    );
    set({ cards: rebuiltCards });
    await replaceCardsStore(rebuiltCards);
  },

  recordStudySession: async (params) => {
    const prev = get();
    const { deviceId } = useSyncStore.getState();
    const ts = Date.now();
    const session: StudySessionEvent = {
      id: `${deviceId}-sess-${ts}-${Math.random().toString(36).slice(2, 6)}`,
      mode: params.mode,
      track: params.track,
      ts,
      durationMs: Math.max(1000, Math.round(params.durationMs)),
      totalItems: params.totalItems,
      correctItems: params.correctItems,
      detail: params.detail,
    };

    set({ studySessions: [...prev.studySessions, session] });
    await saveStudySession(session);
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
  },

  saveDailyStudyNote: async (date, content) => {
    const prev = get();
    const note: DailyStudyNote = {
      date,
      content: content.trim(),
      updatedAt: Date.now(),
    };
    set({
      dailyNotes: { ...prev.dailyNotes, [date]: note },
    });
    await saveDailyNote(note);
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
  },

  completeDailyQuest: async (stage, stats) => {
    const prev = get();
    const { settings } = useSyncStore.getState();
    const now = Date.now();
    const date = formatLocalDate(new Date(now));
    const key = makeDailyQuestKey(date, stage.track, stage.id);
    const existing = prev.dailyQuests[key];

    let totalItems = stats.totalItems;
    let correctItems = stats.correctItems;
    let medianMs = stats.medianMs ?? null;

    if (stats.isMistakeRetry) {
      if (!existing) {
        // Cross-midnight mistake retry: do not falsely mark the new day's stage as completed
        const retryAcc = totalItems > 0 ? Math.round((correctItems / totalItems) * 100) : 100;
        return {
          key,
          date,
          track: stage.track,
          questId: stage.id,
          mode: stage.category,
          ...(stage.direction ? { direction: stage.direction } : {}),
          title: stage.title,
          completedAt: now,
          totalItems,
          correctItems,
          accuracy: retryAcc,
          medianMs,
          stars: computeQuestStars(retryAcc, medianMs, settings.targetResponseMs),
        };
      }
      totalItems = Math.max(existing.totalItems, stage.questionCount);
      correctItems = Math.min(totalItems, existing.correctItems + stats.correctItems);
      medianMs = existing.medianMs ?? medianMs;
    }

    const accuracy = totalItems > 0 ? Math.round((correctItems / totalItems) * 100) : 100;
    const stars = computeQuestStars(accuracy, medianMs, settings.targetResponseMs);

    const record: DailyQuestCompletion = {
      key,
      date,
      track: stage.track,
      questId: stage.id,
      mode: stage.category,
      ...(stage.direction ? { direction: stage.direction } : {}),
      title: stage.title,
      completedAt: now,
      totalItems,
      correctItems,
      accuracy,
      medianMs,
      stars,
    };

    set({
      dailyQuests: { ...prev.dailyQuests, [key]: record },
    });

    await saveDailyQuest(record);
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
    return record;
  },

  applyPegTrackResets: async (changes, now = Date.now()) => {
    if (changes.length === 0) return;
    const prev = get();
    const pegState = usePegStore.getState();

    const nextResetAt: Record<string, number> = { ...prev.pegResetAt };
    const nextOverrides: Record<string, CorePegOverride> = { ...pegState.overrides };
    const changedOverrides: CorePegOverride[] = [];

    for (const ch of changes) {
      for (const t of ch.tracks) {
        const rKey = makeResetKey(ch.num, t);
        nextResetAt[rKey] = Math.max(now, (nextResetAt[rKey] ?? 0) + 1);
      }
      const existingOv = nextOverrides[ch.num];
      if (existingOv) {
        const wt = resolveWeakTracks(existingOv);
        let cleared = false;
        for (const t of ch.tracks) {
          if (wt[t]) {
            wt[t] = false;
            cleared = true;
          }
        }
        if (cleared) {
          const cleaned = cleanCoreOverride({
            ...existingOv,
            flaggedWeakTracks: wt,
            updatedAt: Math.max(now, (existingOv.updatedAt ?? 0) + 1),
          });
          nextOverrides[ch.num] = cleaned;
          changedOverrides.push(cleaned);
        }
      }
    }

    const { settings } = useSyncStore.getState();
    const rebuiltCards = replayLogsToCardStates(
      prev.reviewLogs,
      nextResetAt,
      prev.progressResetAt,
      settings.targetRetention
    );
    const nextCardLogIndex = buildCardLogIndex(
      prev.reviewLogs,
      nextResetAt,
      prev.progressResetAt
    );

    set({
      pegResetAt: nextResetAt,
      cards: rebuiltCards,
      cardLogIndex: nextCardLogIndex,
    });

    if (changedOverrides.length > 0) {
      pegState.setOverrides(nextOverrides);
    }

    await Promise.all([
      savePegResetAt(nextResetAt),
      replaceCardsStore(rebuiltCards),
      ...changedOverrides.map((ov) => saveOverride(ov)),
    ]);
  },

  resetAllProgress: async () => {
    await syncCoordinator.savePreRestoreSnapshot('pre-reset');
    const now = Date.now();
    await clearAllProgress(now);

    set({
      cards: {},
      reviewLogs: [],
      cardLogIndex: new Map(),
      studySessions: [],
      dailyQuests: {},
      progressResetAt: now,
      deletedReviewLogIds: [],
    });

    void useSyncStore.getState().refreshBackups();
    useUiStore
      .getState()
      .toast('已清空全部学习进度与复习记录（保留个人笔记与自定义桩；已自动留存恢复快照）', 'info');
    syncCoordinator.broadcastStateUpdated();
    syncCoordinator.scheduleAfterMutation();
  },
}));
