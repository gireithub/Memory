import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Eye, EyeOff, Flag, Play, RefreshCw, Sparkles, X } from 'lucide-react';
import { MajorCodeBadge } from '../../components/MajorCodeBadge';
import { QuestActiveBanner, QuestCompletionCard } from '../../components/QuestStageChrome';
import { useApp } from '../../context/AppContext';
import type { DailyQuestStage } from '../../core/dailyQuests';
import { chunkDigitsToPegs, generateRandomDigits, PI_DIGITS_100 } from '../../core/digitChunker';
import { makeCardKey } from '../../core/fsrsEngine';
import type { DailyQuestCompletion, Track } from '../../types/peg';

type SourceType = 'random' | 'pi' | 'custom';
type PracticePhase = 'setup' | 'memorize' | 'recall' | 'result';

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

export const DigitPracticeView: React.FC = () => {
  const {
    pegs,
    pegMap,
    cards,
    settings,
    trainIntent,
    flagPegsWeak,
    recordStudySession,
    completeDailyQuest,
    launchNextDailyQuest,
    setActiveTab,
    setMobileTrainingActive,
  } = useApp();

  const [activeQuest, setActiveQuest] = useState<DailyQuestStage | null>(null);
  const [questResult, setQuestResult] = useState<DailyQuestCompletion | null>(null);
  const [source, setSource] = useState<SourceType>('random');
  const [onlyLearnedRandom, setOnlyLearnedRandom] = useState<boolean>(true);
  const [length, setLength] = useState<number>(12);
  const [customInput, setCustomInput] = useState<string>('13800138000');
  const [track, setTrack] = useState<Track>(settings.primaryTrack);
  const [digits, setDigits] = useState<string>(() => generateRandomDigits(12));

  const [phase, setPhase] = useState<PracticePhase>('setup');
  const [showPegHints, setShowPegHints] = useState<boolean>(true);
  const [storyNotes, setStoryNotes] = useState<Record<number, string>>({});
  const [memorizeStartedAt, setMemorizeStartedAt] = useState<number>(0);
  const [memorizeElapsedSec, setMemorizeElapsedSec] = useState<number>(0);

  // Recall step-by-step
  const [recallIdx, setRecallIdx] = useState<number>(0);
  const [chunkRevealed, setChunkRevealed] = useState<boolean>(false);
  const [recallMarks, setRecallMarks] = useState<boolean[]>([]);
  const handledNonceRef = useRef<number>(0);

  const learnedTwoDigitNums = useMemo(() => {
    return pegs
      .filter((p) => p.num.length === 2)
      .filter((p) => {
        const f = cards[makeCardKey(p.num, track, 'forward')];
        const r = cards[makeCardKey(p.num, track, 'reverse')];
        return (f && f.reps > 0) || (r && r.reps > 0);
      })
      .map((p) => p.num);
  }, [cards, pegs, track]);

  const chunks = useMemo(() => chunkDigitsToPegs(digits, pegMap), [digits, pegMap]);

  useEffect(() => {
    setMobileTrainingActive(phase === 'recall');
    return () => setMobileTrainingActive(false);
  }, [phase, setMobileTrainingActive]);

  const startQuestPractice = (stage: DailyQuestStage) => {
    const raw = stage.practiceDigits || generateRandomDigits(20);
    setActiveQuest(stage);
    setQuestResult(null);
    setSource(stage.practiceSource ?? 'random');
    setTrack(stage.track);
    setLength(raw.length);
    setDigits(raw);
    setStoryNotes({});
    setRecallIdx(0);
    setChunkRevealed(false);
    setRecallMarks([]);
    setMemorizeStartedAt(Date.now());
    setPhase('memorize');
  };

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
  }, [trainIntent]);

  const startMemorize = () => {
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
    setStoryNotes({});
    setRecallIdx(0);
    setChunkRevealed(false);
    setRecallMarks([]);
    setMemorizeStartedAt(Date.now());
    setPhase('memorize');
  };

  const enterRecall = () => {
    setMemorizeElapsedSec(Math.max(1, Math.round((Date.now() - memorizeStartedAt) / 1000)));
    setRecallIdx(0);
    setChunkRevealed(false);
    setRecallMarks([]);
    setPhase('recall');
  };

  const markRecall = (ok: boolean) => {
    const next = [...recallMarks, ok];
    setRecallMarks(next);
    setChunkRevealed(false);
    if (recallIdx + 1 >= chunks.length) {
      setPhase('result');
      const correctCount = next.filter(Boolean).length;
      const sourceLabel =
        activeQuest?.practiceRangeLabel ??
        (source === 'pi' ? '圆周率 π' : source === 'custom' ? '自定义' : '随机');
      void recordStudySession({
        mode: 'practice',
        track,
        durationMs: Date.now() - memorizeStartedAt,
        totalItems: chunks.length,
        correctItems: correctCount,
        detail: activeQuest?.practiceRangeLabel ? sourceLabel : `${sourceLabel} ${digits.length} 位`,
      });
      if (activeQuest) {
        void completeDailyQuest(activeQuest, {
          totalItems: chunks.length,
          correctItems: correctCount,
        }).then((res) => setQuestResult(res));
      }
    } else {
      setRecallIdx((i) => i + 1);
    }
  };

  if (phase === 'setup') {
    return (
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="text-lg font-bold">长数字串实战（拆桩编故事）</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            每 2 位数字自动拆成 1 个桩（奇数长度末位落到 0～9 单位数桩），在脑内把相邻画面串成夸张故事再盲测回忆。
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">题目来源</label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'random', label: '随机数字' },
                { id: 'pi', label: '圆周率 π' },
                { id: 'custom', label: '自定义' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSource(s.id as SourceType)}
                  className={`py-2 rounded-xl text-xs sm:text-sm font-semibold border transition cursor-pointer ${
                    source === s.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">辅助桩体系</label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'zh', label: '中文' },
                { id: 'en', label: 'Major System' },
                { id: 'both', label: '双语' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTrack(t.id as Track)}
                  className={`py-2 px-1 rounded-xl text-xs sm:text-sm font-semibold border transition cursor-pointer ${
                    track === t.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {source === 'custom' ? (
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">
              输入任意数字串（手机号、日期、银行卡练习等）
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="输入要记忆的数字..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 font-mono text-base"
            />
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1.5">
                数字长度（位）
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(source === 'pi' ? [20, 40, 60, 100] : [8, 12, 20, 40]).map((len) => (
                  <button
                    key={len}
                    type="button"
                    onClick={() => setLength(len)}
                    className={`py-2.5 rounded-xl font-mono text-sm font-bold border transition cursor-pointer ${
                      length === len
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {len} 位
                  </button>
                ))}
              </div>
            </div>

            {source === 'random' && (
              <label className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 text-xs cursor-pointer">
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
          className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-indigo-600 text-white font-bold text-base hover:bg-indigo-700 cursor-pointer"
        >
          <Play className="w-5 h-5" /> 生成拆桩并开始编故事
        </button>
      </div>
    );
  }

  if (phase === 'memorize') {
    return (
      <div className="space-y-4">
        {activeQuest && (
          <QuestActiveBanner stage={activeQuest} onBack={() => setActiveTab('dashboard')} />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold">
              步骤 1/2：逐桩串联故事（共 {digits.length} 位 = {chunks.length} 个桩）
            </h3>
            {source === 'pi' && (
              <p className="text-xs text-slate-500">
                {activeQuest?.practiceRangeLabel ?? `圆周率 3. 后的前 ${digits.length} 位小数`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowPegHints((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer"
          >
            {showPegHints ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showPegHints ? '隐藏桩词（锻炼自译）' : '显示参考桩词'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
          {chunks.map((c) => (
            <div
              key={c.index}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-400">#{c.index + 1}</span>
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
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-semibold">
                        {c.peg.zhWord}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 font-semibold">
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
                className="w-full rounded-lg bg-slate-50 dark:bg-slate-800/70 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          ))}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setPhase('setup')}
            className="px-4 py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold cursor-pointer"
          >
            重选
          </button>
          <button
            type="button"
            onClick={enterRecall}
            className="flex-1 py-3.5 rounded-2xl bg-indigo-600 text-white font-bold text-base hover:bg-indigo-700 cursor-pointer"
          >
            我记住故事了，开始盲测回忆 →
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'recall') {
    const current = chunks[recallIdx];
    return (
      <div className="space-y-4">
        {activeQuest && (
          <QuestActiveBanner stage={activeQuest} onBack={() => setActiveTab('dashboard')} />
        )}
        <div className="flex items-center justify-between text-xs text-slate-500 px-1">
          <span>
            盲测回忆第 {recallIdx + 1} / {chunks.length} 段
          </span>
          <span>记忆用时 {memorizeElapsedSec}s</span>
        </div>

        {/* Already recalled strip */}
        <div className="flex flex-wrap gap-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 min-h-[52px]">
          {chunks.map((c, i) => {
            if (i < recallIdx) {
              const ok = recallMarks[i];
              return (
                <span
                  key={c.index}
                  className={`px-2 py-1 rounded-lg font-mono text-sm font-bold ${
                    ok
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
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
                  className="px-2.5 py-1 rounded-lg font-mono text-sm font-bold bg-indigo-600 text-white animate-pulse"
                >
                  {chunkRevealed ? c.num : '??'}
                </span>
              );
            }
            return (
              <span
                key={c.index}
                className="px-2 py-1 rounded-lg font-mono text-sm text-slate-400 bg-slate-100 dark:bg-slate-800"
              >
                ··
              </span>
            );
          })}
        </div>

        {current && (
          <div
            onClick={() => !chunkRevealed && setChunkRevealed(true)}
            className="min-h-[250px] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-col items-center justify-center text-center cursor-pointer select-none"
          >
            <p className="text-xs text-slate-400 mb-2">
              沿着你的故事画面，第 #{current.index + 1} 个桩是什么数字？
            </p>
            {storyNotes[current.index] && (
              <span className="mb-3 px-3 py-1 rounded-full text-xs bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                你的故事线索：{storyNotes[current.index]}
              </span>
            )}
            {chunkRevealed ? (
              <div className="w-full max-w-md space-y-3">
                <div className="font-mono text-6xl font-extrabold text-indigo-600 dark:text-indigo-400">
                  {current.num}
                </div>
                {current.peg && track === 'zh' && (
                  <div className="text-xl font-bold text-slate-900 dark:text-white">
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
                    <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 px-3 py-2">
                      <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300">中文桩</div>
                      <div className="text-lg font-bold">{current.peg.zhWord}</div>
                    </div>
                    <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 px-3 py-2 flex flex-col items-center">
                      <div className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300">Major System</div>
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
              <div className="font-mono text-6xl font-extrabold text-slate-300 dark:text-slate-700">
                ??
              </div>
            )}
          </div>
        )}

        <div className="pb-[calc(1rem+env(safe-area-inset-bottom,0px))] md:pb-0">
          {!chunkRevealed ? (
            <button
              type="button"
              onClick={() => setChunkRevealed(true)}
              className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-bold cursor-pointer"
            >
              揭晓本段数字核对
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => markRecall(false)}
                className="flex items-center justify-center gap-2 py-4 rounded-2xl bg-rose-50 text-rose-700 border-2 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900 font-bold cursor-pointer"
              >
                <X className="w-5 h-5" /> 错 · 没想起
              </button>
              <button
                type="button"
                onClick={() => markRecall(true)}
                className="flex items-center justify-center gap-2 py-4 rounded-2xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 cursor-pointer"
              >
                <Check className="w-5 h-5" /> 对 · 回忆正确
              </button>
            </div>
          )}
        </div>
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
          onNextStage={() => launchNextDailyQuest(activeQuest.track, activeQuest.id)}
          onBackToHub={() => setActiveTab('dashboard')}
          onReplayStage={() => startQuestPractice(activeQuest)}
        />
      )}

      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5 text-center">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
          <Sparkles className="w-7 h-7" />
        </div>
        <div>
          <h3 className="text-xl font-bold">
            盲测完成：{accuracy}% 正确（{correctChunks}/{chunks.length} 段）
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            共 {digits.length} 位数字 · 编故事记忆耗时 {memorizeElapsedSec} 秒 · {TRACK_LABELS[track]}
          </p>
        </div>

        <div className="flex flex-wrap justify-center gap-1.5">
          {chunks.map((c, i) => (
            <div
              key={c.index}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-mono font-bold border ${
                recallMarks[i]
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900'
                  : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900'
              }`}
            >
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
          ))}
        </div>

        <div className="flex flex-wrap justify-center gap-2 pt-2">
          {missedChunks.length > 0 && (
            <button
              type="button"
              onClick={() => flagPegsWeak(missedChunks.map((c) => c.num), track)}
              className="inline-flex items-center gap-1.5 px-4 py-3 rounded-2xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 cursor-pointer"
            >
              <Flag className="w-4 h-4" /> 把 {missedChunks.length} 个卡壳桩标为【{TRACK_LABELS[track]}】弱桩
            </button>
          )}
          <button
            type="button"
            onClick={startMemorize}
            className="inline-flex items-center gap-1.5 px-5 py-3 rounded-2xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" /> 自由模式再挑战一串
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveQuest(null);
              setPhase('setup');
            }}
            className="px-4 py-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold cursor-pointer"
          >
            修改配置
          </button>
        </div>
      </div>
    </div>
  );
};
