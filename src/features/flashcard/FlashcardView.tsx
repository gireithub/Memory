import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Eye,
  Flag,
  PencilLine,
  RotateCcw,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { PegFrontFace, PegRevealFace } from '../../components/PegCardFaces';
import { QuestActiveBanner, QuestCompletionCard } from '../../components/QuestStageChrome';
import { useApp } from '../../context/AppContext';
import type { DailyQuestStage } from '../../core/dailyQuests';
import {
  computeMedian,
  computePegMastery,
  makeCardKey,
  normalizeFsrsCard,
  previewIntervals,
  suggestRatingByResponseMs,
} from '../../core/fsrsEngine';
import { PEG_GROUPS } from '../../core/pegParser';
import { speakEnglishWord } from '../../core/tts';
import type {
  DailyQuestCompletion,
  Direction,
  MergedPeg,
  RatingLevel,
  Track,
} from '../../types/peg';

type ScopeMode = 'smart' | 'unseen' | 'learned' | 'weak' | string;
type DirectionSelection = Direction | 'mixed';

interface QueueItem {
  peg: MergedPeg;
  direction: Direction;
  isRetry?: boolean;
}

const AUTO_RATING_META: Record<2 | 3 | 4, { label: string; badgeCls: string }> = {
  4: {
    label: '秒出',
    badgeCls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  },
  3: {
    label: '想起',
    badgeCls: 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300',
  },
  2: {
    label: '卡顿',
    badgeCls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  },
};

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

export const FlashcardView: React.FC = () => {
  const {
    pegs,
    cards,
    reviewLogs,
    pegResetAt,
    settings,
    trainIntent,
    recordReview,
    completeDailyQuest,
    launchNextDailyQuest,
    launchTrain,
    setActiveTab,
    setMobileTrainingActive,
    togglePegWeakTrack,
    setEditingPegNum,
    toast,
  } = useApp();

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
  const [liveMs, setLiveMs] = useState(0);
  const [sessionCount, setSessionCount] = useState(0);
  const [sessionUniqueNums, setSessionUniqueNums] = useState<string[]>([]);
  const [retryCount, setRetryCount] = useState(0);
  const [requeueHint, setRequeueHint] = useState<string | null>(null);

  const cardShownAtRef = useRef<number>(performance.now());
  const handledIntentNonceRef = useRef<number>(0);
  const initialQueueSizeRef = useRef<number>(0);
  const firstAttemptMissedRef = useRef<Set<string>>(new Set());
  const firstAttemptTimesRef = useRef<number[]>([]);
  const isMistakeRetryRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);

  const dirForStats: Direction = dirMode === 'reverse' ? 'reverse' : 'forward';

  // Live learned / unseen / weak / group counts for current track & direction
  const scopeCounts = useMemo(() => {
    const now = Date.now();
    let learned = 0;
    let unseen = 0;
    let due = 0;
    let weak = 0;
    const groupLearned: Record<string, number> = {};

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
        pegResetAt
      );
      if (m.reps > 0) {
        learned += 1;
        groupLearned[peg.group] = (groupLearned[peg.group] ?? 0) + 1;
        if (m.isDue) due += 1;
      } else {
        unseen += 1;
      }
      if (m.status === 'weak' || m.status === 'slow') {
        weak += 1;
      }
    }

    return { learned, unseen, due, weak, groupLearned };
  }, [cards, dirForStats, pegResetAt, pegs, reviewLogs, settings.targetResponseMs, track]);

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
        const byNum = new Map(pegs.map((p) => [p.num, p]));
        return specificNums
          .map((n) => byNum.get(n))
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
            pegResetAt
          );
          return m.status === 'weak' || m.status === 'slow';
        });
        return weakList
          .sort(() => Math.random() - 0.5)
          .map((peg, i) => ({ peg, direction: resolveDir(i) }));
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
              pegResetAt
            );
            if (m.reps === 0) {
              unseenList.push({ peg, direction: d });
            }
          }
        }
        return unseenList.slice(0, settings.dailyNewLimit);
      }

      if (nextScope === 'learned') {
        const dueLearned: QueueItem[] = [];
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
              pegResetAt
            );
            if (m.reps === 0) continue;
            if (m.isDue) {
              dueLearned.push({ peg, direction: d });
            } else if (m.status === 'weak' || m.status === 'slow') {
              weakLearned.push({ peg, direction: d });
            } else {
              otherLearned.push({ peg, direction: d });
            }
          }
        }
        return [
          ...dueLearned.sort(() => Math.random() - 0.5),
          ...weakLearned.sort(() => Math.random() - 0.5),
          ...otherLearned.sort(() => Math.random() - 0.5),
        ].slice(0, Math.max(20, settings.dailyNewLimit * 2));
      }

      if (nextScope !== 'smart') {
        // Group study: all 10 pegs in that group
        const groupPegs = pegs.filter((p) => p.group === nextScope);
        return groupPegs.map((peg, i) => ({ peg, direction: resolveDir(i) }));
      }

      // Smart mode: Due cards first + up to dailyNewLimit unseen cards
      const dueItems: QueueItem[] = [];
      const newItems: QueueItem[] = [];

      for (const peg of pegs) {
        for (const d of dirs) {
          const key = makeCardKey(peg.num, nextTrack, d);
          const state = cards[key];
          if (!state || state.reps === 0) {
            newItems.push({ peg, direction: d });
          } else if (normalizeFsrsCard(state.card).due.getTime() <= now) {
            dueItems.push({ peg, direction: d });
          }
        }
      }

      dueItems.sort(() => Math.random() - 0.5);
      const selectedNew = newItems.slice(0, settings.dailyNewLimit);
      return [...dueItems, ...selectedNew];
    },
    [cards, pegResetAt, pegs, reviewLogs, settings.dailyNewLimit, settings.targetResponseMs]
  );

  const resetQueueSession = useCallback((items: QueueItem[]) => {
    initialQueueSizeRef.current = items.length;
    firstAttemptMissedRef.current = new Set();
    firstAttemptTimesRef.current = [];
    submittingRef.current = false;
    setQueue(items);
    setIndex(0);
    setRevealed(false);
    setSessionCount(0);
    setRetryCount(0);
    setRequeueHint(null);
    setSessionUniqueNums(Array.from(new Set(items.map((it) => it.peg.num))));
    cardShownAtRef.current = performance.now();
  }, []);

  const startQuestQueue = useCallback(
    (stage: DailyQuestStage, overrideNums?: string[]) => {
      const nums = overrideNums ?? stage.targetNums ?? [];
      const dir: Direction = stage.direction ?? 'forward';
      const byNum = new Map(pegs.map((p) => [p.num, p]));
      const items: QueueItem[] = nums
        .map((n) => byNum.get(n))
        .filter((p): p is MergedPeg => Boolean(p))
        .map((peg) => ({ peg, direction: dir }));

      isMistakeRetryRef.current = Boolean(overrideNums);
      setActiveQuest(stage);
      setQuestResult(null);
      setQuestMissedNums([]);
      setTrack(stage.track);
      setDirMode(dir);
      setScope(stage.groupId ?? 'smart');
      resetQueueSession(items);
    },
    [pegs, resetQueueSession]
  );

  // Sync with launch intents from Dashboard / Heatmap / History
  useEffect(() => {
    if (trainIntent.subTab !== 'flashcard') return;
    if (trainIntent.nonce === handledIntentNonceRef.current && queue.length > 0) return;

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
  }, [buildQueue, dirMode, queue.length, resetQueueSession, scope, startQuestQueue, track, trainIntent]);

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

  // Live timer while unrevealed
  useEffect(() => {
    if (revealed || finished || !currentItem) return;
    cardShownAtRef.current = performance.now();
    setLiveMs(0);
    const id = window.setInterval(() => {
      setLiveMs(Math.round(performance.now() - cardShownAtRef.current));
    }, 80);
    return () => window.clearInterval(id);
  }, [currentItem, finished, index, revealed]);

  const handleReveal = useCallback(() => {
    if (revealed || finished || !currentItem) return;
    const elapsed = Math.max(50, Math.round(performance.now() - cardShownAtRef.current));
    setResponseMs(elapsed);
    setRevealed(true);
    setRequeueHint(null);

    if (settings.ttsAutoPlay && (track === 'en' || track === 'both')) {
      speakEnglishWord(currentItem.peg.enWord, {
        rate: settings.ttsRate,
        voiceName: settings.ttsVoiceName,
      });
    }
  }, [currentItem, finished, revealed, settings.ttsAutoPlay, settings.ttsRate, settings.ttsVoiceName, track]);

  const autoPassRating: 2 | 3 | 4 = useMemo(() => {
    const r = suggestRatingByResponseMs(responseMs, settings.targetResponseMs);
    return r === 4 ? 4 : r === 3 ? 3 : 2;
  }, [responseMs, settings.targetResponseMs]);

  const handleJudge = useCallback(
    async (passed: boolean) => {
      if (!revealed || !currentItem || submittingRef.current) return;
      submittingRef.current = true;
      try {
        const rating: RatingLevel = passed ? autoPassRating : 1;
        await recordReview({
          num: currentItem.peg.num,
          track,
          direction: currentItem.direction,
          rating,
          responseMs,
          mode: 'flashcard',
        });

        setSessionCount((c) => c + 1);

        const itemKey = `${currentItem.peg.num}:${currentItem.direction}`;
        if (!currentItem.isRetry) {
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
          // Always append missed card to the very end of the queue (both Quest & Free mode)
          nextQueueLen = queue.length + 1;
          setQueue((prev) => [...prev, { ...currentItem, isRetry: true }]);
          setRetryCount((n) => n + 1);
          setRequeueHint(`数字 ${currentItem.peg.num} 已加入队尾重练`);
        } else {
          setRequeueHint(null);
        }

        const nextIdx = index + 1;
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

        setIndex(nextIdx);
        setRevealed(false);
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
      queue.length,
      recordReview,
      responseMs,
      revealed,
      track,
    ]
  );

  const rebuildSession = (nextTrack: Track, nextDir: DirectionSelection, nextScope: ScopeMode) => {
    setActiveQuest(null);
    setQuestResult(null);
    setTrack(nextTrack);
    setDirMode(nextDir);
    setScope(nextScope);
    resetQueueSession(buildQueue(nextTrack, nextDir, nextScope));
  };

  // Keyboard shortcuts for desktop speed (unified with SpeedDrill & Warmup)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (!revealed && !finished) handleReveal();
        else if (revealed) void handleJudge(true);
      } else if (revealed && (e.key === '1' || e.key === 'ArrowLeft' || e.key === 'x' || e.key === 'X')) {
        e.preventDefault();
        void handleJudge(false);
      } else if (revealed && (e.key === '2' || e.key === 'ArrowRight')) {
        e.preventDefault();
        void handleJudge(true);
      } else if ((e.key === 'r' || e.key === 'R') && currentItem && (track === 'en' || track === 'both')) {
        e.preventDefault();
        speakEnglishWord(currentItem.peg.enWord, {
          rate: settings.ttsRate,
          voiceName: settings.ttsVoiceName,
        });
      } else if ((e.key === 'n' || e.key === 'N') && currentItem) {
        e.preventDefault();
        setEditingPegNum(currentItem.peg.num);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentItem,
    finished,
    handleJudge,
    handleReveal,
    revealed,
    setEditingPegNum,
    settings.ttsRate,
    settings.ttsVoiceName,
    track,
  ]);

  const currentCardState = currentItem
    ? cards[makeCardKey(currentItem.peg.num, track, currentItem.direction)]
    : undefined;

  const intervals = useMemo(
    () => (currentItem && revealed ? previewIntervals(currentCardState) : null),
    [currentCardState, currentItem, revealed]
  );

  // Keep latest peg edits visible live on the current card
  const livePeg = currentItem ? pegs.find((p) => p.num === currentItem.peg.num) ?? currentItem.peg : null;
  const isWeakInCurrentTrack = livePeg ? livePeg.flaggedWeakTracks[track] : false;

  return (
    <div className="space-y-3.5">
      {activeQuest && (
        <QuestActiveBanner stage={activeQuest} onBack={() => setActiveTab('dashboard')} />
      )}

      {/* Compact filter controls + Learned/Unseen status */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-1">
          {[
            { id: 'zh', label: '中文' },
            { id: 'en', label: 'Major System' },
            { id: 'both', label: '双语' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => rebuildSession(item.id as Track, dirMode, scope)}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                track === item.id
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-1">
          {[
            { id: 'forward', label: '数字→桩' },
            { id: 'reverse', label: '桩→数字' },
            { id: 'mixed', label: '双向混合' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => rebuildSession(track, item.id as DirectionSelection, scope)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                dirMode === item.id
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <select
          value={scope}
          onChange={(e) => rebuildSession(track, dirMode, e.target.value)}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 max-w-full"
        >
          <option value="smart">
            智能排期（到期 {scopeCounts.due} + 新学 {Math.min(scopeCounts.unseen, settings.dailyNewLimit)}）
          </option>
          <option value="unseen">
            仅未学新桩（剩余 {scopeCounts.unseen} 个 · 每次 {settings.dailyNewLimit} 个）
          </option>
          <option value="learned">仅已学巩固（已学 {scopeCounts.learned} 个）</option>
          <option value="weak">
            仅【{TRACK_LABELS[track]}】慢桩/弱桩（{scopeCounts.weak} 个）
          </option>
          {PEG_GROUPS.map((g) => {
            const gCount = scopeCounts.groupLearned[g.id] ?? 0;
            const tag = gCount >= 10 ? '✓ 已学完' : gCount === 0 ? '未学' : `已学 ${gCount}/10`;
            return (
              <option key={g.id} value={g.id}>
                分组：{g.label}（{tag}）
              </option>
            );
          })}
        </select>

        <span className="ml-auto hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
          <span>已学 {scopeCounts.learned}/110</span>
          <span className="text-slate-300 dark:text-slate-600">·</span>
          <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
            未学 {scopeCounts.unseen}
          </span>
        </span>
      </div>

      {/* Stage */}
      {finished || !livePeg || !currentItem ? (
        activeQuest && sessionCount > 0 ? (
          <QuestCompletionCard
            stage={activeQuest}
            completion={questResult}
            mistakeCount={questMissedNums.length}
            onNextStage={() => launchNextDailyQuest(activeQuest.track, activeQuest.id)}
            onBackToHub={() => setActiveTab('dashboard')}
            onRetryMistakes={
              questMissedNums.length > 0
                ? () => startQuestQueue(activeQuest, questMissedNums)
                : undefined
            }
            onReplayStage={() => startQuestQueue(activeQuest)}
          />
        ) : (
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-7 sm:p-8 text-center space-y-4">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-bold">
              {sessionCount > 0 ? '本轮 FSRS 闪卡训练已完成！' : '当前筛选范围暂无待复习卡片'}
            </h3>
            <p className="text-sm text-slate-500">
              {sessionCount > 0
                ? `本次共完成 ${sessionCount} 次回忆（${TRACK_LABELS[track]}：已学 ${scopeCounts.learned}/110，未学 ${scopeCounts.unseen} 个）。`
                : `当前【${TRACK_LABELS[track]}】已学 ${scopeCounts.learned}/110、未学 ${scopeCounts.unseen} 个，可切换到「仅未学新桩」或「仅已学巩固」。`}
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {scopeCounts.unseen > 0 && (
                <button
                  type="button"
                  onClick={() => rebuildSession(track, dirMode, 'unseen')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" /> 继续学下一批 {Math.min(scopeCounts.unseen, settings.dailyNewLimit)} 个新桩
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
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 cursor-pointer"
                >
                  <Zap className="w-4 h-4" /> 用刚练的 {sessionUniqueNums.length} 桩跑竞速
                </button>
              )}
              {scopeCounts.learned > 0 && (
                <button
                  type="button"
                  onClick={() => rebuildSession(track, dirMode, 'learned')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" /> 巩固已学桩（{scopeCounts.learned}）
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-3">
          {/* Progress & timer bar */}
          <div className="flex items-center justify-between text-xs text-slate-500 px-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold tabular-nums">
                {index + 1} / {queue.length}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800 text-[11px]">
                {currentItem.direction === 'forward' ? '正向：数字 → 桩' : '反向：桩 → 数字'}
              </span>
              {retryCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300 text-[11px] font-semibold">
                  队尾重练 +{retryCount}
                </span>
              )}
            </div>
            {settings.showTimerDuringCard && (
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                {((revealed ? responseMs : liveMs) / 1000).toFixed(2)}s
              </span>
            )}
          </div>

          {/* Progress strip */}
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-indigo-600 transition-all duration-300"
              style={{
                width: `${Math.min(100, ((index + (revealed ? 1 : 0)) / Math.max(1, queue.length)) * 100)}%`,
              }}
            />
          </div>

          {requeueHint && (
            <div className="text-center text-xs font-semibold text-rose-600 dark:text-rose-400">
              ↩ {requeueHint}
            </div>
          )}

          {/* Main Card */}
          <div
            onClick={() => !revealed && handleReveal()}
            className="relative min-h-[260px] sm:min-h-[340px] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-5 sm:p-6 flex flex-col items-center justify-center text-center cursor-pointer select-none"
          >
            {/* Top-left retry badge */}
            {currentItem.isRetry && (
              <span className="absolute top-4 left-4 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                错题重练
              </span>
            )}

            {/* Top-right utility buttons */}
            <div className="absolute top-3.5 right-3.5 flex items-center gap-1.5">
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
                className={`p-2 rounded-xl transition cursor-pointer ${
                  isWeakInCurrentTrack
                    ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/70 dark:text-rose-400'
                    : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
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
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-indigo-600 transition cursor-pointer"
              >
                <PencilLine className="w-4 h-4" />
              </button>
            </div>

            {/* Front prompt */}
            <PegFrontFace
              peg={livePeg}
              track={track}
              direction={currentItem.direction}
              revealed={revealed}
              ttsRate={settings.ttsRate}
              ttsVoiceName={settings.ttsVoiceName}
            />

            {/* Back Reveal */}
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
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono font-semibold tabular-nums ${AUTO_RATING_META[autoPassRating].badgeCls}`}
                  >
                    <Sparkles className="w-3 h-3" />
                    耗时 {(responseMs / 1000).toFixed(2)}s · 自动判定：{AUTO_RATING_META[autoPassRating].label}
                  </span>
                </div>
              </>
            ) : (
              <div className="mt-8 inline-flex items-center gap-1.5 text-xs text-slate-400">
                <Eye className="w-4 h-4" />
                <span>点击卡片或按空格键翻面核对</span>
              </div>
            )}
          </div>

          {/* Bottom thumb-zone controls — unified 2-button 错 / 对 */}
          <div className="pb-[calc(1rem+env(safe-area-inset-bottom,0px))] md:pb-0">
            {!revealed ? (
              <button
                type="button"
                onClick={handleReveal}
                className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-bold text-base shadow-sm hover:bg-indigo-700 active:scale-[0.99] transition cursor-pointer"
              >
                翻面核对 <span className="hidden sm:inline opacity-75 text-xs ml-1">[Space]</span>
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void handleJudge(false)}
                  className="flex flex-col items-center justify-center py-3.5 px-3 rounded-2xl bg-rose-50 text-rose-700 border-2 border-rose-200 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900 font-bold active:scale-[0.98] transition cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-base">
                    <X className="w-5 h-5" /> 错 · 没想起
                    <span className="hidden sm:inline text-xs font-normal opacity-70">[1]</span>
                  </span>
                  <span className="text-[11px] font-medium opacity-75 mt-0.5 tabular-nums">
                    加入队尾重练{intervals ? ` · ${intervals[1]}` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleJudge(true)}
                  className="flex flex-col items-center justify-center py-3.5 px-3 rounded-2xl bg-emerald-600 text-white border-2 border-emerald-600 hover:bg-emerald-700 font-bold active:scale-[0.98] transition cursor-pointer shadow-xs"
                >
                  <span className="inline-flex items-center gap-1.5 text-base">
                    <Check className="w-5 h-5" /> 对 · 想起来了
                    <span className="hidden sm:inline text-xs font-normal opacity-80">[Space]</span>
                  </span>
                  <span className="text-[11px] font-medium text-emerald-100 mt-0.5 tabular-nums">
                    {(responseMs / 1000).toFixed(2)}s {AUTO_RATING_META[autoPassRating].label}
                    {intervals ? ` · 下次 ${intervals[autoPassRating]}` : ''}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
