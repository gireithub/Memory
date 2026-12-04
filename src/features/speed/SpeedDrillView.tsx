import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Flame, PencilLine, Play, RotateCcw, Trophy, Undo2, X, Zap } from 'lucide-react';
import { LiveElapsedTimer } from '../../components/LiveElapsedTimer';
import { PegFrontFace, PegRevealFace } from '../../components/PegCardFaces';
import { QuestCompletionCard, QuestInlineBadge } from '../../components/QuestStageChrome';
import {
  DirectionSegmentedControl,
  TrackSegmentedControl,
} from '../../components/TrackDirectionBar';
import type { DailyQuestStage } from '../../core/dailyQuests';
import { insertRetryWithSpacing } from '../../core/cognitiveScheduler';
import { computeMedian, computePegMastery } from '../../core/fsrsEngine';
import { formatPegSequenceIndex, PEG_GROUPS } from '../../core/pegParser';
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

interface SpeedDeckItem {
  peg: MergedPeg;
  direction: Direction;
  isRetry?: boolean;
  isPadding?: boolean;
}

interface SpeedResultItem {
  peg: MergedPeg;
  responseMs: number;
  passed: boolean;
}

interface SpeedUndoEntry {
  reviewLogId: string | null;
  idx: number;
  deck: SpeedDeckItem[];
  responseMs: number;
  firstAttemptResults: SpeedResultItem[];
  retryCount: number;
  requeueHint: string | null;
}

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

export const SpeedDrillView: React.FC = () => {
  const pegs = usePegStore((s) => s.pegs);
  const pegMap = usePegStore((s) => s.pegMap);
  const flagPegsWeak = usePegStore((s) => s.flagPegsWeak);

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
  const returnToDashboardFromQuest = useUiStore((s) => s.returnToDashboardFromQuest);
  const setMobileTrainingActive = useUiStore((s) => s.setMobileTrainingActive);
  const editingPegNum = useUiStore((s) => s.editingPegNum);
  const setEditingPegNum = useUiStore((s) => s.setEditingPegNum);
  const toast = useUiStore((s) => s.toast);

  const [activeQuest, setActiveQuest] = useState<DailyQuestStage | null>(null);
  const [questResult, setQuestResult] = useState<DailyQuestCompletion | null>(null);
  const [track, setTrack] = useState<Track>(settings.primaryTrack);
  const [direction, setDirection] = useState<Direction>('forward');
  const [pool, setPool] = useState<string>('learned');
  const [count, setCount] = useState<number>(30);
  const [phase, setPhase] = useState<'setup' | 'running' | 'summary'>('setup');

  const [deck, setDeck] = useState<SpeedDeckItem[]>([]);
  const [initialDeckPegs, setInitialDeckPegs] = useState<MergedPeg[]>([]);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [responseMs, setResponseMs] = useState(0);
  const [firstAttemptResults, setFirstAttemptResults] = useState<SpeedResultItem[]>([]);
  const [retryCount, setRetryCount] = useState(0);
  const [requeueHint, setRequeueHint] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<SpeedUndoEntry[]>([]);

  const {
    startedAtRef: shownAtRef,
    pausedAtRef,
    resetTimer: resetSpeedTimer,
    readElapsedMs: readSpeedElapsedMs,
  } = usePauseableTimer(phase === 'running' && !revealed && Boolean(deck[idx]) && editingPegNum === null);
  const handledNonceRef = useRef<number>(0);
  const isMistakeRetryRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const roundIdRef = useRef<number>(0);

  const poolStats = useMemo(() => {
    const now = Date.now();
    const learned: MergedPeg[] = [];
    const unseen: MergedPeg[] = [];
    const weak: MergedPeg[] = [];
    const stale: MergedPeg[] = [];
    const familiar: MergedPeg[] = [];
    const groupLearned: Record<string, number> = {};

    for (const p of pegs) {
      const m = computePegMastery(
        p.num,
        track,
        direction,
        cards,
        reviewLogs,
        settings.targetResponseMs,
        now,
        p.flaggedWeakTracks[track],
        pegResetAt,
        cardLogIndex,
        progressResetAt,
        settings.targetRetention
      );
      if (m.reps > 0) {
        learned.push(p);
        groupLearned[p.group] = (groupLearned[p.group] ?? 0) + 1;
        if (m.status === 'reflex' || m.status === 'familiar') {
          familiar.push(p);
        }
      } else {
        unseen.push(p);
      }
      if (m.status === 'weak' || m.status === 'slow') {
        weak.push(p);
      } else if (m.status === 'stale') {
        stale.push(p);
      }
    }
    return { learned, unseen, weak, stale, familiar, groupLearned };
  }, [
    cardLogIndex,
    cards,
    direction,
    pegResetAt,
    pegs,
    progressResetAt,
    reviewLogs,
    settings.targetResponseMs,
    settings.targetRetention,
    track,
  ]);

  // If user has 0 learned pegs in this track on setup, fall back gracefully to 'all'
  useEffect(() => {
    if (phase === 'setup' && pool === 'learned' && poolStats.learned.length === 0) {
      setPool('all');
    }
  }, [phase, pool, poolStats.learned.length]);

  const startRound = useCallback(
    (
      items: MergedPeg[],
      nextTrack = track,
      nextDir = direction,
      options?: { preserveOrder?: boolean; keepQuest?: boolean }
    ) => {
      if (items.length === 0) return;
      roundIdRef.current += 1;
      if (!options?.keepQuest) {
        isMistakeRetryRef.current = false;
        setActiveQuest(null);
        setQuestResult(null);
      }
      const ordered = options?.preserveOrder ? [...items] : shuffleArray(items);
      submittingRef.current = false;
      setTrack(nextTrack);
      setDirection(nextDir);
      setInitialDeckPegs(ordered);
      setDeck(ordered.map((peg) => ({ peg, direction: nextDir })));
      setIdx(0);
      setRevealed(false);
      setResponseMs(0);
      setFirstAttemptResults([]);
      setRetryCount(0);
      setRequeueHint(null);
      setUndoStack([]);
      setPhase('running');
      resetSpeedTimer();
    },
    [direction, resetSpeedTimer, track]
  );

  // Hide bottom tab bar on mobile during active speed drill
  useEffect(() => {
    setMobileTrainingActive(phase === 'running');
    return () => setMobileTrainingActive(false);
  }, [phase, setMobileTrainingActive]);

  // Support deep launch from Daily Quests / Dashboard / Heatmap / History
  useEffect(() => {
    if (trainIntent.subTab !== 'speed' || trainIntent.nonce === handledNonceRef.current) return;
    handledNonceRef.current = trainIntent.nonce;
    const t = trainIntent.track ?? track;
    const d = trainIntent.direction ?? direction;
    setTrack(t);
    setDirection(d);
    if (trainIntent.questStage && trainIntent.questStage.category === 'speed') {
      isMistakeRetryRef.current = false;
      setActiveQuest(trainIntent.questStage);
      setQuestResult(null);
      const nums = trainIntent.questStage.targetNums ?? [];
      const selected = nums
        .map((n) => pegMap.get(n))
        .filter((p): p is MergedPeg => Boolean(p));
      if (selected.length > 0) {
        startRound(selected, t, d, {
          preserveOrder: Boolean(trainIntent.questStage.preserveOrder),
          keepQuest: true,
        });
      }
      return;
    }

    setActiveQuest(null);
    setQuestResult(null);
    if (trainIntent.specificNums && trainIntent.specificNums.length > 0) {
      const selected = trainIntent.specificNums
        .map((n) => pegMap.get(n))
        .filter((p): p is MergedPeg => Boolean(p));
      if (selected.length > 0) {
        startRound(selected, t, d);
      }
    } else if (trainIntent.groupId) {
      setPool(trainIntent.groupId);
      setPhase('setup');
    }
  }, [direction, pegMap, startRound, track, trainIntent]);

  const candidatePegs = useMemo(() => {
    if (pool === 'all') return pegs;
    if (pool === 'learned') return poolStats.learned;
    if (pool === 'unseen') return poolStats.unseen;
    if (pool === 'weak') return poolStats.weak;
    if (pool === 'stale') return poolStats.stale;
    return pegs.filter((p) => p.group === pool);
  }, [pegs, pool, poolStats.learned, poolStats.stale, poolStats.unseen, poolStats.weak]);

  const currentItem = deck[idx];
  const current = currentItem ? (pegMap.get(currentItem.peg.num) ?? currentItem.peg) : undefined;

  // Reset high-precision start timestamp on each new unrevealed card (zero setInterval!)
  const currentNum = current?.num;
  useEffect(() => {
    if (phase !== 'running' || revealed || !currentNum) return;
    resetSpeedTimer();
  }, [currentNum, idx, phase, resetSpeedTimer, revealed]);

  const handleReveal = useCallback(() => {
    if (phase !== 'running' || revealed || !current) return;
    const ms = readSpeedElapsedMs();
    setResponseMs(ms);
    setRevealed(true);
    setRequeueHint(null);
    if (settings.ttsAutoPlay && (track === 'en' || track === 'both')) {
      speakEnglishWord(current.enWord, { rate: settings.ttsRate, voiceName: settings.ttsVoiceName });
    }
  }, [
    current,
    phase,
    readSpeedElapsedMs,
    revealed,
    settings.ttsAutoPlay,
    settings.ttsRate,
    settings.ttsVoiceName,
    track,
  ]);

  const handleJudge = useCallback(
    async (passed: boolean) => {
      if (phase !== 'running' || !revealed || !currentItem || submittingRef.current) return;
      submittingRef.current = true;
      try {
        const snapshotBase = {
          idx,
          deck,
          responseMs,
          firstAttemptResults,
          retryCount,
          requeueHint,
        };

        const peg = pegMap.get(currentItem.peg.num) ?? currentItem.peg;
        const isSilentPaddingPass = Boolean(currentItem.isPadding && passed);
        let reviewLogId: string | null = null;

        if (!isSilentPaddingPass) {
          const target = settings.targetResponseMs;
          let rating: RatingLevel = 1;
          if (passed) {
            rating = responseMs <= target ? 4 : responseMs <= target * 2 ? 3 : 2;
          }

          const log = await recordReview({
            num: peg.num,
            track,
            direction,
            rating,
            responseMs,
            mode: 'speed',
            isRetry: Boolean(currentItem.isRetry && !currentItem.isPadding),
          });
          reviewLogId = log.id;
        }

        let nextFirstResults = firstAttemptResults;
        if (!currentItem.isRetry && !currentItem.isPadding) {
          nextFirstResults = [...firstAttemptResults, { peg, responseMs, passed }];
          setFirstAttemptResults(nextFirstResults);
        }

        let nextDeckLen = deck.length;
        if (!passed) {
          const spaced = insertRetryWithSpacing({
            queue: deck,
            currentIndex: idx,
            failedItem: { peg, direction, isRetry: true },
            paddingPool: poolStats.familiar,
          });
          nextDeckLen = spaced.nextQueue.length;
          setDeck(spaced.nextQueue);
          setRetryCount((n) => n + 1);
          setRequeueHint(`数字 ${peg.num} 将在稍后间隔重练`);
        } else {
          setRequeueHint(null);
        }

        if (idx + 1 >= nextDeckLen) {
          setUndoStack([]);
          setPhase('summary');
          if (activeQuest) {
            const capturedRoundId = roundIdRef.current;
            const passedCount = nextFirstResults.filter((r) => r.passed).length;
            const medianMs = computeMedian(nextFirstResults.map((r) => r.responseMs));
            void completeDailyQuest(activeQuest, {
              totalItems: nextFirstResults.length,
              correctItems: passedCount,
              medianMs,
              isMistakeRetry: isMistakeRetryRef.current,
            })
              .then((res) => {
                if (roundIdRef.current === capturedRoundId) {
                  setQuestResult(res);
                }
              })
              .catch((err) => {
                toast(err instanceof Error ? err.message : '闯关成绩保存失败', 'error');
              });
          }
        } else {
          setUndoStack((prev) => [...prev, { reviewLogId, ...snapshotBase }]);
          resetSpeedTimer();
          setIdx((i) => i + 1);
          setRevealed(false);
        }
      } catch (err) {
        toast(err instanceof Error ? err.message : '保存竞速记录失败，请重试', 'error');
      } finally {
        submittingRef.current = false;
      }
    },
    [
      activeQuest,
      completeDailyQuest,
      currentItem,
      deck,
      direction,
      firstAttemptResults,
      idx,
      pegMap,
      phase,
      poolStats.familiar,
      recordReview,
      requeueHint,
      resetSpeedTimer,
      responseMs,
      retryCount,
      revealed,
      settings.targetResponseMs,
      toast,
      track,
    ]
  );

  const handleUndo = useCallback(async () => {
    if (phase !== 'running' || undoStack.length === 0 || submittingRef.current) return;
    submittingRef.current = true;
    try {
      const entry = undoStack[undoStack.length - 1];
      if (entry.reviewLogId) {
        await undoReview(entry.reviewLogId);
      }
      setUndoStack((prev) => prev.slice(0, -1));
      setDeck(entry.deck);
      setIdx(entry.idx);
      setResponseMs(entry.responseMs);
      setFirstAttemptResults(entry.firstAttemptResults);
      setRetryCount(entry.retryCount);
      setRequeueHint(entry.requeueHint);
      setRevealed(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : '撤回记录失败，请重试', 'error');
    } finally {
      submittingRef.current = false;
    }
  }, [phase, toast, undoReview, undoStack]);

  useTrainingShortcuts({
    enabled: phase === 'running' && Boolean(current),
    revealed,
    finished: phase !== 'running',
    onReveal: handleReveal,
    onPass: () => void handleJudge(true),
    onFail: () => void handleJudge(false),
    onUndo: undoStack.length > 0 ? () => void handleUndo() : undefined,
    onSpeak:
      current && (track === 'en' || track === 'both')
        ? () =>
            speakEnglishWord(current.enWord, {
              rate: settings.ttsRate,
              voiceName: settings.ttsVoiceName,
            })
        : undefined,
    onEdit: current ? () => setEditingPegNum(current.num) : undefined,
  });

  const cardTapProps = useCardTapZones({
    enabled: phase === 'running' && Boolean(current),
    revealed,
    onReveal: handleReveal,
    onPass: () => void handleJudge(true),
    onFail: () => void handleJudge(false),
  });

  const summaryStats = useMemo(() => {
    if (firstAttemptResults.length === 0) return null;
    const times = firstAttemptResults.map((r) => r.responseMs).sort((a, b) => a - b);
    const median = computeMedian(times) ?? 0;
    const p90 = times[Math.min(times.length - 1, Math.floor(times.length * 0.9))];
    const passedCount = firstAttemptResults.filter((r) => r.passed).length;
    const reflexCount = firstAttemptResults.filter(
      (r) => r.passed && r.responseMs <= settings.targetResponseMs
    ).length;
    const slowest = [...firstAttemptResults]
      .sort((a, b) => (a.passed === b.passed ? b.responseMs - a.responseMs : a.passed ? 1 : -1))
      .slice(0, 10);
    return {
      median,
      p90,
      passRate: Math.round((passedCount / firstAttemptResults.length) * 100),
      reflexRate: Math.round((reflexCount / firstAttemptResults.length) * 100),
      slowest,
      missedNums: firstAttemptResults.filter((r) => !r.passed).map((r) => r.peg.num),
    };
  }, [firstAttemptResults, settings.targetResponseMs]);

  if (phase === 'setup') {
    const effectiveCount = Math.min(count, candidatePegs.length);
    return (
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                条件反射竞速
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                目标：在 {(settings.targetResponseMs / 1000).toFixed(1)}s 内大脑自动弹出画面，错题自动加入队尾重练
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100/90 dark:bg-[#1e293b]/70 border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
            <span>已学 {poolStats.learned.length}/110</span>
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
              未学 {poolStats.unseen.length}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              训练体系
            </label>
            <TrackSegmentedControl
              value={track}
              onChange={setTrack}
              includeBoth
              size="md"
              className="w-full grid grid-cols-3"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              回忆方向
            </label>
            <DirectionSegmentedControl
              value={direction}
              onChange={setDirection}
              includeMixed={false}
              size="md"
              className="w-full grid grid-cols-2"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              抽题池（按【{TRACK_LABELS[track]}】区分已学 / 未学）
            </label>
            <select
              value={pool}
              onChange={(e) => {
                setPool(e.target.value);
                e.currentTarget.blur();
              }}
              className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0b1120] px-3 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
            >
              <option value="learned">仅已学桩（{poolStats.learned.length} 个）</option>
              <option value="unseen">仅未学新桩（{poolStats.unseen.length} 个）</option>
              <option value="weak">
                仅【{TRACK_LABELS[track]}】红/橙慢桩与弱桩（{poolStats.weak.length} 个）
              </option>
              <option value="stale">
                仅久未复习/衰减桩（{poolStats.stale.length} 个）
              </option>
              <option value="all">全部 110 桩</option>
              {PEG_GROUPS.map((g) => {
                const gCount = poolStats.groupLearned[g.id] ?? 0;
                const tag = gCount >= 10 ? '✓ 已学完' : gCount === 0 ? '未学' : `已学 ${gCount}/10`;
                return (
                  <option key={g.id} value={g.id}>
                    分组：{g.label}（{tag}）
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              单轮题量
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {[10, 30, 50, 110].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  className={`touch-btn py-2 rounded-xl text-sm font-semibold border transition-colors cursor-pointer tabular-nums ${
                    count === n
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-[#0b1120] text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {n === 110 ? '全量' : `${n} 题`}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={effectiveCount === 0}
          onClick={() => {
            const picked = shuffleArray(candidatePegs).slice(0, effectiveCount);
            startRound(picked);
          }}
          className="touch-btn w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-indigo-600 text-white font-semibold text-base hover:bg-indigo-700 disabled:opacity-40 transition-colors cursor-pointer tabular-nums"
        >
          <Play className="w-5 h-5" />
          {effectiveCount === 0
            ? pool === 'weak'
              ? '当前体系没有可刷的慢桩（太棒了！）'
              : '当前抽题池为空，请切换其他范围'
            : `开始竞速（${effectiveCount} 题）`}
        </button>
      </div>
    );
  }

  if (phase === 'summary' && summaryStats) {
    const failedPegs = firstAttemptResults.filter((r) => !r.passed).map((r) => r.peg);
    return (
      <div className="space-y-4">
        {activeQuest && (
          <QuestCompletionCard
            stage={activeQuest}
            completion={questResult}
            mistakeCount={failedPegs.length}
            nextQuestTarget={getNextDailyQuest(activeQuest.track, activeQuest.id)}
            onNextStage={() => launchNextDailyQuest(activeQuest.track, activeQuest.id)}
            onBackToHub={() => returnToDashboardFromQuest(activeQuest.track)}
            onRetryMistakes={
              failedPegs.length > 0
                ? () => {
                    isMistakeRetryRef.current = true;
                    setQuestResult(null);
                    startRound(failedPegs, activeQuest.track, activeQuest.direction ?? 'forward', {
                      keepQuest: true,
                    });
                  }
                : undefined
            }
            onReplayStage={() => {
              const selected = (activeQuest.targetNums ?? [])
                .map((n) => pegMap.get(n))
                .filter((p): p is MergedPeg => Boolean(p));
              if (selected.length > 0) {
                isMistakeRetryRef.current = false;
                setQuestResult(null);
                startRound(selected, activeQuest.track, activeQuest.direction ?? 'forward', {
                  preserveOrder: Boolean(activeQuest.preserveOrder),
                  keepQuest: true,
                });
              }
            }}
          />
        )}

        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Trophy className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                  竞速体检报告（{TRACK_LABELS[track]}）
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  共完成 {firstAttemptResults.length} 桩
                  {retryCount > 0 ? `（含 ${retryCount} 次队尾重练全部过关）` : ''} · 已自动写入热力图
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                isMistakeRetryRef.current = false;
                setActiveQuest(null);
                setQuestResult(null);
                setPhase('setup');
              }}
              className="touch-btn px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              返回配置
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/55 border border-slate-200/80 dark:border-slate-800 p-3.5 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400">中位反应时</div>
              <div
                className={`text-2xl font-mono font-extrabold mt-1 tabular-nums ${
                  summaryStats.median <= settings.targetResponseMs
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {(summaryStats.median / 1000).toFixed(2)}s
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/55 border border-slate-200/80 dark:border-slate-800 p-3.5 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400">P90 反应时</div>
              <div className="text-2xl font-mono font-extrabold mt-1 text-slate-900 dark:text-slate-100 tabular-nums">
                {(summaryStats.p90 / 1000).toFixed(2)}s
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/55 border border-slate-200/80 dark:border-slate-800 p-3.5 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400">首答正确率</div>
              <div className="text-2xl font-mono font-extrabold mt-1 text-indigo-600 dark:text-indigo-400 tabular-nums">
                {summaryStats.passRate}%
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#1e293b]/55 border border-slate-200/80 dark:border-slate-800 p-3.5 text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                ≤{(settings.targetResponseMs / 1000).toFixed(1)}s 秒出率
              </div>
              <div className="text-2xl font-mono font-extrabold mt-1 text-emerald-600 dark:text-emerald-400 tabular-nums">
                {summaryStats.reflexRate}%
              </div>
            </div>
          </div>

          {/* Slowest Top 10 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h4 className="text-sm font-bold flex items-center gap-1.5 text-slate-900 dark:text-slate-100 tabular-nums">
                <Flame className="w-4 h-4 text-rose-500" /> 本轮最慢 / 卡壳 Top{' '}
                {summaryStats.slowest.length}
              </h4>
              {summaryStats.missedNums.length > 0 && (
                <button
                  type="button"
                  onClick={() => void flagPegsWeak(summaryStats.missedNums, track)}
                  className="touch-btn text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer tabular-nums"
                >
                  把 {summaryStats.missedNums.length} 个卡壳桩标为【{TRACK_LABELS[track]}】弱桩
                </button>
              )}
            </div>

            <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              {summaryStats.slowest.map((item) => (
                <div
                  key={`${item.peg.num}-${item.responseMs}`}
                  className="flex items-center justify-between px-3.5 py-2.5 text-sm bg-white dark:bg-[#111827]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 w-7 tabular-nums">
                      {item.peg.num}
                    </span>
                    <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                      {track === 'en'
                        ? `${item.peg.enWord} (${item.peg.enMeaning})`
                        : track === 'both'
                          ? `${item.peg.zhWord} / ${item.peg.enWord}`
                          : item.peg.zhWord}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!item.passed && (
                      <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300">
                        首答卡壳
                      </span>
                    )}
                    <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                      {(item.responseMs / 1000).toFixed(2)}s
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => startRound(summaryStats.slowest.map((s) => s.peg))}
              className="touch-btn flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-rose-600 text-white font-semibold hover:bg-rose-700 transition-colors cursor-pointer tabular-nums"
            >
              <Flame className="w-4 h-4" /> 一键轰炸 Top {summaryStats.slowest.length} 最慢桩
            </button>
            <button
              type="button"
              onClick={() => startRound(initialDeckPegs)}
              className="touch-btn inline-flex items-center justify-center gap-1.5 px-5 py-3.5 rounded-2xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" /> 再刷同批
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Running phase — 100dvh cockpit with self-contained leaf timer (0 parent re-renders)
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 sm:gap-2.5">
      <div className="shrink-0 space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 px-0.5 min-w-0">
          {activeQuest ? (
            <QuestInlineBadge
              stage={activeQuest}
              detail={`${SHORT_TRACK_LABELS[track]} · ${direction === 'forward' ? '正向' : '反向'}`}
              desktopTitle={activeQuest.title}
            />
          ) : (
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
              竞速 · {SHORT_TRACK_LABELS[track]} · {direction === 'forward' ? '正向' : '反向'}
            </span>
          )}
          <div className="shrink-0 flex items-center gap-2">
            {retryCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold tabular-nums leading-tight">
                +{retryCount}
              </span>
            )}
            <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
              {formatPegSequenceIndex(idx, deck.length)}/{deck.length}
            </span>
            <LiveElapsedTimer
              key={`${idx}-${current?.num ?? ''}`}
              running={phase === 'running' && !revealed}
              startedAtRef={shownAtRef}
              pausedAtRef={pausedAtRef}
              frozenMs={responseMs}
              targetMs={settings.targetResponseMs}
              colorByTarget
              className="text-xs sm:text-sm font-bold"
            />
          </div>
        </div>

        <div className="h-1 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-amber-500 transition-all duration-150"
            style={{
              width: `${((idx + (revealed ? 1 : 0)) / Math.max(1, deck.length)) * 100}%`,
            }}
          />
        </div>
      </div>

      {current && currentItem && (
        <div
          {...cardTapProps}
          className="flex-1 min-h-0 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 flex flex-col overflow-hidden cursor-pointer select-none touch-manipulation"
        >
          {/* Fixed-height card top bar (zero layout shift for retry / requeue badges & undo) */}
          <div
            data-no-back-tap="true"
            className="shrink-0 h-11 px-3.5 pt-2 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {currentItem.isRetry && !currentItem.isPadding && (
                <span className="shrink-0 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/25">
                  错题重练
                </span>
              )}
              {requeueHint && (
                <span className="truncate px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                  ↩ {requeueHint}
                </span>
              )}
            </div>
            <div className="shrink-0 flex items-center gap-1">
              {undoStack.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleUndo();
                  }}
                  title="撤回上一张判定 (快捷键 Z / ⌘Z)"
                  aria-label="撤回上一张判定"
                  className="touch-btn shrink-0 inline-flex items-center gap-1 p-2 rounded-xl border border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1e293b] hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                >
                  <Undo2 className="w-4 h-4" />
                  <kbd className="desktop-kbd">Z</kbd>
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingPegNum(current.num);
                }}
                title="编辑桩词 / 笔记 / 配图 (快捷键 N)"
                aria-label="编辑当前数字桩"
                className="touch-btn shrink-0 inline-flex items-center gap-1 p-2 rounded-xl border border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1e293b] hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
              >
                <PencilLine className="w-4 h-4" />
                <kbd className="desktop-kbd">N</kbd>
              </button>
            </div>
          </div>

          {/* Scrollable interior: anchored upper prompt + lower reveal */}
          <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 pb-5 flex flex-col items-center text-center">
            <div className="w-full pt-4 sm:pt-7 pb-2 shrink-0 flex flex-col items-center">
              <PegFrontFace
                peg={current}
                track={track}
                direction={direction}
                revealed={revealed}
                ttsRate={settings.ttsRate}
                ttsVoiceName={settings.ttsVoiceName}
              />
            </div>

            <div className="w-full flex-1 flex flex-col items-center justify-start">
              {revealed && (
                <PegRevealFace
                  peg={current}
                  track={track}
                  direction={direction}
                  ttsRate={settings.ttsRate}
                  ttsVoiceName={settings.ttsVoiceName}
                  showMedia={false}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {Boolean(settings.showCardActionButtons) && (
        <div className="shrink-0">
          {!revealed ? (
            <button
              type="button"
              onClick={handleReveal}
              className="touch-btn w-full h-[68px] px-4 rounded-2xl border border-indigo-600 bg-indigo-600 text-white font-semibold text-base hover:bg-indigo-700 active:scale-[0.99] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>秒停计时并翻面</span>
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
                  <X className="w-5 h-5" /> 卡壳
                  <kbd className="desktop-kbd">1</kbd>
                </span>
                <span className="text-[11px] font-medium opacity-75 mt-0.5">加入队尾重练</span>
              </button>
              <button
                type="button"
                onClick={() => void handleJudge(true)}
                className="touch-btn h-[68px] px-3 rounded-2xl flex flex-col items-center justify-center bg-emerald-600 text-white border border-emerald-600 font-bold hover:bg-emerald-700 active:scale-[0.98] transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 text-base">
                  <Check className="w-5 h-5" /> 过关
                  <kbd className="desktop-kbd bg-emerald-500/40 border-emerald-300/40 text-white">
                    Space
                  </kbd>
                </span>
                <span className="text-[11px] font-medium text-emerald-100 mt-0.5 tabular-nums">
                  {(responseMs / 1000).toFixed(2)}s{' '}
                  {responseMs <= settings.targetResponseMs
                    ? '秒出'
                    : responseMs <= settings.targetResponseMs * 2
                      ? '想起'
                      : '卡顿'}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
