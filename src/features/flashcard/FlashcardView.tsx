import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  Flag,
  PencilLine,
  RotateCcw,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { MajorCodeBadge } from '../../components/MajorCodeBadge';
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

type ScopeMode = 'smart' | 'weak' | string; // 'smart' (due + new) | 'weak' | groupId ('0-9', '00-09', ...)
type DirectionSelection = Direction | 'mixed';

interface QueueItem {
  peg: MergedPeg;
  direction: Direction;
}

const RATING_CONFIG: readonly {
  level: RatingLevel;
  label: string;
  keyHint: string;
  className: string;
}[] = [
  {
    level: 1,
    label: '忘了',
    keyHint: '1',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900',
  },
  {
    level: 2,
    label: '卡顿',
    keyHint: '2',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900',
  },
  {
    level: 3,
    label: '想起',
    keyHint: '3',
    className:
      'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900',
  },
  {
    level: 4,
    label: '秒出',
    keyHint: '4',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900',
  },
];

export const FlashcardView: React.FC = () => {
  const {
    pegs,
    cards,
    reviewLogs,
    settings,
    trainIntent,
    recordReview,
    completeDailyQuest,
    launchNextDailyQuest,
    setActiveTab,
    savePegOverride,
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

  const cardShownAtRef = useRef<number>(performance.now());
  const handledIntentNonceRef = useRef<number>(0);
  const questPassedRef = useRef<number>(0);
  const questResponseTimesRef = useRef<number[]>([]);
  const isMistakeRetryRef = useRef<boolean>(false);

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
        const set = new Set(specificNums);
        return pegs
          .filter((p) => set.has(p.num))
          .map((peg, i) => ({ peg, direction: resolveDir(i) }));
      }

      if (nextScope === 'weak') {
        const dirForMetric: Direction = nextDir === 'reverse' ? 'reverse' : 'forward';
        const weakList = pegs.filter((p) => {
          const m = computePegMastery(
            p.num,
            nextTrack,
            dirForMetric,
            cards,
            reviewLogs,
            settings.targetResponseMs,
            now,
            p.flaggedWeak
          );
          return m.status === 'weak' || m.status === 'slow';
        });
        return weakList
          .sort(() => Math.random() - 0.5)
          .map((peg, i) => ({ peg, direction: resolveDir(i) }));
      }

      if (nextScope !== 'smart') {
        // Group study: all 10 pegs in that group, due first then unseen then rest
        const groupPegs = pegs.filter((p) => p.group === nextScope);
        return groupPegs.map((peg, i) => ({ peg, direction: resolveDir(i) }));
      }

      // Smart mode: Due cards first + up to dailyNewLimit unseen cards
      const dirs: Direction[] = nextDir === 'mixed' ? ['forward', 'reverse'] : [nextDir];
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
    [cards, pegs, reviewLogs, settings.dailyNewLimit, settings.targetResponseMs]
  );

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
      questPassedRef.current = 0;
      questResponseTimesRef.current = [];
      setTrack(stage.track);
      setDirMode(dir);
      setScope(stage.groupId ?? 'smart');
      setQueue(items);
      setIndex(0);
      setRevealed(false);
      setSessionCount(0);
      cardShownAtRef.current = performance.now();
    },
    [pegs]
  );

  // Sync with launch intents from Dashboard / Heatmap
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
    setQueue(built);
    setIndex(0);
    setRevealed(false);
    setSessionCount(0);
    cardShownAtRef.current = performance.now();
  }, [buildQueue, dirMode, queue.length, scope, startQuestQueue, track, trainIntent]);

  // Initial queue if empty on first mount
  useEffect(() => {
    if (handledIntentNonceRef.current === 0 && queue.length === 0 && pegs.length > 0) {
      handledIntentNonceRef.current = -1;
      setQueue(buildQueue(track, dirMode, scope));
      cardShownAtRef.current = performance.now();
    }
  }, [buildQueue, dirMode, pegs.length, queue.length, scope, track]);

  const currentItem = queue[index];
  const finished = index >= queue.length;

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

    if (settings.ttsAutoPlay && (track === 'en' || track === 'both')) {
      speakEnglishWord(currentItem.peg.enWord, {
        rate: settings.ttsRate,
        voiceName: settings.ttsVoiceName,
      });
    }
  }, [currentItem, finished, revealed, settings.ttsAutoPlay, settings.ttsRate, settings.ttsVoiceName, track]);

  const handleRate = useCallback(
    async (rating: RatingLevel) => {
      if (!revealed || !currentItem) return;
      await recordReview({
        num: currentItem.peg.num,
        track,
        direction: currentItem.direction,
        rating,
        responseMs,
        mode: 'flashcard',
      });

      setSessionCount((c) => c + 1);

      if (activeQuest) {
        if (rating >= 2) {
          questPassedRef.current += 1;
        } else {
          setQuestMissedNums((prev) =>
            prev.includes(currentItem.peg.num) ? prev : [...prev, currentItem.peg.num]
          );
        }
        questResponseTimesRef.current.push(responseMs);
        if (index + 1 >= queue.length) {
          const medianMs = computeMedian(questResponseTimesRef.current);
          const completion = await completeDailyQuest(activeQuest, {
            totalItems: queue.length,
            correctItems: questPassedRef.current,
            medianMs,
            isMistakeRetry: isMistakeRetryRef.current,
          });
          setQuestResult(completion);
        }
      } else if (rating === 1) {
        // Free mode: re-queue Again (1) card a few cards later in current session
        setQueue((prev) => {
          const copy = [...prev];
          const insertAt = Math.min(copy.length, index + 4);
          copy.splice(insertAt, 0, currentItem);
          return copy;
        });
      }

      setIndex((i) => i + 1);
      setRevealed(false);
    },
    [activeQuest, completeDailyQuest, currentItem, index, queue.length, recordReview, responseMs, revealed, track]
  );

  const rebuildSession = (nextTrack: Track, nextDir: DirectionSelection, nextScope: ScopeMode) => {
    setActiveQuest(null);
    setQuestResult(null);
    setTrack(nextTrack);
    setDirMode(nextDir);
    setScope(nextScope);
    setQueue(buildQueue(nextTrack, nextDir, nextScope));
    setIndex(0);
    setRevealed(false);
    setSessionCount(0);
    cardShownAtRef.current = performance.now();
  };

  // Keyboard shortcuts for desktop speed
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (!revealed && !finished) handleReveal();
      } else if (revealed && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        handleRate(Number(e.key) as RatingLevel);
      } else if ((e.key === 'r' || e.key === 'R') && currentItem) {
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
  }, [currentItem, finished, handleRate, handleReveal, revealed, setEditingPegNum, settings.ttsRate, settings.ttsVoiceName]);

  const currentCardState = currentItem
    ? cards[makeCardKey(currentItem.peg.num, track, currentItem.direction)]
    : undefined;

  const intervals = useMemo(
    () => (currentItem && revealed ? previewIntervals(currentCardState) : null),
    [currentCardState, currentItem, revealed]
  );

  const suggestedRating = revealed
    ? suggestRatingByResponseMs(responseMs, settings.targetResponseMs)
    : null;

  // Keep latest peg edits visible live on the current card
  const livePeg = currentItem ? pegs.find((p) => p.num === currentItem.peg.num) ?? currentItem.peg : null;

  return (
    <div className="space-y-4">
      {activeQuest && (
        <QuestActiveBanner stage={activeQuest} onBack={() => setActiveTab('dashboard')} />
      )}

      {/* Compact filter controls */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-1">
          {[
            { id: 'zh', label: '中文' },
            { id: 'en', label: '英文' },
            { id: 'both', label: '双语' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => rebuildSession(item.id as Track, dirMode, scope)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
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
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="smart">智能排期（到期 + 新学 {settings.dailyNewLimit} 个）</option>
          <option value="weak">仅红/橙慢桩与弱桩</option>
          {PEG_GROUPS.map((g) => (
            <option key={g.id} value={g.id}>
              分组：{g.label}
            </option>
          ))}
        </select>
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
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-4">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-bold">
              {sessionCount > 0 ? '本轮 FSRS 复习已完成！' : '当前筛选范围暂无待复习卡片'}
            </h3>
            <p className="text-sm text-slate-500">
              {sessionCount > 0
                ? `本次共完成 ${sessionCount} 次回忆评分，调度已自动写入本地数据库。`
                : '可切换下方分组继续新学，或前往「条件反射竞速」打磨反应速度。'}
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => rebuildSession(track, dirMode, scope)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" /> 再刷一轮当前范围
              </button>
              <button
                type="button"
                onClick={() => rebuildSession(track, dirMode, '0-9')}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                从 0～9 分组开始
              </button>
            </div>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-3">
          {/* Progress & timer bar */}
          <div className="flex items-center justify-between text-xs text-slate-500 px-1">
            <div className="flex items-center gap-2">
              <span className="font-medium tabular-nums">
                {index + 1} / {queue.length}
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800 text-[11px]">
                {currentItem.direction === 'forward' ? '正向：数字 → 桩' : '反向：桩 → 数字'}
              </span>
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
              style={{ width: `${Math.min(100, ((index + (revealed ? 1 : 0)) / Math.max(1, queue.length)) * 100)}%` }}
            />
          </div>

          {/* Main Card */}
          <div
            onClick={() => !revealed && handleReveal()}
            className="relative min-h-[340px] sm:min-h-[380px] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-6 flex flex-col items-center justify-center text-center cursor-pointer select-none"
          >
            {/* Top-right utility buttons */}
            <div className="absolute top-4 right-4 flex items-center gap-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  savePegOverride(livePeg.num, { flaggedWeak: !livePeg.flaggedWeak });
                  toast(livePeg.flaggedWeak ? '已取消弱桩标记' : `已将 ${livePeg.num} 标记为弱桩`, 'info');
                }}
                title="标记/取消弱桩"
                className={`p-2 rounded-xl transition cursor-pointer ${
                  livePeg.flaggedWeak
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
            {currentItem.direction === 'forward' ? (
              <div className="space-y-1">
                <div className="font-mono text-7xl sm:text-8xl font-extrabold tracking-tight text-slate-900 dark:text-white tabular-nums">
                  {livePeg.num}
                </div>
                {!revealed && (
                  <p className="text-xs text-slate-400 pt-2">
                    在大脑中瞬间浮现画面（{track === 'zh' ? '中文桩' : track === 'en' ? '英文 Major System' : '中英文双桩'}）
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {(track === 'zh' || track === 'both') && (
                  <div className="text-4xl sm:text-5xl font-bold text-slate-900 dark:text-white">
                    {livePeg.zhWord}
                  </div>
                )}
                {(track === 'en' || track === 'both') && (
                  <div className="flex items-center justify-center gap-2">
                    <span className="text-3xl sm:text-4xl font-bold text-indigo-600 dark:text-indigo-400">
                      {livePeg.enWord}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        speakEnglishWord(livePeg.enWord, {
                          rate: settings.ttsRate,
                          voiceName: settings.ttsVoiceName,
                        });
                      }}
                      className="p-2 rounded-full bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300 cursor-pointer"
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
                {track === 'en' && (
                  <div className="text-sm text-slate-500">
                    {livePeg.enMeaning} · /{livePeg.enKK}/
                  </div>
                )}
                {!revealed && <p className="text-xs text-slate-400 pt-2">想出对应的数字编码</p>}
              </div>
            )}

            {/* Back Reveal */}
            {revealed ? (
              <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 w-full max-w-md space-y-4">
                {currentItem.direction === 'reverse' && (
                  <div className="font-mono text-5xl font-extrabold text-indigo-600 dark:text-indigo-400 tabular-nums">
                    {livePeg.num}
                  </div>
                )}

                {(track === 'zh' || track === 'both' || currentItem.direction === 'reverse') && (
                  <div className="space-y-1">
                    {currentItem.direction === 'forward' && (
                      <div className="text-3xl sm:text-4xl font-bold text-slate-900 dark:text-white">
                        {livePeg.zhWord}
                      </div>
                    )}
                    {livePeg.zhHint && (
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        {livePeg.zhHint}
                      </span>
                    )}
                  </div>
                )}

                {(track === 'en' || track === 'both') && (
                  <div className="pt-1">
                    <MajorCodeBadge
                      peg={livePeg}
                      ttsRate={settings.ttsRate}
                      ttsVoiceName={settings.ttsVoiceName}
                      size="lg"
                    />
                  </div>
                )}

                {track === 'zh' && (
                  <div className="pt-1 text-xs text-slate-400 flex items-center justify-center gap-2">
                    <span>
                      英文参考：{livePeg.enWord}（{livePeg.enMeaning}，{livePeg.enCode}）
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        speakEnglishWord(livePeg.enWord, {
                          rate: settings.ttsRate,
                          voiceName: settings.ttsVoiceName,
                        });
                      }}
                      className="text-indigo-500 hover:text-indigo-600 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {livePeg.imageDataUrl && (
                  <div className="flex justify-center">
                    <img
                      src={livePeg.imageDataUrl}
                      alt={livePeg.zhWord}
                      className="max-h-36 rounded-2xl border border-slate-200 dark:border-slate-700 object-contain shadow-xs"
                    />
                  </div>
                )}

                {livePeg.personalNote && (
                  <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 px-3.5 py-2.5 text-sm text-indigo-900 dark:text-indigo-200">
                    💡 {livePeg.personalNote}
                  </div>
                )}

                {/* Response time feedback pill */}
                <div className="flex items-center justify-center gap-2 text-xs">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono font-semibold tabular-nums ${
                      responseMs <= settings.targetResponseMs
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                        : responseMs <= settings.targetResponseMs * 2
                          ? 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                    }`}
                  >
                    <Sparkles className="w-3 h-3" />
                    反应耗时 {(responseMs / 1000).toFixed(2)}s
                    {responseMs <= settings.targetResponseMs ? ' · 条件反射！' : ''}
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-10 inline-flex items-center gap-1.5 text-xs text-slate-400">
                <Eye className="w-4 h-4" />
                <span>点击卡片或按空格键翻面自评</span>
              </div>
            )}
          </div>

          {/* Bottom thumb-zone controls */}
          {!revealed ? (
            <button
              type="button"
              onClick={handleReveal}
              className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-semibold text-base shadow-sm hover:bg-indigo-700 active:scale-[0.99] transition cursor-pointer"
            >
              翻面核对 <span className="hidden sm:inline opacity-75 text-xs ml-1">[Space]</span>
            </button>
          ) : (
            <div className="grid grid-cols-4 gap-2 sm:gap-3">
              {RATING_CONFIG.map((btn) => {
                const isSuggested = suggestedRating === btn.level;
                return (
                  <button
                    key={btn.level}
                    type="button"
                    onClick={() => handleRate(btn.level)}
                    className={`relative flex flex-col items-center justify-center py-3 sm:py-3.5 px-1 rounded-2xl border font-semibold transition active:scale-[0.97] cursor-pointer ${
                      btn.className
                    } ${isSuggested ? 'ring-2 ring-offset-1 ring-indigo-500 dark:ring-offset-slate-950' : ''}`}
                  >
                    <span className="text-sm sm:text-base">{btn.label}</span>
                    <span className="text-[11px] opacity-75 mt-0.5 tabular-nums">
                      {intervals ? intervals[btn.level] : ''}
                    </span>
                    <span className="hidden sm:inline absolute top-1.5 right-2 text-[10px] opacity-50 font-mono">
                      {btn.keyHint}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
