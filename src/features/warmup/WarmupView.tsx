import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, Eye, RotateCcw, Sparkles, Undo2, X } from 'lucide-react';
import { QuestCompletionCard, QuestInlineBadge } from '../../components/QuestStageChrome';
import type { DailyQuestStage, WarmupSubMode } from '../../core/dailyQuests';
import { formatPegSequenceIndex, MAJOR_SYSTEM_RULES } from '../../core/pegParser';
import { shuffleArray } from '../../core/shuffle';
import { useCardTapZones } from '../../hooks/useCardTapZones';
import { usePauseableTimer } from '../../hooks/usePauseableTimer';
import { useTrainingShortcuts } from '../../hooks/useTrainingShortcuts';
import { useProgressStore, useSyncStore, useUiStore } from '../../stores';
import type { DailyQuestCompletion } from '../../types/peg';

const WARMUP_MODE_LABELS: Record<WarmupSubMode, string> = {
  'digit-to-sound': '数字 → 辅音',
  'sound-to-digit': '辅音 → 数字',
  'pair-decode': '双辅音解码',
};

interface WarmupCard {
  id: string;
  kind: WarmupSubMode;
  prompt: string;
  promptTokens?: readonly string[];
  promptSub: string;
  answer?: string;
  answerSounds?: readonly string[];
  answerExtraNote?: string;
  pairBreakdown?: readonly { sound: string; digit: string }[];
  tip: string;
  isRetry?: boolean;
}

interface WarmupUndoEntry {
  idx: number;
  deck: WarmupCard[];
  firstPassed: number;
  firstMissed: number;
  missedCards: WarmupCard[];
  retryCount: number;
  requeueHint: string | null;
}

function buildWarmupDeck(mode: WarmupSubMode, limit?: number): WarmupCard[] {
  const cards: WarmupCard[] = [];
  if (mode === 'digit-to-sound') {
    for (const r of MAJOR_SYSTEM_RULES) {
      cards.push({
        id: `d2s-${r.digit}`,
        kind: 'digit-to-sound',
        prompt: r.digit,
        promptSub: '想出对应 Major System 辅音发音',
        answerSounds: r.sounds,
        answerExtraNote: r.extraNote,
        tip: r.tip,
      });
    }
  } else if (mode === 'sound-to-digit') {
    if (limit === 10) {
      for (const r of MAJOR_SYSTEM_RULES) {
        const s = r.sounds[Math.floor(Math.random() * r.sounds.length)];
        cards.push({
          id: `s2d-${r.digit}-${s}`,
          kind: 'sound-to-digit',
          prompt: s,
          promptTokens: [s],
          promptSub: '这个辅音对应数字几？',
          answer: r.digit,
          answerSounds: r.sounds,
          answerExtraNote: r.extraNote,
          tip: r.tip,
        });
      }
    } else {
      for (const r of MAJOR_SYSTEM_RULES) {
        for (const s of r.sounds) {
          cards.push({
            id: `s2d-${r.digit}-${s}`,
            kind: 'sound-to-digit',
            prompt: s,
            promptTokens: [s],
            promptSub: '这个辅音对应数字几？',
            answer: r.digit,
            answerSounds: r.sounds,
            answerExtraNote: r.extraNote,
            tip: r.tip,
          });
        }
      }
    }
  } else {
    const count = limit ?? 20;
    for (let i = 0; i < count; i += 1) {
      const r1 = MAJOR_SYSTEM_RULES[Math.floor(Math.random() * 10)];
      const r2 = MAJOR_SYSTEM_RULES[Math.floor(Math.random() * 10)];
      const s1 = r1.sounds[Math.floor(Math.random() * r1.sounds.length)];
      const s2 = r2.sounds[Math.floor(Math.random() * r2.sounds.length)];
      cards.push({
        id: `pair-${i}-${s1}-${s2}`,
        kind: 'pair-decode',
        prompt: `${s1} - ${s2}`,
        promptTokens: [s1, s2],
        promptSub: '两个辅音合起来对应哪两位数字？',
        answer: `${r1.digit}${r2.digit}`,
        pairBreakdown: [
          { sound: s1, digit: r1.digit },
          { sound: s2, digit: r2.digit },
        ],
        tip: `${s1} 对应 ${r1.digit}，${s2} 对应 ${r2.digit}`,
      });
    }
  }
  const shuffled = shuffleArray(cards);
  return limit ? shuffled.slice(0, limit) : shuffled;
}

const SoundPillList: React.FC<{
  sounds: readonly string[];
  extraNote?: string;
  size?: 'lg' | 'sm';
  align?: 'center' | 'left';
}> = ({ sounds, extraNote, size = 'lg', align }) => {
  const resolvedAlign = align ?? (size === 'lg' ? 'center' : 'left');
  const pillCls =
    size === 'lg'
      ? 'inline-flex items-center justify-center min-w-[3.25rem] px-4 py-2 rounded-xl font-mono text-3xl sm:text-4xl font-extrabold tracking-tight bg-indigo-50/80 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/35'
      : 'inline-flex items-center justify-center min-w-[1.85rem] px-2 py-0.5 rounded-md font-mono text-xs sm:text-sm font-bold bg-indigo-50/80 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30';

  return (
    <div
      className={`flex flex-col ${
        resolvedAlign === 'center' ? 'items-center' : 'items-start'
      } ${size === 'lg' ? 'gap-2.5' : 'gap-1.5'}`}
    >
      <div
        className={`flex flex-wrap ${
          resolvedAlign === 'center' ? 'justify-center' : 'justify-start'
        } ${size === 'lg' ? 'gap-2.5' : 'gap-1.5'}`}
      >
        {sounds.map((s) => (
          <span key={s} className={pillCls}>
            {s}
          </span>
        ))}
      </div>
      {extraNote && (
        <span
          className={`inline-flex items-center rounded-full border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#1e293b]/70 text-slate-600 dark:text-slate-300 font-medium ${
            size === 'lg' ? 'px-3 py-1 text-xs sm:text-sm' : 'px-2 py-0.5 text-[11px]'
          }`}
        >
          {extraNote}
        </span>
      )}
    </div>
  );
};

export const WarmupView: React.FC = () => {
  const trainIntent = useUiStore((s) => s.trainIntent);
  const getNextDailyQuest = useUiStore((s) => s.getNextDailyQuest);
  const launchNextDailyQuest = useUiStore((s) => s.launchNextDailyQuest);
  const returnToDashboardFromQuest = useUiStore((s) => s.returnToDashboardFromQuest);
  const setMobileTrainingActive = useUiStore((s) => s.setMobileTrainingActive);
  const editingPegNum = useUiStore((s) => s.editingPegNum);
  const toast = useUiStore((s) => s.toast);

  const recordStudySession = useProgressStore((s) => s.recordStudySession);
  const completeDailyQuest = useProgressStore((s) => s.completeDailyQuest);

  const [activeQuest, setActiveQuest] = useState<DailyQuestStage | null>(null);
  const [questResult, setQuestResult] = useState<DailyQuestCompletion | null>(null);
  const [mode, setMode] = useState<WarmupSubMode>('digit-to-sound');
  const [deck, setDeck] = useState<WarmupCard[]>(() => buildWarmupDeck('digit-to-sound'));
  const [missedCards, setMissedCards] = useState<WarmupCard[]>([]);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [firstPassed, setFirstPassed] = useState(0);
  const [firstMissed, setFirstMissed] = useState(0);
  const [retryCount, setRetryCount] = useState(0);
  const [requeueHint, setRequeueHint] = useState<string | null>(null);
  const [showTable, setShowTable] = useState(false);
  const [undoStack, setUndoStack] = useState<WarmupUndoEntry[]>([]);

  const {
    resetTimer: resetWarmupTimer,
    readElapsedMs: readWarmupElapsedMs,
  } = usePauseableTimer(idx < deck.length && Boolean(deck[idx]) && editingPegNum === null);
  const sessionLoggedRef = useRef<boolean>(false);
  const handledNonceRef = useRef<number>(0);
  const isMistakeRetryRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const roundIdRef = useRef<number>(0);

  const current = deck[idx];
  const finished = idx >= deck.length;

  useEffect(() => {
    submittingRef.current = false;
  }, [idx, revealed, deck.length]);

  useEffect(() => {
    setMobileTrainingActive(!finished && Boolean(current));
    return () => setMobileTrainingActive(false);
  }, [current, finished, setMobileTrainingActive]);

  const startQuestDeck = useCallback(
    (stage: DailyQuestStage, customCards?: WarmupCard[]) => {
      roundIdRef.current += 1;
      const subMode = stage.warmupSubMode ?? 'digit-to-sound';
      const nextDeck = (customCards ?? buildWarmupDeck(subMode, stage.questionCount)).map((c) => ({
        ...c,
        isRetry: false,
      }));
      isMistakeRetryRef.current = Boolean(customCards);
      submittingRef.current = false;
      setActiveQuest(stage);
      setQuestResult(null);
      setMode(subMode);
      setDeck(nextDeck);
      setMissedCards([]);
      setIdx(0);
      setRevealed(false);
      setFirstPassed(0);
      setFirstMissed(0);
      setRetryCount(0);
      setRequeueHint(null);
      setUndoStack([]);
      resetWarmupTimer();
      sessionLoggedRef.current = false;
    },
    [resetWarmupTimer]
  );

  useEffect(() => {
    if (trainIntent.subTab !== 'warmup') return;
    if (trainIntent.nonce === handledNonceRef.current) return;
    handledNonceRef.current = trainIntent.nonce;
    if (trainIntent.questStage && trainIntent.questStage.category === 'warmup') {
      startQuestDeck(trainIntent.questStage);
    } else {
      setActiveQuest(null);
      setQuestResult(null);
    }
  }, [startQuestDeck, trainIntent]);

  useEffect(() => {
    if (finished && !sessionLoggedRef.current && firstPassed + firstMissed > 0) {
      sessionLoggedRef.current = true;
      const capturedRoundId = roundIdRef.current;
      const total = firstPassed + firstMissed;
      void recordStudySession({
        mode: 'warmup',
        track: activeQuest?.track ?? 'en',
        durationMs: readWarmupElapsedMs(),
        totalItems: total,
        correctItems: firstPassed,
        detail: WARMUP_MODE_LABELS[mode],
      }).catch((err) => {
        toast(err instanceof Error ? err.message : '热身训练记录保存失败', 'error');
      });
      if (activeQuest) {
        void completeDailyQuest(activeQuest, {
          totalItems: total,
          correctItems: firstPassed,
          isMistakeRetry: isMistakeRetryRef.current,
        })
          .then((res) => {
            if (roundIdRef.current === capturedRoundId) {
              setQuestResult(res);
            }
          })
          .catch((err) => {
            toast(err instanceof Error ? err.message : '热身闯关成绩保存失败', 'error');
          });
      }
    }
  }, [
    activeQuest,
    completeDailyQuest,
    finished,
    firstMissed,
    firstPassed,
    mode,
    readWarmupElapsedMs,
    recordStudySession,
    toast,
  ]);

  const restart = useCallback(
    (nextMode: WarmupSubMode) => {
      roundIdRef.current += 1;
      const nextDeck = buildWarmupDeck(nextMode);
      isMistakeRetryRef.current = false;
      submittingRef.current = false;
      setActiveQuest(null);
      setQuestResult(null);
      setMode(nextMode);
      setDeck(nextDeck);
      setMissedCards([]);
      setIdx(0);
      setRevealed(false);
      setFirstPassed(0);
      setFirstMissed(0);
      setRetryCount(0);
      setRequeueHint(null);
      setUndoStack([]);
      resetWarmupTimer();
      sessionLoggedRef.current = false;
    },
    [resetWarmupTimer]
  );

  const handleJudge = useCallback(
    (ok: boolean) => {
      if (!revealed || finished || !current || submittingRef.current) return;
      submittingRef.current = true;
      const snapshot: WarmupUndoEntry = {
        idx,
        deck,
        firstPassed,
        firstMissed,
        missedCards,
        retryCount,
        requeueHint,
      };
      let nextDeckLen = deck.length;
      if (ok) {
        if (!current.isRetry) {
          setFirstPassed((n) => n + 1);
        }
        setRequeueHint(null);
      } else {
        if (!current.isRetry) {
          setFirstMissed((n) => n + 1);
          setMissedCards((prev) =>
            prev.some((c) => c.id === current.id) ? prev : [...prev, current]
          );
        }
        nextDeckLen = deck.length + 1;
        setDeck((prev) => [...prev, { ...current, isRetry: true }]);
        setRetryCount((n) => n + 1);
        setRequeueHint(`「${current.prompt}」已加入队尾重练`);
      }
      if (idx + 1 < nextDeckLen) {
        setUndoStack((prev) => [...prev, snapshot]);
      } else {
        setUndoStack([]);
      }
      setIdx((n) => n + 1);
      setRevealed(false);
    },
    [current, deck, finished, firstMissed, firstPassed, idx, missedCards, requeueHint, retryCount, revealed]
  );

  const handleUndo = useCallback(() => {
    if (finished || undoStack.length === 0) return;
    const entry = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setDeck(entry.deck);
    setIdx(entry.idx);
    setFirstPassed(entry.firstPassed);
    setFirstMissed(entry.firstMissed);
    setMissedCards(entry.missedCards);
    setRetryCount(entry.retryCount);
    setRequeueHint(entry.requeueHint);
    setRevealed(true);
  }, [finished, undoStack]);

  useTrainingShortcuts({
    enabled: !finished && Boolean(current),
    revealed,
    finished,
    onReveal: () => setRevealed(true),
    onPass: () => handleJudge(true),
    onFail: () => handleJudge(false),
    onUndo: undoStack.length > 0 ? handleUndo : undefined,
  });

  const cardTapProps = useCardTapZones({
    enabled: !finished && Boolean(current),
    revealed,
    onReveal: () => setRevealed(true),
    onPass: () => handleJudge(true),
    onFail: () => handleJudge(false),
  });

  const accuracy = useMemo(() => {
    const total = firstPassed + firstMissed;
    return total > 0 ? Math.round((firstPassed / total) * 100) : 100;
  }, [firstMissed, firstPassed]);

  const isStageActive = !finished && Boolean(current);
  const showCardActionButtons = useSyncStore((s) => Boolean(s.settings.showCardActionButtons));

  return (
    <div
      className={
        isStageActive ? 'flex-1 min-h-0 flex flex-col gap-2 sm:gap-2.5' : 'space-y-3'
      }
    >
      {/* Mode selector + rule table toggle (free mode only; quest mode merges into Row 2) */}
      {!activeQuest && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="热身子模式"
            className="inline-flex items-center p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#0b1120] border border-slate-200/80 dark:border-slate-800"
          >
            {(
              [
                { id: 'digit-to-sound', label: '数字 → 辅音' },
                { id: 'sound-to-digit', label: '辅音 → 数字' },
                { id: 'pair-decode', label: '双辅音解码' },
              ] as const
            ).map((item) => {
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => restart(item.id)}
                  className={`touch-btn px-2.5 sm:px-3 py-1 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer border ${
                    active
                      ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-slate-100 border-slate-200/90 dark:border-slate-700/80'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowTable((v) => !v)}
            className="touch-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-500/70 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            {showTable ? '收起速记表' : '速记表'}
          </button>
        </div>
      )}

      {showTable && (
        <div
          className={`rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 overflow-x-auto ${
            isStageActive ? 'shrink-0 max-h-[36dvh] overflow-y-auto' : ''
          }`}
        >
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Major System 核心：只看发音不看拼写，元音 a/e/i/o/u 及 w/h/y 全部忽略，双写同音算 1 个。
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {MAJOR_SYSTEM_RULES.map((r) => (
              <div
                key={r.digit}
                className="flex items-start gap-3 rounded-xl bg-slate-50 dark:bg-[#1e293b]/55 border border-slate-200/70 dark:border-slate-800 px-3 py-2.5 text-sm"
              >
                <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white font-mono font-bold tabular-nums flex items-center justify-center shrink-0 mt-0.5">
                  {r.digit}
                </span>
                <div className="min-w-0 space-y-1">
                  <SoundPillList sounds={r.sounds} extraNote={r.extraNote} size="sm" />
                  <div className="text-xs text-slate-500 dark:text-slate-400">{r.tip}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Stage */}
      {finished ? (
        activeQuest ? (
          <QuestCompletionCard
            stage={activeQuest}
            completion={questResult}
            mistakeCount={missedCards.length}
            nextQuestTarget={getNextDailyQuest(activeQuest.track, activeQuest.id)}
            onNextStage={() => launchNextDailyQuest(activeQuest.track, activeQuest.id)}
            onBackToHub={() => returnToDashboardFromQuest(activeQuest.track)}
            onRetryMistakes={
              missedCards.length > 0 ? () => startQuestDeck(activeQuest, missedCards) : undefined
            }
            onReplayStage={() => startQuestDeck(activeQuest)}
          />
        ) : (
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-7 sm:p-8 text-center space-y-4">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400">
              <Sparkles className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">本轮规则热身完成！</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 tabular-nums">
              首答正确率{' '}
              <span className="font-bold text-emerald-600 dark:text-emerald-400">{accuracy}%</span>
              （首答过关 {firstPassed} 次 · 队尾重练 {retryCount} 次）
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => restart(mode)}
                className="touch-btn inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" /> 再练一轮
              </button>
              {mode !== 'pair-decode' && (
                <button
                  type="button"
                  onClick={() =>
                    restart(mode === 'digit-to-sound' ? 'sound-to-digit' : 'pair-decode')
                  }
                  className="touch-btn px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  进入下一难度 →
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2 sm:gap-2.5">
          {/* Progress header */}
          <div className="shrink-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 px-0.5 tabular-nums min-w-0">
              {activeQuest ? (
                <QuestInlineBadge stage={activeQuest} detail={WARMUP_MODE_LABELS[mode]} />
              ) : (
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {formatPegSequenceIndex(idx, deck.length)}/{deck.length}
                  </span>
                  {retryCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold leading-tight">
                      +{retryCount}
                    </span>
                  )}
                </div>
              )}

              <div className="shrink-0 flex items-center gap-2">
                {activeQuest && (
                  <>
                    {retryCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold leading-tight">
                        +{retryCount}
                      </span>
                    )}
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {formatPegSequenceIndex(idx, deck.length)}/{deck.length}
                    </span>
                  </>
                )}
                <span>{accuracy}%</span>
                {activeQuest && (
                  <button
                    type="button"
                    onClick={() => setShowTable((v) => !v)}
                    className="touch-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 hover:border-indigo-400 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    <BookOpen className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                    {showTable ? '收起' : '速记表'}
                  </button>
                )}
              </div>
            </div>

            <div className="h-1 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-600 transition-all duration-300"
                style={{
                  width: `${Math.min(100, ((idx + (revealed ? 1 : 0)) / Math.max(1, deck.length)) * 100)}%`,
                }}
              />
            </div>
          </div>

          {/* Full-height card stage — anchored upper prompt + lower reveal */}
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
                {current.isRetry && (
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
              {undoStack.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleUndo();
                  }}
                  title="撤回上一张判定 (快捷键 Z / ⌘Z)"
                  aria-label="撤回上一张判定"
                  className="touch-btn shrink-0 inline-flex items-center gap-1 p-2 rounded-xl border border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1e293b] hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                >
                  <Undo2 className="w-4 h-4" />
                  <kbd className="desktop-kbd">Z</kbd>
                </button>
              )}
            </div>

            {/* Scrollable interior */}
            <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-5 flex flex-col items-center text-center">
              {/* Upper prompt zone (stays anchored before & after reveal) */}
              <div className="w-full pt-3 sm:pt-6 pb-2 shrink-0 flex flex-col items-center">
                <p className="text-xs font-medium text-slate-400 dark:text-slate-500 mb-4">
                  {current.promptSub}
                </p>

                {/* Front Prompt */}
                {current.kind === 'digit-to-sound' ? (
                  <div className="font-mono text-7xl sm:text-8xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums leading-none">
                    {current.prompt}
                  </div>
                ) : current.kind === 'sound-to-digit' ? (
                  <div className="inline-flex items-center justify-center min-w-[5.5rem] px-6 py-3 rounded-2xl font-mono text-5xl sm:text-6xl font-extrabold tracking-tight bg-indigo-50/80 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-200 dark:border-indigo-500/35">
                    {current.prompt}
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-3 sm:gap-4">
                    {(current.promptTokens ?? []).map((tok, tokIdx) => (
                      <React.Fragment key={`${tok}-${tokIdx}`}>
                        {tokIdx > 0 && (
                          <span className="text-2xl font-bold text-slate-300 dark:text-slate-600">
                            +
                          </span>
                        )}
                        <span className="inline-flex items-center justify-center min-w-[4.5rem] px-5 py-3 rounded-2xl font-mono text-4xl sm:text-5xl font-extrabold tracking-tight bg-indigo-50/80 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-200 dark:border-indigo-500/35">
                          {tok}
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>

              {/* Lower reveal zone */}
              <div className="w-full flex-1 flex flex-col items-center justify-start">
                {revealed ? (
                  <div className="mt-5 pt-5 border-t border-slate-200/80 dark:border-slate-800 w-full max-w-md space-y-3">
                    {current.kind === 'digit-to-sound' && current.answerSounds ? (
                      <SoundPillList
                        sounds={current.answerSounds}
                        extraNote={current.answerExtraNote}
                        size="lg"
                      />
                    ) : current.kind === 'sound-to-digit' ? (
                      <div className="flex flex-col items-center gap-3">
                        <div className="font-mono text-5xl sm:text-6xl font-extrabold text-indigo-600 dark:text-indigo-400 tabular-nums leading-none">
                          {current.answer}
                        </div>
                        {current.answerSounds && (
                          <div className="flex flex-col items-center gap-1.5">
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                              同数字全部辅音
                            </span>
                            <SoundPillList
                              sounds={current.answerSounds}
                              extraNote={current.answerExtraNote}
                              size="sm"
                              align="center"
                            />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-3">
                        <div className="font-mono text-5xl sm:text-6xl font-extrabold text-indigo-600 dark:text-indigo-400 tabular-nums leading-none">
                          {current.answer}
                        </div>
                        {current.pairBreakdown && (
                          <div className="flex items-center justify-center gap-2">
                            {current.pairBreakdown.map((item, i) => (
                              <span
                                key={`${item.sound}-${i}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 font-mono text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums"
                              >
                                <span className="text-indigo-600 dark:text-indigo-400">
                                  {item.sound}
                                </span>
                                <span className="text-slate-400">→</span>
                                <span>{item.digit}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                      {current.tip}
                    </p>
                  </div>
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
                  onClick={() => setRevealed(true)}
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
                    onClick={() => handleJudge(false)}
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
                    onClick={() => handleJudge(true)}
                    className="touch-btn h-[68px] px-3 rounded-2xl flex flex-col items-center justify-center bg-emerald-600 text-white border border-emerald-600 font-bold hover:bg-emerald-700 active:scale-[0.98] transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 text-base">
                      <Check className="w-5 h-5" /> 过关
                      <kbd className="desktop-kbd bg-emerald-500/40 border-emerald-300/40 text-white">
                        Space
                      </kbd>
                    </span>
                    <span className="text-[11px] font-medium text-emerald-100 mt-0.5">继续下一题</span>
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
