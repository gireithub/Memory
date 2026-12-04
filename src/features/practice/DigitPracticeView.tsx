import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Eye, EyeOff, Flag, PencilLine, Play, RefreshCw, Sparkles, Undo2, X } from 'lucide-react';
import { MajorCodeBadge } from '../../components/MajorCodeBadge';
import {
  QuestActiveBanner,
  QuestCompletionCard,
  QuestInlineBadge,
} from '../../components/QuestStageChrome';
import { TrackSegmentedControl } from '../../components/TrackDirectionBar';
import type { DailyQuestStage } from '../../core/dailyQuests';
import { chunkDigitsToPegs, generateRandomDigits, PI_DIGITS_100 } from '../../core/digitChunker';
import { getPegResetTimestamp, makeCardKey } from '../../core/fsrsEngine';
import { formatPegSequenceIndex } from '../../core/pegParser';
import { speakEnglishWord } from '../../core/tts';
import { useCardTapZones } from '../../hooks/useCardTapZones';
import { usePauseableTimer } from '../../hooks/usePauseableTimer';
import { useTrainingShortcuts } from '../../hooks/useTrainingShortcuts';
import { usePegStore, useProgressStore, useSyncStore, useUiStore } from '../../stores';
import type { DailyQuestCompletion, Track } from '../../types/peg';

type SourceType = 'random' | 'pi' | 'custom';
type PracticePhase = 'setup' | 'memorize' | 'recall' | 'result';

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

export const DigitPracticeView: React.FC = () => {
  const pegs = usePegStore((s) => s.pegs);
  const pegMap = usePegStore((s) => s.pegMap);
  const flagPegsWeak = usePegStore((s) => s.flagPegsWeak);

  const cards = useProgressStore((s) => s.cards);
  const pegResetAt = useProgressStore((s) => s.pegResetAt);
  const progressResetAt = useProgressStore((s) => s.progressResetAt);
  const recordReview = useProgressStore((s) => s.recordReview);
  const recordStudySession = useProgressStore((s) => s.recordStudySession);
  const completeDailyQuest = useProgressStore((s) => s.completeDailyQuest);

  const settings = useSyncStore((s) => s.settings);

  const trainIntent = useUiStore((s) => s.trainIntent);
  const getNextDailyQuest = useUiStore((s) => s.getNextDailyQuest);
  const launchNextDailyQuest = useUiStore((s) => s.launchNextDailyQuest);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const returnToDashboardFromQuest = useUiStore((s) => s.returnToDashboardFromQuest);
  const setMobileTrainingActive = useUiStore((s) => s.setMobileTrainingActive);
  const editingPegNum = useUiStore((s) => s.editingPegNum);
  const setEditingPegNum = useUiStore((s) => s.setEditingPegNum);
  const toast = useUiStore((s) => s.toast);

  const [activeQuest, setActiveQuest] = useState<DailyQuestStage | null>(null);
  const [questResult, setQuestResult] = useState<DailyQuestCompletion | null>(null);
  const [source, setSource] = useState<SourceType>('random');
  const [onlyLearnedRandom, setOnlyLearnedRandom] = useState<boolean>(true);
  const [length, setLength] = useState<number>(12);
  const [customInput, setCustomInput] = useState<string>('13800138000');
  const [track, setTrack] = useState<Track>(settings.primaryTrack);
  const [digits, setDigits] = useState<string>(() => generateRandomDigits(12));
  const [chunkSize, setChunkSize] = useState<1 | 2>(2);

  const [phase, setPhase] = useState<PracticePhase>('setup');
  const [showPegHints, setShowPegHints] = useState<boolean>(true);
  const [storyNotes, setStoryNotes] = useState<Record<number, string>>({});
  const [memorizeElapsedSec, setMemorizeElapsedSec] = useState<number>(0);

  // Recall step-by-step
  const [recallIdx, setRecallIdx] = useState<number>(0);
  const [chunkRevealed, setChunkRevealed] = useState<boolean>(false);
  const [recallMarks, setRecallMarks] = useState<boolean[]>([]);
  const handledNonceRef = useRef<number>(0);

  const learnedTwoDigitNums = useMemo(() => {
    const globalReset = progressResetAt > 0 ? progressResetAt : 0;
    return pegs
      .filter((p) => p.num.length === 2)
      .filter((p) => {
        const pegReset = getPegResetTimestamp(pegResetAt, p.num, track);
        const effectiveReset = pegReset > globalReset ? pegReset : globalReset;
        const f = cards[makeCardKey(p.num, track, 'forward')];
        const r = cards[makeCardKey(p.num, track, 'reverse')];
        const fActive = Boolean(
          f && f.reps > 0 && (effectiveReset === 0 || (f.lastReviewedAt ?? 0) >= effectiveReset)
        );
        const rActive = Boolean(
          r && r.reps > 0 && (effectiveReset === 0 || (r.lastReviewedAt ?? 0) >= effectiveReset)
        );
        return fActive || rActive;
      })
      .map((p) => p.num);
  }, [cards, pegResetAt, pegs, progressResetAt, track]);

  const chunks = useMemo(
    () => chunkDigitsToPegs(digits, pegMap, chunkSize),
    [chunkSize, digits, pegMap]
  );

  const getSlotAnchorTooltip = useCallback(
    (slotNum: string): string | undefined => {
      if (chunks.length > 100) return undefined;
      const anchorPeg = pegMap.get(slotNum);
      if (!anchorPeg) return undefined;
      if (track === 'en') {
        return `定位桩 ${slotNum}：${anchorPeg.enWord} (${anchorPeg.enMeaning})`;
      }
      if (track === 'both') {
        return `定位桩 ${slotNum}：${anchorPeg.zhWord} / ${anchorPeg.enWord} (${anchorPeg.enMeaning})`;
      }
      return `定位桩 ${slotNum}：${anchorPeg.zhWord}`;
    },
    [chunks.length, pegMap, track]
  );

  const {
    resetTimer: resetPracticeTimer,
    readElapsedMs: readPracticeElapsedMs,
  } = usePauseableTimer((phase === 'memorize' || phase === 'recall') && editingPegNum === null);
  const submittingRef = useRef<boolean>(false);
  const roundIdRef = useRef<number>(0);

  useEffect(() => {
    submittingRef.current = false;
  }, [recallIdx, chunkRevealed, phase]);

  useEffect(() => {
    setMobileTrainingActive(phase === 'recall');
    return () => setMobileTrainingActive(false);
  }, [phase, setMobileTrainingActive]);

  const startQuestPractice = useCallback(
    (stage: DailyQuestStage) => {
      roundIdRef.current += 1;
      submittingRef.current = false;
      const raw = stage.practiceDigits || generateRandomDigits(20);
      setActiveQuest(stage);
      setQuestResult(null);
      setSource(stage.practiceSource ?? 'random');
      setTrack(stage.track);
      setLength(raw.length);
      setDigits(raw);
      setChunkSize(stage.practiceChunkSize ?? 2);
      setStoryNotes({});
      setRecallIdx(0);
      setChunkRevealed(false);
      setRecallMarks([]);
      resetPracticeTimer();
      setPhase('memorize');
    },
    [resetPracticeTimer]
  );

  useEffect(() => {
    if (trainIntent.subTab !== 'practice') return;
    if (trainIntent.nonce === handledNonceRef.current) return;
    handledNonceRef.current = trainIntent.nonce;
    if (trainIntent.questStage && trainIntent.questStage.category === 'practice') {
      startQuestPractice(trainIntent.questStage);
    } else {
      setActiveQuest(null);
      setQuestResult(null);
    }
  }, [startQuestPractice, trainIntent]);

  const startMemorize = () => {
    roundIdRef.current += 1;
    submittingRef.current = false;
    setActiveQuest(null);
    setQuestResult(null);
    let raw = '';
    if (source === 'random') {
      if (onlyLearnedRandom && learnedTwoDigitNums.length >= 2) {
        const pairCount = Math.floor(length / 2);
        const picked: string[] = [];
        for (let i = 0; i < pairCount; i += 1) {
          picked.push(learnedTwoDigitNums[Math.floor(Math.random() * learnedTwoDigitNums.length)]);
        }
        raw = picked.join('') + (length % 2 === 1 ? String(Math.floor(Math.random() * 10)) : '');
      } else {
        raw = generateRandomDigits(length);
      }
    } else if (source === 'pi') {
      raw = PI_DIGITS_100.slice(0, length);
    } else {
      raw = customInput.replace(/\D/g, '');
    }
    if (!raw) return;
    setDigits(raw);
    setChunkSize(2);
    setStoryNotes({});
    setRecallIdx(0);
    setChunkRevealed(false);
    setRecallMarks([]);
    resetPracticeTimer();
    setPhase('memorize');
  };

  const enterRecall = () => {
    setMemorizeElapsedSec(Math.max(1, Math.round(readPracticeElapsedMs() / 1000)));
    setRecallIdx(0);
    setChunkRevealed(false);
    setRecallMarks([]);
    setPhase('recall');
  };

  const markRecall = useCallback(
    (ok: boolean) => {
      if (phase !== 'recall' || !chunkRevealed || submittingRef.current) return;
      submittingRef.current = true;
      const next = [...recallMarks, ok];
      setRecallMarks(next);
      setChunkRevealed(false);
      if (recallIdx + 1 >= chunks.length) {
        setPhase('result');
        const capturedRoundId = roundIdRef.current;
        const correctCount = next.filter(Boolean).length;
        const sourceLabel =
          activeQuest?.practiceRangeLabel ??
          (source === 'pi' ? '圆周率 π' : source === 'custom' ? '自定义' : '随机');
        void recordStudySession({
          mode: 'practice',
          track,
          durationMs: readPracticeElapsedMs(),
          totalItems: chunks.length,
          correctItems: correctCount,
          detail: activeQuest?.practiceRangeLabel ? sourceLabel : `${sourceLabel} ${digits.length} 位`,
        }).catch((err) => {
          toast(err instanceof Error ? err.message : '数字串训练记录保存失败', 'error');
        });

        // Gentle contextual feedback: boost review priority for missed chunks without resetting mature stability
        const missedNums = new Set<string>();
        for (let i = 0; i < chunks.length; i += 1) {
          const ch = chunks[i];
          if (!next[i] && ch.peg && !missedNums.has(ch.peg.num)) {
            missedNums.add(ch.peg.num);
            void recordReview({
              num: ch.peg.num,
              track,
              direction: 'forward',
              rating: 2,
              responseMs: settings.targetResponseMs * 2,
              mode: 'practice',
              isContextFeedback: true,
            }).catch(() => {});
          }
        }

        if (activeQuest) {
          void completeDailyQuest(activeQuest, {
            totalItems: chunks.length,
            correctItems: correctCount,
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
        setRecallIdx((i) => i + 1);
      }
    },
    [
      activeQuest,
      chunkRevealed,
      chunks,
      completeDailyQuest,
      digits.length,
      phase,
      readPracticeElapsedMs,
      recallIdx,
      recallMarks,
      recordReview,
      recordStudySession,
      settings.targetResponseMs,
      source,
      toast,
      track,
    ]
  );

  const currentRecallChunk = phase === 'recall' ? chunks[recallIdx] : undefined;
  const canUndoRecall = phase === 'recall' && recallIdx > 0 && recallMarks.length > 0;

  const handleRevealChunk = useCallback(() => {
    if (phase !== 'recall' || chunkRevealed || !currentRecallChunk) return;
    setChunkRevealed(true);
    if (
      settings.ttsAutoPlay &&
      (track === 'en' || track === 'both') &&
      currentRecallChunk.peg
    ) {
      speakEnglishWord(currentRecallChunk.peg.enWord, {
        rate: settings.ttsRate,
        voiceName: settings.ttsVoiceName,
      });
    }
  }, [
    chunkRevealed,
    currentRecallChunk,
    phase,
    settings.ttsAutoPlay,
    settings.ttsRate,
    settings.ttsVoiceName,
    track,
  ]);

  const handleUndoRecall = useCallback(() => {
    if (!canUndoRecall) return;
    setRecallIdx((i) => Math.max(0, i - 1));
    setRecallMarks((prev) => prev.slice(0, -1));
    setChunkRevealed(true);
  }, [canUndoRecall]);

  useTrainingShortcuts({
    enabled: phase === 'recall' && Boolean(currentRecallChunk),
    revealed: chunkRevealed,
    finished: phase !== 'recall',
    onReveal: handleRevealChunk,
    onPass: () => markRecall(true),
    onFail: () => markRecall(false),
    onUndo: canUndoRecall ? handleUndoRecall : undefined,
    onSpeak:
      chunkRevealed && currentRecallChunk?.peg && (track === 'en' || track === 'both')
        ? () =>
            speakEnglishWord(currentRecallChunk.peg!.enWord, {
              rate: settings.ttsRate,
              voiceName: settings.ttsVoiceName,
            })
        : undefined,
    onEdit:
      chunkRevealed && currentRecallChunk?.peg
        ? () => setEditingPegNum(currentRecallChunk.peg!.num)
        : undefined,
  });

  const cardTapProps = useCardTapZones({
    enabled: phase === 'recall' && Boolean(currentRecallChunk),
    revealed: chunkRevealed,
    onReveal: handleRevealChunk,
    onPass: () => markRecall(true),
    onFail: () => markRecall(false),
  });

  if (phase === 'setup') {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
            长数字串实战（拆桩编故事）
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            每 2 位数字自动拆成 1 个桩（奇数长度末位落到 1～9, 0 单位数桩），在脑内把相邻画面串成夸张故事再盲测回忆。
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              题目来源
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'random', label: '随机数字' },
                  { id: 'pi', label: '圆周率 π' },
                  { id: 'custom', label: '自定义' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setSource(s.id);
                    if (s.id === 'random' && ![8, 12, 20, 40].includes(length)) {
                      setLength(12);
                    } else if (s.id === 'pi' && ![20, 40, 60, 100].includes(length)) {
                      setLength(20);
                    }
                  }}
                  className={`touch-btn py-2 rounded-xl text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
                    source === s.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-[#0b1120] text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              辅助桩体系
            </label>
            <TrackSegmentedControl
              value={track}
              onChange={setTrack}
              includeBoth
              size="md"
              className="w-full grid grid-cols-3"
            />
          </div>
        </div>

        {source === 'custom' ? (
          <div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              输入任意数字串（手机号、日期、银行卡练习等）
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="输入要记忆的数字..."
              className="w-full rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0b1120] px-3.5 py-2.5 font-mono text-base text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
            />
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                数字长度（位）
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(source === 'pi' ? [20, 40, 60, 100] : [8, 12, 20, 40]).map((len) => (
                  <button
                    key={len}
                    type="button"
                    onClick={() => setLength(len)}
                    className={`touch-btn py-2.5 rounded-xl font-mono text-sm font-bold border transition-colors cursor-pointer tabular-nums ${
                      length === len
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-[#0b1120] text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {len} 位
                  </button>
                ))}
              </div>
            </div>

            {source === 'random' && (
              <label className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-[#1e293b]/50 border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer tabular-nums">
                <span>
                  仅从已学两位数字桩中随机出题（当前【{TRACK_LABELS[track]}】已学{' '}
                  <strong>{learnedTwoDigitNums.length}</strong> / 100 个两位桩）
                </span>
                <input
                  type="checkbox"
                  checked={onlyLearnedRandom && learnedTwoDigitNums.length >= 2}
                  disabled={learnedTwoDigitNums.length < 2}
                  onChange={(e) => setOnlyLearnedRandom(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600 shrink-0"
                />
              </label>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={startMemorize}
          className="touch-btn w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-indigo-600 text-white font-semibold text-base hover:bg-indigo-700 transition-colors cursor-pointer"
        >
          <Play className="w-5 h-5" /> 生成拆桩并开始编故事
        </button>
      </div>
    );
  }

  if (phase === 'memorize') {
    return (
      <div className="space-y-3.5">
        {activeQuest && (
          <QuestActiveBanner stage={activeQuest} onBack={() => setActiveTab('dashboard')} />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              步骤 1/2：逐桩串联故事（共 {digits.length} 位 = {chunks.length} 个桩）
            </h3>
            {source === 'pi' && (
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {activeQuest?.practiceRangeLabel ?? `圆周率 3. 后的前 ${digits.length} 位小数`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowPegHints((v) => !v)}
            className="touch-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
          >
            {showPegHints ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showPegHints ? '隐藏桩词（锻炼自译）' : '显示参考桩词'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
          {chunks.map((c) => {
            const slotLabel = formatPegSequenceIndex(c.index, chunks.length);
            return (
              <div
                key={c.index}
                className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span
                    title={getSlotAnchorTooltip(slotLabel)}
                    className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums"
                  >
                    #{slotLabel}
                  </span>
                  <span className="font-mono text-2xl font-extrabold text-indigo-600 dark:text-indigo-400 tabular-nums">
                    {c.num}
                  </span>
                </div>
                {showPegHints && c.peg && (
                  <div className="text-xs font-medium min-h-[1.25rem]">
                    {track === 'zh' ? (
                      <span className="text-slate-800 dark:text-slate-100 font-semibold">
                        {c.peg.zhWord}
                      </span>
                    ) : track === 'en' ? (
                      <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                        {c.peg.enWord} ({c.peg.enMeaning})
                      </span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        <span className="px-1.5 py-0.5 rounded-md bg-amber-50/80 text-amber-800 border border-amber-200/70 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70 font-semibold">
                          {c.peg.zhWord}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md bg-indigo-50/80 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/70 font-semibold">
                          {c.peg.enWord}
                        </span>
                      </div>
                    )}
                  </div>
                )}
                <input
                  type="text"
                  value={storyNotes[c.index] ?? ''}
                  onChange={(e) =>
                    setStoryNotes((prev) => ({ ...prev, [c.index]: e.target.value }))
                  }
                  placeholder="可选：动作/连接词"
                  className="w-full rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50 dark:bg-[#0b1120] px-2 py-1 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            );
          })}
        </div>

        <div className="flex gap-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] md:pb-0">
          <button
            type="button"
            onClick={() => setPhase('setup')}
            className="touch-btn px-4 py-3.5 rounded-2xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            重选
          </button>
          <button
            type="button"
            onClick={enterRecall}
            className="touch-btn flex-1 py-3.5 rounded-2xl bg-indigo-600 text-white font-semibold text-base hover:bg-indigo-700 transition-colors cursor-pointer"
          >
            我记住故事了，开始盲测回忆 →
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'recall') {
    const current = currentRecallChunk;
    return (
      <div className="flex-1 min-h-0 flex flex-col gap-2 sm:gap-2.5">
        <div className="shrink-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 px-0.5 tabular-nums min-w-0">
            {activeQuest ? (
              <QuestInlineBadge
                stage={activeQuest}
                detail={activeQuest.practiceRangeLabel ?? '数字实战'}
              />
            ) : (
              <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                盲测回忆 · {TRACK_LABELS[track]}
              </span>
            )}
            <div className="shrink-0 flex items-center gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {formatPegSequenceIndex(recallIdx, chunks.length)}/{chunks.length}
              </span>
              <span>记忆 {memorizeElapsedSec}s</span>
            </div>
          </div>
          <div className="h-1 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-indigo-600 transition-all duration-200"
              style={{
                width: `${((recallIdx + (chunkRevealed ? 1 : 0)) / Math.max(1, chunks.length)) * 100}%`,
              }}
            />
          </div>
        </div>

        {/* Already recalled strip (bounded height so long strings never push buttons) */}
        <div className="shrink-0 max-h-[5.25rem] overflow-y-auto flex flex-wrap gap-1.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-3 min-h-[50px] tabular-nums">
          {chunks.map((c, i) => {
            if (i < recallIdx) {
              const ok = recallMarks[i];
              return (
                <span
                  key={c.index}
                  className={`px-2 py-1 rounded-lg font-mono text-sm font-bold border ${
                    ok
                      ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:text-emerald-300'
                      : 'bg-rose-500/10 text-rose-700 border-rose-500/20 dark:text-rose-300'
                  }`}
                >
                  {c.num}
                </span>
              );
            }
            if (i === recallIdx) {
              return (
                <span
                  key={c.index}
                  className="px-2.5 py-1 rounded-lg font-mono text-sm font-bold bg-indigo-600 text-white"
                >
                  {chunkRevealed ? c.num : '??'}
                </span>
              );
            }
            return (
              <span
                key={c.index}
                className="px-2 py-1 rounded-lg font-mono text-sm text-slate-400 dark:text-slate-500 bg-slate-100 dark:bg-[#1e293b]/60"
              >
                ··
              </span>
            );
          })}
        </div>

        {current && (
          <div
            {...cardTapProps}
            className="flex-1 min-h-0 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 flex flex-col overflow-hidden cursor-pointer select-none touch-manipulation"
          >
            <div
              data-no-back-tap="true"
              className="shrink-0 h-11 px-3.5 pt-2 flex items-center justify-end gap-1"
            >
              {canUndoRecall && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleUndoRecall();
                  }}
                  title="撤回上一段判定 (快捷键 Z / ⌘Z)"
                  aria-label="撤回上一段判定"
                  className="touch-btn shrink-0 inline-flex items-center gap-1 p-2 rounded-xl border border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1e293b] hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                >
                  <Undo2 className="w-4 h-4" />
                  <kbd className="desktop-kbd">Z</kbd>
                </button>
              )}
              {chunkRevealed && current.peg && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingPegNum(current.peg!.num);
                  }}
                  title="编辑桩词 / 笔记 / 配图 (快捷键 N)"
                  aria-label="编辑当前数字桩"
                  className="touch-btn shrink-0 inline-flex items-center gap-1 p-2 rounded-xl border border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1e293b] hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                >
                  <PencilLine className="w-4 h-4" />
                  <kbd className="desktop-kbd">N</kbd>
                </button>
              )}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-6 flex flex-col items-center text-center">
              {/* Upper prompt & digit slot (identical vertical position before & after reveal) */}
              <div className="w-full pt-3 sm:pt-6 pb-2 shrink-0 flex flex-col items-center">
                <p className="text-xs text-slate-400 dark:text-slate-500 mb-2 tabular-nums">
                  沿着你的故事画面，第{' '}
                  <span
                    title={getSlotAnchorTooltip(formatPegSequenceIndex(current.index, chunks.length))}
                    className="font-mono"
                  >
                    #{formatPegSequenceIndex(current.index, chunks.length)}
                  </span>{' '}
                  个桩是什么数字？
                </p>
                {storyNotes[current.index] && (
                  <span className="mb-3 px-3 py-1 rounded-lg border border-indigo-200/80 dark:border-indigo-800/70 text-xs bg-indigo-50/70 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                    你的故事线索：{storyNotes[current.index]}
                  </span>
                )}
                <div
                  className={`font-mono text-6xl font-extrabold tabular-nums leading-none ${
                    chunkRevealed
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-300 dark:text-slate-700'
                  }`}
                >
                  {chunkRevealed ? current.num : '??'}
                </div>
              </div>

              {/* Lower reveal zone */}
              <div className="w-full flex-1 flex flex-col items-center justify-start">
                {chunkRevealed ? (
                  <div className="mt-5 pt-4 border-t border-slate-200/80 dark:border-slate-800 w-full max-w-md space-y-3">
                    {current.peg && track === 'zh' && (
                      <div className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                        {current.peg.zhWord}
                      </div>
                    )}
                    {current.peg && track === 'en' && (
                      <MajorCodeBadge
                        peg={current.peg}
                        ttsRate={settings.ttsRate}
                        ttsVoiceName={settings.ttsVoiceName}
                        size="sm"
                      />
                    )}
                    {current.peg && track === 'both' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/25 px-3 py-2">
                          <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            中文桩
                          </div>
                          <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                            {current.peg.zhWord}
                          </div>
                        </div>
                        <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/50 dark:bg-indigo-950/25 px-3 py-2 flex flex-col items-center">
                          <div className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                            Major System
                          </div>
                          <MajorCodeBadge
                            peg={current.peg}
                            ttsRate={settings.ttsRate}
                            ttsVoiceName={settings.ttsVoiceName}
                            size="sm"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-8 inline-flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
                    <Eye className="w-4 h-4" />
                    <span>点击卡片揭晓数字</span>
                    <kbd className="desktop-kbd ml-1">Space</kbd>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {Boolean(settings.showCardActionButtons) && (
          <div className="shrink-0">
            {!chunkRevealed ? (
              <button
                type="button"
                onClick={handleRevealChunk}
                className="touch-btn w-full h-[68px] px-4 rounded-2xl border border-indigo-600 bg-indigo-600 text-white font-semibold text-base hover:bg-indigo-700 active:scale-[0.99] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>揭晓本段数字核对</span>
                <kbd className="desktop-kbd bg-indigo-500/40 border-indigo-300/40 text-white">
                  Space
                </kbd>
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => markRecall(false)}
                  className="touch-btn h-[68px] px-3 rounded-2xl flex items-center justify-center gap-1.5 bg-rose-50/80 text-rose-700 border border-rose-200/90 hover:bg-rose-100/80 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/70 dark:hover:bg-rose-950/70 font-bold active:scale-[0.98] transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" /> 没想起
                  <kbd className="desktop-kbd">1</kbd>
                </button>
                <button
                  type="button"
                  onClick={() => markRecall(true)}
                  className="touch-btn h-[68px] px-3 rounded-2xl flex items-center justify-center gap-1.5 bg-emerald-600 text-white border border-emerald-600 font-bold hover:bg-emerald-700 active:scale-[0.98] transition-colors cursor-pointer"
                >
                  <Check className="w-5 h-5" /> 回忆正确
                  <kbd className="desktop-kbd bg-emerald-500/40 border-emerald-300/40 text-white">
                    Space
                  </kbd>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Result phase
  const correctChunks = recallMarks.filter(Boolean).length;
  const accuracy = chunks.length > 0 ? Math.round((correctChunks / chunks.length) * 100) : 0;
  const missedChunks = chunks.filter((_, i) => !recallMarks[i]);

  return (
    <div className="space-y-4">
      {activeQuest && (
        <QuestCompletionCard
          stage={activeQuest}
          completion={questResult}
          mistakeCount={missedChunks.length}
          nextQuestTarget={getNextDailyQuest(activeQuest.track, activeQuest.id)}
          onNextStage={() => launchNextDailyQuest(activeQuest.track, activeQuest.id)}
          onBackToHub={() => returnToDashboardFromQuest(activeQuest.track)}
          onReplayStage={() => startQuestPractice(activeQuest)}
        />
      )}

      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-6 space-y-5 text-center">
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400">
          <Sparkles className="w-6 h-6" />
        </div>
        <div>
          <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            盲测完成：{accuracy}% 正确（{correctChunks}/{chunks.length} 段）
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            共 {digits.length} 位数字 · 编故事记忆耗时 {memorizeElapsedSec} 秒 · {TRACK_LABELS[track]}
          </p>
        </div>

        <div className="flex flex-wrap justify-center gap-1.5 tabular-nums">
          {chunks.map((c, i) => {
            const slotLabel = formatPegSequenceIndex(c.index, chunks.length);
            return (
              <div
                key={c.index}
                title={getSlotAnchorTooltip(slotLabel)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-mono font-bold border ${
                  recallMarks[i]
                    ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-300'
                    : 'bg-rose-500/10 text-rose-700 border-rose-500/25 dark:text-rose-300'
                }`}
              >
                <span className="mr-1 text-[10px] font-normal opacity-60">#{slotLabel}</span>
                {c.num}
                {c.peg && (
                  <span className="ml-1 font-sans font-normal opacity-80">
                    {track === 'en'
                      ? c.peg.enWord
                      : track === 'both'
                        ? `${c.peg.zhWord}/${c.peg.enWord}`
                        : c.peg.zhWord}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap justify-center gap-2 pt-2">
          {missedChunks.length > 0 && (
            <button
              type="button"
              onClick={() => void flagPegsWeak(missedChunks.map((c) => c.num), track)}
              className="touch-btn inline-flex items-center gap-1.5 px-4 py-3 rounded-2xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 transition-colors cursor-pointer tabular-nums"
            >
              <Flag className="w-4 h-4" /> 把 {missedChunks.length} 个卡壳桩标为【
              {TRACK_LABELS[track]}】弱桩
            </button>
          )}
          <button
            type="button"
            onClick={startMemorize}
            className="touch-btn inline-flex items-center gap-1.5 px-5 py-3 rounded-2xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" /> 自由模式再挑战一串
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveQuest(null);
              setPhase('setup');
            }}
            className="touch-btn px-4 py-3 rounded-2xl bg-slate-100 dark:bg-[#1e293b] border border-slate-200/80 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 text-sm font-semibold hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            修改配置
          </button>
        </div>
      </div>
    </div>
  );
};
