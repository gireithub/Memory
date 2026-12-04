import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Eye,
  Flag,
  PencilLine,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
  Zap,
} from 'lucide-react';
import { LiveElapsedTimer } from '../../components/LiveElapsedTimer';
import { PegFrontFace, PegRevealFace } from '../../components/PegCardFaces';
import { QuestCompletionCard, QuestInlineBadge } from '../../components/QuestStageChrome';
import type { DirectionSelection } from '../../components/TrackDirectionBar';
import type { DailyQuestStage } from '../../core/dailyQuests';
import {
  applySiblingSoftBurying,
  buildTwoPhaseNewQueue,
  insertRetryWithSpacing,
  prioritizeDueQueue,
  SIBLING_BURY_WINDOW_MS,
  spreadSameGroupAdjacent,
  type PrioritizedDueCandidate,
  type SessionQueueItem,
} from '../../core/cognitiveScheduler';
import {
  computeMedian,
  computePegMastery,
  makeCardKey,
  previewIntervals,
  suggestRatingByResponseMs,
} from '../../core/fsrsEngine';
import { formatPegSequenceIndex } from '../../core/pegParser';
import { shuffleArray } from '../../core/shuffle';
import { speakEnglishWord } from '../../core/tts';
import { useCardTapZones } from '../../hooks/useCardTapZones';
import { usePauseableTimer } from '../../hooks/usePauseableTimer';
import { useTrainingShortcuts } from '../../hooks/useTrainingShortcuts';
import { usePegStore, useProgressStore, useSyncStore, useUiStore } from '../../stores';
import type {
  DailyQuestCompletion,
  Direction,
  MergedPeg,
  RatingLevel,
  Track,
} from '../../types/peg';
import { TrainingFilterBar } from '../train/TrainingFilterBar';

type ScopeMode = 'smart' | 'unseen' | 'learned' | 'weak' | 'stale' | string;

type QueueItem = SessionQueueItem;

interface FlashcardUndoEntry {
  reviewLogId: string | null;
  index: number;
  queue: QueueItem[];
  responseMs: number;
  sessionCount: number;
  retryCount: number;
  requeueHint: string | null;
  questMissedNums: string[];
  firstAttemptMissed: string[];
  firstAttemptTimes: number[];
}

const AUTO_RATING_META: Record<2 | 3 | 4, { label: string; badgeCls: string }> = {
  4: {
    label: '秒出',
    badgeCls:
      'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-300',
  },
  3: {
    label: '想起',
    badgeCls: 'bg-sky-500/10 text-sky-700 border-sky-500/25 dark:text-sky-300',
  },
  2: {
    label: '卡顿',
    badgeCls: 'bg-amber-500/10 text-amber-800 border-amber-500/25 dark:text-amber-300',
  },
};

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

const SHORT_TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major',
  both: '双语',
};

export const FlashcardView: React.FC = () => {
  const pegs = usePegStore((s) => s.pegs);
  const pegMap = usePegStore((s) => s.pegMap);
  const togglePegWeakTrack = usePegStore((s) => s.togglePegWeakTrack);

  const cards = useProgressStore((s) => s.cards);
  const reviewLogs = useProgressStore((s) => s.reviewLogs);
  const cardLogIndex = useProgressStore((s) => s.cardLogIndex);
  const pegResetAt = useProgressStore((s) => s.pegResetAt);
  const progressResetAt = useProgressStore((s) => s.progressResetAt);
  const recordReview = useProgressStore((s) => s.recordReview);
  const undoReview = useProgressStore((s) => s.undoReview);
  const completeDailyQuest = useProgressStore((s) => s.completeDailyQuest);

  const settings = useSyncStore((s) => s.settings);

  const trainIntent = useUiStore((s) => s.trainIntent);
  const getNextDailyQuest = useUiStore((s) => s.getNextDailyQuest);
  const launchNextDailyQuest = useUiStore((s) => s.launchNextDailyQuest);
  const launchTrain = useUiStore((s) => s.launchTrain);
  const returnToDashboardFromQuest = useUiStore((s) => s.returnToDashboardFromQuest);
  const setMobileTrainingActive = useUiStore((s) => s.setMobileTrainingActive);
  const editingPegNum = useUiStore((s) => s.editingPegNum);
  const setEditingPegNum = useUiStore((s) => s.setEditingPegNum);
  const toast = useUiStore((s) => s.toast);

  const [activeQuest, setActiveQuest] = useState<DailyQuestStage | null>(null);
  const [questResult, setQuestResult] = useState<DailyQuestCompletion | null>(null);
  const [questMissedNums, setQuestMissedNums] = useState<string[]>([]);
  const [track, setTrack] = useState<Track>(settings.primaryTrack);
  const [dirMode, setDirMode] = useState<DirectionSelection>('forward');
  const [scope, setScope] = useState<ScopeMode>('smart');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [responseMs, setResponseMs] = useState(0);
  const [sessionCount, setSessionCount] = useState(0);
  const [sessionUniqueNums, setSessionUniqueNums] = useState<string[]>([]);
  const [retryCount, setRetryCount] = useState(0);
  const [requeueHint, setRequeueHint] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<FlashcardUndoEntry[]>([]);

  const {
    startedAtRef: cardShownAtRef,
    pausedAtRef: cardPausedAtRef,
    resetTimer: resetCardTimer,
    readElapsedMs: readCardElapsedMs,
  } = usePauseableTimer(
    !revealed && index < queue.length && Boolean(queue[index]) && editingPegNum === null
  );

  const handledIntentNonceRef = useRef<number>(0);
  const initialQueueSizeRef = useRef<number>(0);
  const firstAttemptMissedRef = useRef<Set<string>>(new Set());
  const firstAttemptTimesRef = useRef<number[]>([]);
  const isMistakeRetryRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);

  const dirForStats: Direction = dirMode === 'reverse' ? 'reverse' : 'forward';

  // O(1) per-peg live counts + familiar padding pool for current track & direction
  const { scopeCounts, paddingPool } = useMemo(() => {
    const now = Date.now();
    let learned = 0;
    let unseen = 0;
    let due = 0;
    let weak = 0;
    let stale = 0;
    const groupLearned: Record<string, number> = {};
    const familiarPegs: MergedPeg[] = [];

    for (const peg of pegs) {
      const m = computePegMastery(
        peg.num,
        track,
        dirForStats,
        cards,
        reviewLogs,
        settings.targetResponseMs,
        now,
        peg.flaggedWeakTracks[track],
        pegResetAt,
        cardLogIndex,
        progressResetAt,
        settings.targetRetention
      );
      if (m.reps > 0) {
        learned += 1;
        groupLearned[peg.group] = (groupLearned[peg.group] ?? 0) + 1;
        if (m.isDue) due += 1;
        if (m.status === 'reflex' || m.status === 'familiar') {
          familiarPegs.push(peg);
        }
      } else {
        unseen += 1;
      }
      if (m.status === 'weak' || m.status === 'slow') {
        weak += 1;
      } else if (m.status === 'stale') {
        stale += 1;
      }
    }

    return {
      scopeCounts: { learned, unseen, due, weak, stale, groupLearned },
      paddingPool: familiarPegs,
    };
  }, [
    cardLogIndex,
    cards,
    dirForStats,
    pegResetAt,
    pegs,
    progressResetAt,
    reviewLogs,
    settings.targetResponseMs,
    settings.targetRetention,
    track,
  ]);

  const buildQueue = useCallback(
    (
      nextTrack: Track,
      nextDir: DirectionSelection,
      nextScope: ScopeMode,
      specificNums?: string[]
    ): QueueItem[] => {
      const now = Date.now();
      const resolveDir = (i: number): Direction =>
        nextDir === 'mixed' ? (i % 2 === 0 ? 'forward' : 'reverse') : nextDir;

      if (specificNums && specificNums.length > 0) {
        return specificNums
          .map((n) => pegMap.get(n))
          .filter((p): p is MergedPeg => Boolean(p))
          .map((peg, i) => ({ peg, direction: resolveDir(i) }));
      }

      const dirs: Direction[] = nextDir === 'mixed' ? ['forward', 'reverse'] : [nextDir];
      const metricDir: Direction = nextDir === 'reverse' ? 'reverse' : 'forward';

      if (nextScope === 'weak') {
        const weakList = pegs.filter((p) => {
          const m = computePegMastery(
            p.num,
            nextTrack,
            metricDir,
            cards,
            reviewLogs,
            settings.targetResponseMs,
            now,
            p.flaggedWeakTracks[nextTrack],
            pegResetAt,
            cardLogIndex,
            progressResetAt,
            settings.targetRetention
          );
          return m.status === 'weak' || m.status === 'slow';
        });
        return shuffleArray(weakList).map((peg, i) => ({ peg, direction: resolveDir(i) }));
      }

      if (nextScope === 'stale') {
        const staleEntries: Array<{ peg: MergedPeg; group: string; r: number }> = [];
        for (const p of pegs) {
          const m = computePegMastery(
            p.num,
            nextTrack,
            metricDir,
            cards,
            reviewLogs,
            settings.targetResponseMs,
            now,
            p.flaggedWeakTracks[nextTrack],
            pegResetAt,
            cardLogIndex,
            progressResetAt,
            settings.targetRetention
          );
          if (m.status === 'stale') {
            staleEntries.push({ peg: p, group: p.group, r: m.retrievability ?? 0.5 });
          }
        }
        staleEntries.sort((a, b) => a.r - b.r);
        return spreadSameGroupAdjacent(staleEntries).map((e, i) => ({
          peg: e.peg,
          direction: resolveDir(i),
        }));
      }

      if (nextScope === 'unseen') {
        const unseenList: QueueItem[] = [];
        for (const peg of pegs) {
          for (const d of dirs) {
            const m = computePegMastery(
              peg.num,
              nextTrack,
              d,
              cards,
              reviewLogs,
              settings.targetResponseMs,
              now,
              peg.flaggedWeakTracks[nextTrack],
              pegResetAt,
              cardLogIndex,
              progressResetAt,
              settings.targetRetention
            );
            if (m.reps === 0) {
              unseenList.push({ peg, direction: d });
            }
          }
        }
        return buildTwoPhaseNewQueue(
          unseenList.slice(0, settings.dailyNewLimit),
          5,
          `unseen:${nextTrack}:${nextDir}:${now}`
        );
      }

      if (nextScope === 'learned') {
        const dueLearned: QueueItem[] = [];
        const staleLearned: QueueItem[] = [];
        const weakLearned: QueueItem[] = [];
        const otherLearned: QueueItem[] = [];

        for (const peg of pegs) {
          for (const d of dirs) {
            const m = computePegMastery(
              peg.num,
              nextTrack,
              d,
              cards,
              reviewLogs,
              settings.targetResponseMs,
              now,
              peg.flaggedWeakTracks[nextTrack],
              pegResetAt,
              cardLogIndex,
              progressResetAt,
              settings.targetRetention
            );
            if (m.reps === 0) continue;
            if (m.isDue) {
              dueLearned.push({ peg, direction: d });
            } else if (m.status === 'stale') {
              staleLearned.push({ peg, direction: d });
            } else if (m.status === 'weak' || m.status === 'slow') {
              weakLearned.push({ peg, direction: d });
            } else {
              otherLearned.push({ peg, direction: d });
            }
          }
        }
        return [
          ...shuffleArray(dueLearned),
          ...shuffleArray(staleLearned),
          ...shuffleArray(weakLearned),
          ...shuffleArray(otherLearned),
        ].slice(0, Math.max(20, settings.dailyNewLimit * 2));
      }

      if (nextScope !== 'smart') {
        const groupPegs = pegs.filter((p) => p.group === nextScope);
        const unseenGroup: QueueItem[] = [];
        const learnedGroup: QueueItem[] = [];
        groupPegs.forEach((peg, i) => {
          const dir = resolveDir(i);
          const m = computePegMastery(
            peg.num,
            nextTrack,
            dir,
            cards,
            reviewLogs,
            settings.targetResponseMs,
            now,
            peg.flaggedWeakTracks[nextTrack],
            pegResetAt,
            cardLogIndex,
            progressResetAt,
            settings.targetRetention
          );
          if (m.reps === 0) {
            unseenGroup.push({ peg, direction: dir });
          } else {
            learnedGroup.push({ peg, direction: dir });
          }
        });
        return [
          ...buildTwoPhaseNewQueue(
            unseenGroup,
            5,
            `group-new:${nextTrack}:${nextDir}:${nextScope}:${now}`
          ),
          ...learnedGroup,
        ];
      }

      // Smart mode: Adaptive cognitive due priority + sibling soft burying + Backlog Protection + 2-phase new learning
      const dueForwardCandidates: Array<PrioritizedDueCandidate & { peg: MergedPeg }> = [];
      const dueReverseCandidates: Array<PrioritizedDueCandidate & { peg: MergedPeg }> = [];
      const recentForwardNums = new Set<string>();
      const siblingCutoff = now - SIBLING_BURY_WINDOW_MS;
      const newItems: QueueItem[] = [];

      for (const peg of pegs) {
        const fwdState = cards[makeCardKey(peg.num, nextTrack, 'forward')];
        if (fwdState && fwdState.reps > 0 && (fwdState.lastReviewedAt ?? 0) >= siblingCutoff) {
          recentForwardNums.add(peg.num);
        }

        for (const d of dirs) {
          const m = computePegMastery(
            peg.num,
            nextTrack,
            d,
            cards,
            reviewLogs,
            settings.targetResponseMs,
            now,
            peg.flaggedWeakTracks[nextTrack],
            pegResetAt,
            cardLogIndex,
            progressResetAt,
            settings.targetRetention
          );
          if (m.reps === 0) {
            newItems.push({ peg, direction: d });
          } else if (m.isDue) {
            const candidate = { num: peg.num, group: peg.group, direction: d, metrics: m, peg };
            if (d === 'forward') {
              dueForwardCandidates.push(candidate);
              recentForwardNums.add(peg.num);
            } else {
              dueReverseCandidates.push(candidate);
            }
          }
        }
      }

      const reverseFiltered =
        nextDir === 'mixed'
          ? applySiblingSoftBurying({
              reverseDue: dueReverseCandidates,
              recentForwardNums,
            }).kept
          : dueReverseCandidates;

      const duePlan = prioritizeDueQueue({
        items: [...dueForwardCandidates, ...reverseFiltered],
        dailyNewLimit: settings.dailyNewLimit,
        nowMs: now,
        seedKey: `smart:${nextTrack}:${nextDir}`,
      });

      const orderedDueItems: QueueItem[] = duePlan.ordered.map((c) => ({
        peg: c.peg,
        direction: c.direction,
      }));
      const selectedNew =
        duePlan.recommendedNewLimit > 0
          ? buildTwoPhaseNewQueue(
              newItems.slice(0, duePlan.recommendedNewLimit),
              5,
              `smart-new:${nextTrack}:${nextDir}`
            )
          : [];
      return [...orderedDueItems, ...selectedNew];
    },
    [
      cardLogIndex,
      cards,
      pegMap,
      pegResetAt,
      pegs,
      progressResetAt,
      reviewLogs,
      settings.dailyNewLimit,
      settings.targetResponseMs,
      settings.targetRetention,
    ]
  );

  const resetQueueSession = useCallback(
    (items: QueueItem[]) => {
      const firstAttemptCount = items.filter((it) => !it.isRetry && !it.isPadding).length;
      initialQueueSizeRef.current = firstAttemptCount || items.length;
      firstAttemptMissedRef.current = new Set();
      firstAttemptTimesRef.current = [];
      submittingRef.current = false;
      setQueue(items);
      setIndex(0);
      setRevealed(false);
      setResponseMs(0);
      setSessionCount(0);
      setRetryCount(0);
      setRequeueHint(null);
      setUndoStack([]);
      setSessionUniqueNums(
        Array.from(new Set(items.filter((it) => !it.isPadding).map((it) => it.peg.num)))
      );
      resetCardTimer();
    },
    [resetCardTimer]
  );

  const startQuestQueue = useCallback(
    (stage: DailyQuestStage, overrideNums?: string[]) => {
      const nums = overrideNums ?? stage.targetNums ?? [];
      const dir: Direction = stage.direction ?? 'forward';
      const baseItems: QueueItem[] = nums
        .map((n) => pegMap.get(n))
        .filter((p): p is MergedPeg => Boolean(p))
        .map((peg) => ({ peg, direction: dir }));

      let items = baseItems;
      if (!overrideNums && stage.isNewLearning && baseItems.length > 2) {
        const now = Date.now();
        const unseenBatch: QueueItem[] = [];
        const learnedBatch: QueueItem[] = [];
        for (const it of baseItems) {
          const m = computePegMastery(
            it.peg.num,
            stage.track,
            dir,
            cards,
            reviewLogs,
            settings.targetResponseMs,
            now,
            it.peg.flaggedWeakTracks[stage.track],
            pegResetAt,
            cardLogIndex,
            progressResetAt,
            settings.targetRetention
          );
          if (m.reps === 0) {
            unseenBatch.push(it);
          } else {
            learnedBatch.push(it);
          }
        }
        items = [
          ...buildTwoPhaseNewQueue(unseenBatch, 5, `quest-new:${stage.track}:${stage.id}`),
          ...learnedBatch,
        ];
      }

      isMistakeRetryRef.current = Boolean(overrideNums);
      setActiveQuest(stage);
      setQuestResult(null);
      setQuestMissedNums([]);
      setTrack(stage.track);
      setDirMode(dir);
      setScope(stage.groupId ?? 'smart');
      resetQueueSession(items);
    },
    [
      cardLogIndex,
      cards,
      pegMap,
      pegResetAt,
      progressResetAt,
      resetQueueSession,
      reviewLogs,
      settings.targetResponseMs,
      settings.targetRetention,
    ]
  );

  // Sync with launch intents from Dashboard / Heatmap / History
  useEffect(() => {
    if (trainIntent.subTab !== 'flashcard') return;
    if (trainIntent.nonce === handledIntentNonceRef.current) return;

    handledIntentNonceRef.current = trainIntent.nonce;
    if (trainIntent.questStage && trainIntent.questStage.category === 'flashcard') {
      startQuestQueue(trainIntent.questStage);
      return;
    }

    setActiveQuest(null);
    setQuestResult(null);
    const t = trainIntent.track ?? track;
    const d = trainIntent.direction ?? dirMode;
    const s = trainIntent.groupId ?? scope;
    setTrack(t);
    setDirMode(d);
    setScope(s);
    const built = buildQueue(t, d, s, trainIntent.specificNums);
    resetQueueSession(built);
  }, [
    buildQueue,
    dirMode,
    resetQueueSession,
    scope,
    startQuestQueue,
    track,
    trainIntent,
  ]);

  // Initial queue if empty on first mount
  useEffect(() => {
    if (handledIntentNonceRef.current === 0 && queue.length === 0 && pegs.length > 0) {
      handledIntentNonceRef.current = -1;
      resetQueueSession(buildQueue(track, dirMode, scope));
    }
  }, [buildQueue, dirMode, pegs.length, queue.length, resetQueueSession, scope, track]);

  const currentItem = queue[index];
  const finished = index >= queue.length;

  // Hide mobile bottom nav bar while actively answering cards to prevent misclicks
  useEffect(() => {
    setMobileTrainingActive(!finished && Boolean(currentItem));
    return () => setMobileTrainingActive(false);
  }, [currentItem, finished, setMobileTrainingActive]);

  // Reset card timestamp whenever a new unrevealed card is displayed (zero React state interval!)
  useEffect(() => {
    if (revealed || finished || !currentItem) return;
    resetCardTimer();
  }, [currentItem, finished, index, resetCardTimer, revealed]);

  const handleReveal = useCallback(() => {
    if (revealed || finished || !currentItem) return;
    const elapsed = readCardElapsedMs();
    setResponseMs(elapsed);
    setRevealed(true);
    setRequeueHint(null);

    if (settings.ttsAutoPlay && (track === 'en' || track === 'both')) {
      const live = pegMap.get(currentItem.peg.num) ?? currentItem.peg;
      speakEnglishWord(live.enWord, {
        rate: settings.ttsRate,
        voiceName: settings.ttsVoiceName,
      });
    }
  }, [
    currentItem,
    finished,
    pegMap,
    readCardElapsedMs,
    revealed,
    settings.ttsAutoPlay,
    settings.ttsRate,
    settings.ttsVoiceName,
    track,
  ]);

  const autoPassRating: 2 | 3 | 4 = useMemo(() => {
    const r = suggestRatingByResponseMs(responseMs, settings.targetResponseMs);
    return r === 4 ? 4 : r === 3 ? 3 : 2;
  }, [responseMs, settings.targetResponseMs]);

  const handleJudge = useCallback(
    async (passed: boolean) => {
      if (!revealed || !currentItem || submittingRef.current) return;
      submittingRef.current = true;
      try {
        const snapshotBase = {
          index,
          queue,
          responseMs,
          sessionCount,
          retryCount,
          requeueHint,
          questMissedNums,
          firstAttemptMissed: Array.from(firstAttemptMissedRef.current),
          firstAttemptTimes: [...firstAttemptTimesRef.current],
        };

        const isSilentPaddingPass = Boolean(currentItem.isPadding && passed);
        let reviewLogId: string | null = null;

        if (!isSilentPaddingPass) {
          const rating: RatingLevel = passed ? autoPassRating : 1;
          const log = await recordReview({
            num: currentItem.peg.num,
            track,
            direction: currentItem.direction,
            rating,
            responseMs,
            mode: 'flashcard',
            isRetry: Boolean(currentItem.isRetry && !currentItem.isPadding),
          });
          reviewLogId = log.id;
          setSessionCount((c) => c + 1);
        }

        const itemKey = `${currentItem.peg.num}:${currentItem.direction}`;
        if (!currentItem.isRetry && !currentItem.isPadding) {
          firstAttemptTimesRef.current.push(responseMs);
          if (!passed) {
            firstAttemptMissedRef.current.add(itemKey);
            setQuestMissedNums((prev) =>
              prev.includes(currentItem.peg.num) ? prev : [...prev, currentItem.peg.num]
            );
          }
        }

        let nextQueueLen = queue.length;
        if (!passed) {
          const spaced = insertRetryWithSpacing({
            queue,
            currentIndex: index,
            failedItem: currentItem,
            paddingPool,
          });
          nextQueueLen = spaced.nextQueue.length;
          setQueue(spaced.nextQueue);
          setRetryCount((n) => n + 1);
          setRequeueHint(`数字 ${currentItem.peg.num} 将在稍后间隔重练`);
        } else {
          setRequeueHint(null);
        }

        const nextIdx = index + 1;
        if (nextIdx < nextQueueLen) {
          setUndoStack((prev) => [...prev, { reviewLogId, ...snapshotBase }]);
        } else {
          setUndoStack([]);
        }

        if (activeQuest && nextIdx >= nextQueueLen) {
          const totalInitial = initialQueueSizeRef.current || queue.length;
          const firstPassCorrect = Math.max(0, totalInitial - firstAttemptMissedRef.current.size);
          const medianMs = computeMedian(firstAttemptTimesRef.current);
          const completion = await completeDailyQuest(activeQuest, {
            totalItems: totalInitial,
            correctItems: firstPassCorrect,
            medianMs,
            isMistakeRetry: isMistakeRetryRef.current,
          });
          setQuestResult(completion);
        }

        resetCardTimer();
        setIndex(nextIdx);
        setRevealed(false);
      } catch (err) {
        toast(err instanceof Error ? err.message : '保存复习记录失败，请重试', 'error');
      } finally {
        submittingRef.current = false;
      }
    },
    [
      activeQuest,
      autoPassRating,
      completeDailyQuest,
      currentItem,
      index,
      paddingPool,
      questMissedNums,
      queue,
      recordReview,
      requeueHint,
      resetCardTimer,
      responseMs,
      retryCount,
      revealed,
      sessionCount,
      toast,
      track,
    ]
  );

  const handleUndo = useCallback(async () => {
    if (finished || undoStack.length === 0 || submittingRef.current) return;
    submittingRef.current = true;
    try {
      const entry = undoStack[undoStack.length - 1];
      if (entry.reviewLogId) {
        await undoReview(entry.reviewLogId);
      }
      firstAttemptMissedRef.current = new Set(entry.firstAttemptMissed);
      firstAttemptTimesRef.current = [...entry.firstAttemptTimes];
      setUndoStack((prev) => prev.slice(0, -1));
      setQueue(entry.queue);
      setIndex(entry.index);
      setResponseMs(entry.responseMs);
      setSessionCount(entry.sessionCount);
      setRetryCount(entry.retryCount);
      setRequeueHint(entry.requeueHint);
      setQuestMissedNums(entry.questMissedNums);
      setRevealed(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : '撤回记录失败，请重试', 'error');
    } finally {
      submittingRef.current = false;
    }
  }, [finished, toast, undoReview, undoStack]);

  const rebuildSession = useCallback(
    (nextTrack: Track, nextDir: DirectionSelection, nextScope: ScopeMode) => {
      setActiveQuest(null);
      setQuestResult(null);
      setTrack(nextTrack);
      setDirMode(nextDir);
      setScope(nextScope);
      resetQueueSession(buildQueue(nextTrack, nextDir, nextScope));
    },
    [buildQueue, resetQueueSession]
  );

  // Keep latest peg edits visible live on the current card via O(1) pegMap
  const livePeg = currentItem ? (pegMap.get(currentItem.peg.num) ?? currentItem.peg) : null;
  const isWeakInCurrentTrack = livePeg ? livePeg.flaggedWeakTracks[track] : false;

  useTrainingShortcuts({
    enabled: !finished && Boolean(livePeg),
    revealed,
    finished,
    onReveal: handleReveal,
    onPass: () => void handleJudge(true),
    onFail: () => void handleJudge(false),
    onUndo: undoStack.length > 0 ? () => void handleUndo() : undefined,
    onSpeak:
      livePeg && (track === 'en' || track === 'both')
        ? () =>
            speakEnglishWord(livePeg.enWord, {
              rate: settings.ttsRate,
              voiceName: settings.ttsVoiceName,
            })
        : undefined,
    onEdit: livePeg ? () => setEditingPegNum(livePeg.num) : undefined,
  });

  const cardTapProps = useCardTapZones({
    enabled: !finished && Boolean(livePeg),
    revealed,
    onReveal: handleReveal,
    onPass: () => void handleJudge(true),
    onFail: () => void handleJudge(false),
  });

  const currentCardState = currentItem
    ? cards[makeCardKey(currentItem.peg.num, track, currentItem.direction)]
    : undefined;

  const intervals = useMemo(
    () =>
      currentItem && revealed
        ? previewIntervals(currentCardState, new Date(), settings.targetRetention)
        : null,
    [currentCardState, currentItem, revealed, settings.targetRetention]
  );

  const isStageActive = !finished && Boolean(livePeg) && Boolean(currentItem);
  const showCardActionButtons = Boolean(settings.showCardActionButtons);

  return (
    <div
      className={
        isStageActive
          ? 'flex-1 min-h-0 flex flex-col gap-2 sm:gap-2.5'
          : 'space-y-2.5 sm:space-y-3'
      }
    >
      {/* Stage */}
      {finished || !livePeg || !currentItem ? (
        activeQuest && sessionCount > 0 ? (
          <QuestCompletionCard
            stage={activeQuest}
            completion={questResult}
            mistakeCount={questMissedNums.length}
            nextQuestTarget={getNextDailyQuest(activeQuest.track, activeQuest.id)}
            onNextStage={() => launchNextDailyQuest(activeQuest.track, activeQuest.id)}
            onBackToHub={() => returnToDashboardFromQuest(activeQuest.track)}
            onRetryMistakes={
              questMissedNums.length > 0
                ? () => startQuestQueue(activeQuest, questMissedNums)
                : undefined
            }
            onReplayStage={() => startQuestQueue(activeQuest)}
          />
        ) : (
          <>
            <TrainingFilterBar
              track={track}
              dirMode={dirMode}
              scope={scope}
              scopeCounts={scopeCounts}
              dailyNewLimit={settings.dailyNewLimit}
              onChange={rebuildSession}
            />
            <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-7 sm:p-8 text-center space-y-4">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                {sessionCount > 0 ? '本轮 FSRS 闪卡训练已完成！' : '当前筛选范围暂无待复习卡片'}
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                {sessionCount > 0
                  ? `本次共完成 ${sessionCount} 次回忆（${TRACK_LABELS[track]}：已学 ${scopeCounts.learned}/110，未学 ${scopeCounts.unseen} 个）。`
                  : `当前【${TRACK_LABELS[track]}】已学 ${scopeCounts.learned}/110、未学 ${scopeCounts.unseen} 个，可切换到「仅未学新桩」或「仅已学巩固」。`}
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {scopeCounts.unseen > 0 && (
                  <button
                    type="button"
                    onClick={() => rebuildSession(track, dirMode, 'unseen')}
                    className="touch-btn inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors cursor-pointer tabular-nums"
                  >
                    <Sparkles className="w-4 h-4" /> 继续学下一批{' '}
                    {Math.min(scopeCounts.unseen, settings.dailyNewLimit)} 个新桩
                  </button>
                )}
                {sessionUniqueNums.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      launchTrain({
                        subTab: 'speed',
                        track,
                        direction: dirForStats,
                        specificNums: sessionUniqueNums,
                      })
                    }
                    className="touch-btn inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 transition-colors cursor-pointer tabular-nums"
                  >
                    <Zap className="w-4 h-4" /> 用刚练的 {sessionUniqueNums.length} 桩跑竞速
                  </button>
                )}
                {scopeCounts.learned > 0 && (
                  <button
                    type="button"
                    onClick={() => rebuildSession(track, dirMode, 'learned')}
                    className="touch-btn inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer tabular-nums"
                  >
                    <RotateCcw className="w-4 h-4" /> 巩固已学桩（{scopeCounts.learned}）
                  </button>
                )}
              </div>
            </div>
          </>
        )
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2 sm:gap-2.5">
          {/* Row 2: Compact quest/filter bar + progress & timer + thin progress strip */}
          <div className="shrink-0 space-y-1.5">
            {activeQuest ? (
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 px-0.5 min-w-0">
                <QuestInlineBadge
                  stage={activeQuest}
                  detail={`${SHORT_TRACK_LABELS[track]} · ${currentItem.direction === 'forward' ? '正向' : '反向'}`}
                  desktopTitle={activeQuest.title}
                />
                <div className="shrink-0 flex items-center gap-2">
                  {retryCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold tabular-nums leading-tight">
                      +{retryCount}
                    </span>
                  )}
                  <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                    {formatPegSequenceIndex(index, queue.length)}/{queue.length}
                  </span>
                  {settings.showTimerDuringCard && (
                    <LiveElapsedTimer
                      key={`${index}-${currentItem.peg.num}-${sessionCount}`}
                      running={!revealed && !finished}
                      startedAtRef={cardShownAtRef}
                      pausedAtRef={cardPausedAtRef}
                      frozenMs={responseMs}
                      targetMs={settings.targetResponseMs}
                      showIcon
                      className="text-xs text-slate-500 dark:text-slate-400"
                    />
                  )}
                </div>
              </div>
            ) : (
              <TrainingFilterBar
                track={track}
                dirMode={dirMode}
                scope={scope}
                scopeCounts={scopeCounts}
                dailyNewLimit={settings.dailyNewLimit}
                onChange={rebuildSession}
                rightSlot={
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {dirMode === 'mixed' && (
                      <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-[10px] font-semibold leading-tight">
                        {currentItem.direction === 'forward' ? '正' : '反'}
                      </span>
                    )}
                    {retryCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold tabular-nums leading-tight">
                        +{retryCount}
                      </span>
                    )}
                    <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                      {formatPegSequenceIndex(index, queue.length)}/{queue.length}
                    </span>
                    {settings.showTimerDuringCard && (
                      <LiveElapsedTimer
                        key={`${index}-${currentItem.peg.num}-${sessionCount}`}
                        running={!revealed && !finished}
                        startedAtRef={cardShownAtRef}
                        pausedAtRef={cardPausedAtRef}
                        frozenMs={responseMs}
                        targetMs={settings.targetResponseMs}
                        showIcon
                        className="text-xs text-slate-500 dark:text-slate-400"
                      />
                    )}
                  </div>
                }
              />
            )}

            {/* Progress strip */}
            <div className="h-1 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-600 transition-all duration-300"
                style={{
                  width: `${Math.min(100, ((index + (revealed ? 1 : 0)) / Math.max(1, queue.length)) * 100)}%`,
                }}
              />
            </div>
          </div>

          {/* Full-height Main Card — stable frame + anchored upper prompt + lower reveal */}
          <div
            {...cardTapProps}
            className="flex-1 min-h-0 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 flex flex-col overflow-hidden cursor-pointer select-none touch-manipulation"
          >
            {/* Fixed-height card top bar (retry badge, requeue hint, utility buttons) */}
            <div
              data-no-back-tap="true"
              className="shrink-0 h-11 px-3.5 pt-2 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {currentItem.isRetry && !currentItem.isPadding && (
                  <span className="shrink-0 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/25">
                    巩固复测
                  </span>
                )}
                {requeueHint && (
                  <span className="truncate px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                    ↩ {requeueHint}
                  </span>
                )}
              </div>

              <div className="shrink-0 flex items-center gap-1.5">
                {undoStack.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleUndo();
                    }}
                    title="撤回上一张判定 (快捷键 Z / ⌘Z)"
                    aria-label="撤回上一张判定"
                    className="touch-btn inline-flex items-center gap-1 p-2 rounded-xl border border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1e293b] hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                  >
                    <Undo2 className="w-4 h-4" />
                    <kbd className="desktop-kbd">Z</kbd>
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void togglePegWeakTrack(livePeg.num, track).then((nowWeak) => {
                      toast(
                        nowWeak
                          ? `已将 ${livePeg.num} 标为【${TRACK_LABELS[track]}】弱桩`
                          : `已取消 ${livePeg.num} 的【${TRACK_LABELS[track]}】弱桩标记`,
                        'info'
                      );
                    });
                  }}
                  title={`标记/取消【${TRACK_LABELS[track]}】弱桩`}
                  aria-label="标记或取消弱桩"
                  className={`touch-btn p-2 rounded-xl border transition-colors cursor-pointer ${
                    isWeakInCurrentTrack
                      ? 'bg-rose-500/10 text-rose-600 border-rose-500/25 dark:text-rose-400'
                      : 'border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1e293b]'
                  }`}
                >
                  <Flag className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingPegNum(livePeg.num);
                  }}
                  title="编辑笔记与配图 (快捷键 N)"
                  aria-label="编辑笔记与配图"
                  className="touch-btn inline-flex items-center gap-1 p-2 rounded-xl border border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1e293b] hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                >
                  <PencilLine className="w-4 h-4" />
                  <kbd className="desktop-kbd">N</kbd>
                </button>
              </div>
            </div>

            {/* Scrollable interior */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 pb-5 flex flex-col items-center text-center">
              {/* Upper prompt zone (stays anchored before & after reveal) */}
              <div className="w-full pt-4 sm:pt-7 pb-2 shrink-0 flex flex-col items-center">
                <PegFrontFace
                  peg={livePeg}
                  track={track}
                  direction={currentItem.direction}
                  revealed={revealed}
                  ttsRate={settings.ttsRate}
                  ttsVoiceName={settings.ttsVoiceName}
                />
              </div>

              {/* Lower reveal zone */}
              <div className="w-full flex-1 flex flex-col items-center justify-start">
                {revealed ? (
                  <>
                    <PegRevealFace
                      peg={livePeg}
                      track={track}
                      direction={currentItem.direction}
                      ttsRate={settings.ttsRate}
                      ttsVoiceName={settings.ttsVoiceName}
                    />

                    {/* Response time auto-proficiency pill */}
                    <div className="mt-3.5 flex items-center justify-center gap-2 text-xs">
                      <span
                        className={`inline-flex flex-wrap items-center justify-center gap-1 px-2.5 py-1 rounded-lg border font-mono font-semibold tabular-nums ${AUTO_RATING_META[autoPassRating].badgeCls}`}
                      >
                        <Sparkles className="w-3 h-3" />
                        耗时 {(responseMs / 1000).toFixed(2)}s · 自动判定：
                        {AUTO_RATING_META[autoPassRating].label}
                        {!showCardActionButtons && intervals ? ` · 下次 ${intervals[autoPassRating]}` : ''}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="mt-8 inline-flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
                    <Eye className="w-4 h-4" />
                    <span>点击卡片翻面核对</span>
                    <kbd className="desktop-kbd ml-1">Space</kbd>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bottom viewport-locked controls — exact identical 68px height before & after reveal */}
          {showCardActionButtons && (
            <div className="shrink-0">
              {!revealed ? (
                <button
                  type="button"
                  onClick={handleReveal}
                  className="touch-btn w-full h-[68px] px-4 rounded-2xl border border-indigo-600 bg-indigo-600 text-white font-semibold text-base hover:bg-indigo-700 active:scale-[0.99] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>翻面核对</span>
                  <kbd className="desktop-kbd bg-indigo-500/40 border-indigo-300/40 text-white">
                    Space
                  </kbd>
                </button>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleJudge(false)}
                    className="touch-btn h-[68px] px-3 rounded-2xl flex flex-col items-center justify-center bg-rose-50/80 text-rose-700 border border-rose-200/90 hover:bg-rose-100/80 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/70 dark:hover:bg-rose-950/70 font-bold active:scale-[0.98] transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 text-base">
                      <X className="w-5 h-5" /> 没想起
                      <kbd className="desktop-kbd">1</kbd>
                    </span>
                    <span className="text-[11px] font-medium opacity-75 mt-0.5 tabular-nums">
                      加入队尾重练{intervals ? ` · ${intervals[1]}` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleJudge(true)}
                    className="touch-btn h-[68px] px-3 rounded-2xl flex flex-col items-center justify-center bg-emerald-600 text-white border border-emerald-600 hover:bg-emerald-700 font-bold active:scale-[0.98] transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 text-base">
                      <Check className="w-5 h-5" /> 想起来了
                      <kbd className="desktop-kbd bg-emerald-500/40 border-emerald-300/40 text-white">
                        Space
                      </kbd>
                    </span>
                    <span className="text-[11px] font-medium text-emerald-100 mt-0.5 tabular-nums">
                      {(responseMs / 1000).toFixed(2)}s {AUTO_RATING_META[autoPassRating].label}
                      {intervals ? ` · 下次 ${intervals[autoPassRating]}` : ''}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
