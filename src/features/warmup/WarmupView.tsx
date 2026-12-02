import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, Eye, RotateCcw, Sparkles, X } from 'lucide-react';
import { QuestActiveBanner, QuestCompletionCard } from '../../components/QuestStageChrome';
import { useApp } from '../../context/AppContext';
import type { DailyQuestStage, WarmupSubMode } from '../../core/dailyQuests';
import { MAJOR_SYSTEM_RULES } from '../../core/pegParser';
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
    for (let i = 0; i < count; i++) {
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
  const shuffled = cards.sort(() => Math.random() - 0.5);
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
      ? 'inline-flex items-center justify-center min-w-[3.25rem] px-4 py-2 rounded-2xl font-mono text-3xl sm:text-4xl font-extrabold tracking-tight bg-indigo-50 text-indigo-700 border border-indigo-200/90 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-400/35 shadow-xs'
      : 'inline-flex items-center justify-center min-w-[1.85rem] px-2 py-0.5 rounded-lg font-mono text-xs sm:text-sm font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-400/30';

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
          className={`inline-flex items-center rounded-full border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 font-medium ${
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
  const {
    trainIntent,
    recordStudySession,
    completeDailyQuest,
    launchNextDailyQuest,
    setActiveTab,
    setMobileTrainingActive,
  } = useApp();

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

  const startedAtRef = useRef<number>(Date.now());
  const sessionLoggedRef = useRef<boolean>(false);
  const handledNonceRef = useRef<number>(0);
  const isMistakeRetryRef = useRef<boolean>(false);
  const initialCountRef = useRef<number>(10);

  const current = deck[idx];
  const finished = idx >= deck.length;

  useEffect(() => {
    setMobileTrainingActive(!finished && Boolean(current));
    return () => setMobileTrainingActive(false);
  }, [current, finished, setMobileTrainingActive]);

  const startQuestDeck = useCallback((stage: DailyQuestStage, customCards?: WarmupCard[]) => {
    const subMode = stage.warmupSubMode ?? 'digit-to-sound';
    const nextDeck = (customCards ?? buildWarmupDeck(subMode, stage.questionCount)).map((c) => ({
      ...c,
      isRetry: false,
    }));
    isMistakeRetryRef.current = Boolean(customCards);
    initialCountRef.current = nextDeck.length;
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
    startedAtRef.current = Date.now();
    sessionLoggedRef.current = false;
  }, []);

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
      const total = firstPassed + firstMissed;
      void recordStudySession({
        mode: 'warmup',
        track: activeQuest?.track ?? 'en',
        durationMs: Date.now() - startedAtRef.current,
        totalItems: total,
        correctItems: firstPassed,
        detail: WARMUP_MODE_LABELS[mode],
      });
      if (activeQuest) {
        void completeDailyQuest(activeQuest, {
          totalItems: total,
          correctItems: firstPassed,
          isMistakeRetry: isMistakeRetryRef.current,
        }).then((res) => setQuestResult(res));
      }
    }
  }, [activeQuest, completeDailyQuest, finished, firstMissed, firstPassed, mode, recordStudySession]);

  const restart = useCallback((nextMode: WarmupSubMode) => {
    const nextDeck = buildWarmupDeck(nextMode);
    initialCountRef.current = nextDeck.length;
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
    startedAtRef.current = Date.now();
    sessionLoggedRef.current = false;
  }, []);

  const handleJudge = useCallback(
    (ok: boolean) => {
      if (!revealed || finished || !current) return;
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
        // Always append wrong card to the end of the training queue
        setDeck((prev) => [...prev, { ...current, isRetry: true }]);
        setRetryCount((n) => n + 1);
        setRequeueHint(`「${current.prompt}」已加入队尾重练`);
      }
      setIdx((n) => n + 1);
      setRevealed(false);
    },
    [current, finished, revealed]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!revealed && !finished) setRevealed(true);
        else if (revealed) handleJudge(true);
      } else if (revealed && (e.key === '1' || e.key === 'ArrowLeft' || e.key === 'x' || e.key === 'X')) {
        e.preventDefault();
        handleJudge(false);
      } else if (revealed && (e.key === '2' || e.key === 'ArrowRight')) {
        e.preventDefault();
        handleJudge(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [finished, handleJudge, revealed]);

  const accuracy = useMemo(() => {
    const total = firstPassed + firstMissed;
    return total > 0 ? Math.round((firstPassed / total) * 100) : 100;
  }, [firstMissed, firstPassed]);

  return (
    <div className="space-y-4">
      {activeQuest && (
        <QuestActiveBanner stage={activeQuest} onBack={() => setActiveTab('dashboard')} />
      )}

      {/* Mode selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-1">
          {[
            { id: 'digit-to-sound', label: '数字 → 辅音' },
            { id: 'sound-to-digit', label: '辅音 → 数字' },
            { id: 'pair-decode', label: '双辅音解码' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => restart(item.id as WarmupSubMode)}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition cursor-pointer ${
                mode === item.id
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowTable((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 transition cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
          {showTable ? '收起速记表' : '展开 0～9 规则速记表'}
        </button>
      </div>

      {showTable && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 overflow-x-auto">
          <p className="text-xs text-slate-500 mb-3">
            Major System 核心：只看发音不看拼写，元音 a/e/i/o/u 及 w/h/y 全部忽略，双写同音算 1 个。
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {MAJOR_SYSTEM_RULES.map((r) => (
              <div
                key={r.digit}
                className="flex items-start gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3 py-2.5 text-sm"
              >
                <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white font-mono font-bold flex items-center justify-center shrink-0 mt-0.5">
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

      {/* Main Card Stage */}
      {finished ? (
        activeQuest ? (
          <QuestCompletionCard
            stage={activeQuest}
            completion={questResult}
            mistakeCount={missedCards.length}
            onNextStage={() => launchNextDailyQuest(activeQuest.track, activeQuest.id)}
            onBackToHub={() => setActiveTab('dashboard')}
            onRetryMistakes={
              missedCards.length > 0 ? () => startQuestDeck(activeQuest, missedCards) : undefined
            }
            onReplayStage={() => startQuestDeck(activeQuest)}
          />
        ) : (
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-4">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
              <Sparkles className="w-7 h-7" />
            </div>
            <h3 className="text-xl font-bold">本轮规则热身完成！</h3>
            <p className="text-sm text-slate-500">
              首答正确率 <span className="font-bold text-emerald-600 dark:text-emerald-400">{accuracy}%</span>
              （首答过关 {firstPassed} 次 · 队尾重练 {retryCount} 次）
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => restart(mode)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" /> 再练一轮
              </button>
              {mode !== 'pair-decode' && (
                <button
                  type="button"
                  onClick={() => restart(mode === 'digit-to-sound' ? 'sound-to-digit' : 'pair-decode')}
                  className="px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  进入下一难度 →
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 px-1">
            <div className="flex items-center gap-2">
              <span className="font-semibold tabular-nums">
                进度 {idx + 1} / {deck.length}
              </span>
              {retryCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300 text-[11px] font-semibold">
                  队尾重练 +{retryCount}
                </span>
              )}
            </div>
            <span>首答正确率 {accuracy}%</span>
          </div>

          {requeueHint && (
            <div className="text-center text-xs font-semibold text-rose-600 dark:text-rose-400">
              ↩ {requeueHint}
            </div>
          )}

          <div
            onClick={() => !revealed && setRevealed(true)}
            className="relative min-h-[260px] sm:min-h-[330px] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-6 flex flex-col items-center justify-center text-center cursor-pointer select-none active:scale-[0.995] transition"
          >
            {current.isRetry && (
              <span className="absolute top-4 left-4 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                错题重练
              </span>
            )}

            <p className="text-xs font-medium text-slate-400 mb-4">{current.promptSub}</p>

            {/* Front Prompt */}
            {current.kind === 'digit-to-sound' ? (
              <div className="font-mono text-7xl sm:text-8xl font-extrabold tracking-tight text-slate-900 dark:text-white tabular-nums">
                {current.prompt}
              </div>
            ) : current.kind === 'sound-to-digit' ? (
              <div className="inline-flex items-center justify-center min-w-[5.5rem] px-6 py-3 rounded-3xl font-mono text-5xl sm:text-6xl font-extrabold tracking-tight bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-200 dark:border-indigo-400/35 shadow-xs">
                {current.prompt}
              </div>
            ) : (
              <div className="flex items-center justify-center gap-3 sm:gap-4">
                {(current.promptTokens ?? []).map((tok, tokIdx) => (
                  <React.Fragment key={`${tok}-${tokIdx}`}>
                    {tokIdx > 0 && (
                      <span className="text-2xl font-bold text-slate-300 dark:text-slate-600">+</span>
                    )}
                    <span className="inline-flex items-center justify-center min-w-[4.5rem] px-5 py-3 rounded-2xl font-mono text-4xl sm:text-5xl font-extrabold tracking-tight bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-200 dark:border-indigo-400/35 shadow-xs">
                      {tok}
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )}

            {/* Revealed Answer */}
            {revealed ? (
              <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 w-full max-w-md space-y-3 animate-fadeIn">
                {current.kind === 'digit-to-sound' && current.answerSounds ? (
                  <SoundPillList
                    sounds={current.answerSounds}
                    extraNote={current.answerExtraNote}
                    size="lg"
                  />
                ) : current.kind === 'sound-to-digit' ? (
                  <div className="flex flex-col items-center gap-3">
                    <div className="font-mono text-5xl sm:text-6xl font-extrabold text-indigo-600 dark:text-indigo-400 tabular-nums">
                      {current.answer}
                    </div>
                    {current.answerSounds && (
                      <div className="flex flex-col items-center gap-1.5">
                        <span className="text-[11px] text-slate-400">同数字全部辅音</span>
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
                    <div className="font-mono text-5xl sm:text-6xl font-extrabold text-indigo-600 dark:text-indigo-400 tabular-nums">
                      {current.answer}
                    </div>
                    {current.pairBreakdown && (
                      <div className="flex items-center justify-center gap-2">
                        {current.pairBreakdown.map((item, i) => (
                          <span
                            key={`${item.sound}-${i}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono text-xs font-bold text-slate-700 dark:text-slate-200"
                          >
                            <span className="text-indigo-600 dark:text-indigo-400">{item.sound}</span>
                            <span className="text-slate-400">→</span>
                            <span>{item.digit}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">{current.tip}</p>
              </div>
            ) : (
              <div className="mt-8 inline-flex items-center gap-1.5 text-xs text-slate-400">
                <Eye className="w-4 h-4" />
                <span>点击卡片或按空格键翻面核对</span>
              </div>
            )}
          </div>

          <div className="pb-[calc(1rem+env(safe-area-inset-bottom,0px))] md:pb-0">
            {!revealed ? (
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-semibold text-base shadow-sm hover:bg-indigo-700 active:scale-[0.99] transition cursor-pointer"
              >
                翻面核对 <span className="hidden sm:inline opacity-75 text-xs ml-1">[Space]</span>
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleJudge(false)}
                  className="flex flex-col items-center justify-center py-3.5 px-3 rounded-2xl bg-rose-50 text-rose-700 border-2 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900 font-bold active:scale-[0.98] transition cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-base">
                    <X className="w-5 h-5" /> 错 · 卡壳
                    <span className="hidden sm:inline text-xs font-normal opacity-70">[1]</span>
                  </span>
                  <span className="text-[11px] font-medium opacity-75 mt-0.5">加入队尾重练</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleJudge(true)}
                  className="flex flex-col items-center justify-center py-3.5 px-3 rounded-2xl bg-emerald-600 text-white border-2 border-emerald-600 font-bold hover:bg-emerald-700 active:scale-[0.98] transition cursor-pointer shadow-xs"
                >
                  <span className="inline-flex items-center gap-1.5 text-base">
                    <Check className="w-5 h-5" /> 对 · 过关
                    <span className="hidden sm:inline text-xs font-normal opacity-80">[Space]</span>
                  </span>
                  <span className="text-[11px] font-medium text-emerald-100 mt-0.5">继续下一题</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
