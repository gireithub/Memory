import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Flame, Play, RotateCcw, Trophy, X, Zap } from 'lucide-react';
import { MajorCodeBadge } from '../../components/MajorCodeBadge';
import { QuestActiveBanner, QuestCompletionCard } from '../../components/QuestStageChrome';
import { useApp } from '../../context/AppContext';
import type { DailyQuestStage } from '../../core/dailyQuests';
import { computeMedian, computePegMastery } from '../../core/fsrsEngine';
import { PEG_GROUPS } from '../../core/pegParser';
import { speakEnglishWord } from '../../core/tts';
import type {
  DailyQuestCompletion,
  Direction,
  MergedPeg,
  RatingLevel,
  Track,
} from '../../types/peg';

interface SpeedResultItem {
  peg: MergedPeg;
  responseMs: number;
  passed: boolean;
}

export const SpeedDrillView: React.FC = () => {
  const {
    pegs,
    cards,
    reviewLogs,
    settings,
    trainIntent,
    recordReview,
    flagPegsWeak,
    completeDailyQuest,
    launchNextDailyQuest,
    setActiveTab,
  } = useApp();

  const [activeQuest, setActiveQuest] = useState<DailyQuestStage | null>(null);
  const [questResult, setQuestResult] = useState<DailyQuestCompletion | null>(null);
  const [track, setTrack] = useState<Track>(settings.primaryTrack);
  const [direction, setDirection] = useState<Direction>('forward');
  const [pool, setPool] = useState<string>('all'); // 'all' | 'weak' | groupId
  const [count, setCount] = useState<number>(30);
  const [phase, setPhase] = useState<'setup' | 'running' | 'summary'>('setup');

  const [deck, setDeck] = useState<MergedPeg[]>([]);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [responseMs, setResponseMs] = useState(0);
  const [liveMs, setLiveMs] = useState(0);
  const [results, setResults] = useState<SpeedResultItem[]>([]);

  const shownAtRef = useRef<number>(performance.now());
  const handledNonceRef = useRef<number>(0);
  const isMistakeRetryRef = useRef<boolean>(false);

  const startRound = useCallback(
    (items: MergedPeg[], nextTrack = track, nextDir = direction) => {
      if (items.length === 0) return;
      const shuffled = [...items].sort(() => Math.random() - 0.5);
      setTrack(nextTrack);
      setDirection(nextDir);
      setDeck(shuffled);
      setIdx(0);
      setRevealed(false);
      setResults([]);
      setPhase('running');
      shownAtRef.current = performance.now();
    },
    [direction, track]
  );

  // Support deep launch from Daily Quests or Heatmap "专项轰炸红橙慢桩"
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
      const set = new Set(nums);
      const selected = pegs.filter((p) => set.has(p.num));
      if (selected.length > 0) {
        startRound(selected, t, d);
      }
      return;
    }

    setActiveQuest(null);
    setQuestResult(null);
    if (trainIntent.specificNums && trainIntent.specificNums.length > 0) {
      const set = new Set(trainIntent.specificNums);
      const selected = pegs.filter((p) => set.has(p.num));
      if (selected.length > 0) {
        startRound(selected, t, d);
      }
    } else if (trainIntent.groupId === 'weak') {
      setPool('weak');
    }
  }, [direction, pegs, startRound, track, trainIntent]);

  const candidatePegs = useMemo(() => {
    if (pool === 'all') return pegs;
    if (pool === 'weak') {
      const now = Date.now();
      return pegs.filter((p) => {
        const m = computePegMastery(
          p.num,
          track,
          direction,
          cards,
          reviewLogs,
          settings.targetResponseMs,
          now,
          p.flaggedWeak
        );
        return m.status === 'weak' || m.status === 'slow';
      });
    }
    return pegs.filter((p) => p.group === pool);
  }, [cards, direction, pegs, pool, reviewLogs, settings.targetResponseMs, track]);

  const current = deck[idx];

  useEffect(() => {
    if (phase !== 'running' || revealed || !current) return;
    shownAtRef.current = performance.now();
    setLiveMs(0);
    const timer = window.setInterval(() => {
      setLiveMs(Math.round(performance.now() - shownAtRef.current));
    }, 50);
    return () => window.clearInterval(timer);
  }, [current, idx, phase, revealed]);

  const handleReveal = useCallback(() => {
    if (phase !== 'running' || revealed || !current) return;
    const ms = Math.max(50, Math.round(performance.now() - shownAtRef.current));
    setResponseMs(ms);
    setRevealed(true);
    if (settings.ttsAutoPlay && (track === 'en' || track === 'both')) {
      speakEnglishWord(current.enWord, { rate: settings.ttsRate, voiceName: settings.ttsVoiceName });
    }
  }, [current, phase, revealed, settings.ttsAutoPlay, settings.ttsRate, settings.ttsVoiceName, track]);

  const handleJudge = useCallback(
    async (passed: boolean) => {
      if (phase !== 'running' || !revealed || !current) return;
      const target = settings.targetResponseMs;
      let rating: RatingLevel = 1;
      if (passed) {
        rating = responseMs <= target ? 4 : responseMs <= target * 2 ? 3 : 2;
      }

      await recordReview({
        num: current.num,
        track,
        direction,
        rating,
        responseMs,
        mode: 'speed',
      });

      const nextResults = [...results, { peg: current, responseMs, passed }];
      setResults(nextResults);

      if (idx + 1 >= deck.length) {
        setPhase('summary');
        if (activeQuest) {
          const passedCount = nextResults.filter((r) => r.passed).length;
          const medianMs = computeMedian(nextResults.map((r) => r.responseMs));
          void completeDailyQuest(activeQuest, {
            totalItems: nextResults.length,
            correctItems: passedCount,
            medianMs,
            isMistakeRetry: isMistakeRetryRef.current,
          }).then((res) => setQuestResult(res));
        }
      } else {
        setIdx((i) => i + 1);
        setRevealed(false);
      }
    },
    [activeQuest, completeDailyQuest, current, deck.length, direction, idx, phase, recordReview, responseMs, results, revealed, settings.targetResponseMs, track]
  );

  useEffect(() => {
    if (phase !== 'running') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (!revealed) handleReveal();
        else handleJudge(true);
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
  }, [handleJudge, handleReveal, phase, revealed]);

  const summaryStats = useMemo(() => {
    if (results.length === 0) return null;
    const times = results.map((r) => r.responseMs).sort((a, b) => a - b);
    const median = computeMedian(times) ?? 0;
    const p90 = times[Math.min(times.length - 1, Math.floor(times.length * 0.9))];
    const passedCount = results.filter((r) => r.passed).length;
    const reflexCount = results.filter((r) => r.passed && r.responseMs <= settings.targetResponseMs).length;
    const slowest = [...results]
      .sort((a, b) => (a.passed === b.passed ? b.responseMs - a.responseMs : a.passed ? 1 : -1))
      .slice(0, 10);
    return {
      median,
      p90,
      passRate: Math.round((passedCount / results.length) * 100),
      reflexRate: Math.round((reflexCount / results.length) * 100),
      slowest,
      missedNums: results.filter((r) => !r.passed).map((r) => r.peg.num),
    };
  }, [results, settings.targetResponseMs]);

  if (phase === 'setup') {
    const effectiveCount = Math.min(count, candidatePegs.length);
    return (
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Zap className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-lg font-bold">条件反射竞速</h3>
            <p className="text-xs text-slate-500">
              目标：在 {(settings.targetResponseMs / 1000).toFixed(1)}s 内大脑自动弹出画面，揪出卡顿慢桩
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">训练体系</label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'zh', label: '中文' },
                { id: 'en', label: '英文' },
                { id: 'both', label: '双语' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTrack(t.id as Track)}
                  className={`py-2 rounded-xl text-sm font-semibold border transition cursor-pointer ${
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

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">方向</label>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                { id: 'forward', label: '正向 数字→桩' },
                { id: 'reverse', label: '反向 桩→数字' },
              ].map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDirection(d.id as Direction)}
                  className={`py-2 rounded-xl text-sm font-semibold border transition cursor-pointer ${
                    direction === d.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">抽题池</label>
            <select
              value={pool}
              onChange={(e) => setPool(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm font-medium"
            >
              <option value="all">全部 110 桩</option>
              <option value="weak">仅红/橙慢桩与弱桩（当前匹配 {pool === 'weak' ? candidatePegs.length : '动态'} 个）</option>
              {PEG_GROUPS.map((g) => (
                <option key={g.id} value={g.id}>
                  分组：{g.label}（10 桩）
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">单轮题量</label>
            <div className="grid grid-cols-4 gap-1.5">
              {[10, 30, 50, 110].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  className={`py-2 rounded-xl text-sm font-semibold border transition cursor-pointer ${
                    count === n
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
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
            const picked = [...candidatePegs].sort(() => Math.random() - 0.5).slice(0, effectiveCount);
            startRound(picked);
          }}
          className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl bg-indigo-600 text-white font-bold text-base hover:bg-indigo-700 disabled:opacity-40 transition cursor-pointer"
        >
          <Play className="w-5 h-5" />
          {effectiveCount === 0 ? '当前范围没有可刷的慢桩（太棒了！）' : `开始竞速（${effectiveCount} 题）`}
        </button>
      </div>
    );
  }

  if (phase === 'summary' && summaryStats) {
    const failedPegs = results.filter((r) => !r.passed).map((r) => r.peg);
    return (
      <div className="space-y-4">
        {activeQuest && (
          <QuestCompletionCard
            stage={activeQuest}
            completion={questResult}
            mistakeCount={failedPegs.length}
            onNextStage={() => launchNextDailyQuest(activeQuest.track, activeQuest.id)}
            onBackToHub={() => setActiveTab('dashboard')}
            onRetryMistakes={
              failedPegs.length > 0
                ? () => {
                    isMistakeRetryRef.current = true;
                    setQuestResult(null);
                    startRound(failedPegs, activeQuest.track, activeQuest.direction ?? 'forward');
                  }
                : undefined
            }
            onReplayStage={() => {
              const nums = new Set(activeQuest.targetNums ?? []);
              const selected = pegs.filter((p) => nums.has(p.num));
              if (selected.length > 0) {
                isMistakeRetryRef.current = false;
                setQuestResult(null);
                startRound(selected, activeQuest.track, activeQuest.direction ?? 'forward');
              }
            }}
          />
        )}

        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <Trophy className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold">竞速体检报告</h3>
                <p className="text-xs text-slate-500">共完成 {results.length} 桩 · 已自动写入热力图</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPhase('setup')}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 cursor-pointer"
            >
              返回配置
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-center">
              <div className="text-xs text-slate-500">中位反应时</div>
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
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-center">
              <div className="text-xs text-slate-500">P90 反应时</div>
              <div className="text-2xl font-mono font-extrabold mt-1 tabular-nums">
                {(summaryStats.p90 / 1000).toFixed(2)}s
              </div>
            </div>
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-center">
              <div className="text-xs text-slate-500">正确率</div>
              <div className="text-2xl font-mono font-extrabold mt-1 text-indigo-600 dark:text-indigo-400 tabular-nums">
                {summaryStats.passRate}%
              </div>
            </div>
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-center">
              <div className="text-xs text-slate-500">
                ≤{(settings.targetResponseMs / 1000).toFixed(1)}s 秒出率
              </div>
              <div className="text-2xl font-mono font-extrabold mt-1 text-emerald-600 dark:text-emerald-400 tabular-nums">
                {summaryStats.reflexRate}%
              </div>
            </div>
          </div>

          {/* Slowest Top 10 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-rose-500" /> 本轮最慢 / 卡壳 Top {summaryStats.slowest.length}
              </h4>
              {summaryStats.missedNums.length > 0 && (
                <button
                  type="button"
                  onClick={() => flagPegsWeak(summaryStats.missedNums)}
                  className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  把 {summaryStats.missedNums.length} 个卡壳桩标为弱桩
                </button>
              )}
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {summaryStats.slowest.map((item) => (
                <div
                  key={`${item.peg.num}-${item.responseMs}`}
                  className="flex items-center justify-between px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 w-7">
                      {item.peg.num}
                    </span>
                    <span className="font-medium truncate">
                      {track === 'en' ? `${item.peg.enWord} (${item.peg.enMeaning})` : item.peg.zhWord}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!item.passed && (
                      <span className="px-2 py-0.5 rounded-md text-xs bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                        卡壳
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
              className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-rose-600 text-white font-semibold hover:bg-rose-700 cursor-pointer"
            >
              <Flame className="w-4 h-4" /> 一键轰炸 Top {summaryStats.slowest.length} 最慢桩
            </button>
            <button
              type="button"
              onClick={() => startRound(deck)}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800 font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" /> 再刷同批
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Running phase
  const displayMs = revealed ? responseMs : liveMs;
  const overTarget = displayMs > settings.targetResponseMs;

  return (
    <div className="space-y-3">
      {activeQuest && (
        <QuestActiveBanner stage={activeQuest} onBack={() => setActiveTab('dashboard')} />
      )}
      <div className="flex items-center justify-between text-xs text-slate-500 px-1">
        <span className="font-semibold tabular-nums">
          竞速 {idx + 1} / {deck.length}
        </span>
        <span
          className={`font-mono text-sm font-bold tabular-nums ${
            overTarget ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {(displayMs / 1000).toFixed(2)}s
        </span>
      </div>

      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div
          className="h-full bg-amber-500 transition-all duration-150"
          style={{ width: `${((idx + (revealed ? 1 : 0)) / Math.max(1, deck.length)) * 100}%` }}
        />
      </div>

      {current && (
        <div
          onClick={() => !revealed && handleReveal()}
          className="min-h-[320px] sm:min-h-[360px] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-6 flex flex-col items-center justify-center text-center cursor-pointer select-none"
        >
          {direction === 'forward' ? (
            <div className="font-mono text-8xl font-extrabold tracking-tight tabular-nums">
              {current.num}
            </div>
          ) : (
            <div className="text-4xl font-bold">
              {track === 'en' ? current.enWord : current.zhWord}
            </div>
          )}

          {revealed && (
            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 w-full max-w-md space-y-3">
              {direction === 'reverse' && (
                <div className="font-mono text-5xl font-extrabold text-indigo-600 dark:text-indigo-400">
                  {current.num}
                </div>
              )}
              {(track === 'zh' || track === 'both') && direction === 'forward' && (
                <div className="text-3xl font-bold">
                  {current.zhWord}
                  {current.zhHint && (
                    <span className="ml-2 text-xs font-normal text-amber-600 dark:text-amber-400">
                      ({current.zhHint})
                    </span>
                  )}
                </div>
              )}
              {(track === 'en' || track === 'both') && (
                <MajorCodeBadge
                  peg={current}
                  ttsRate={settings.ttsRate}
                  ttsVoiceName={settings.ttsVoiceName}
                  size="sm"
                />
              )}
              {current.personalNote && (
                <p className="text-xs text-indigo-600 dark:text-indigo-300">💡 {current.personalNote}</p>
              )}
            </div>
          )}
        </div>
      )}

      {!revealed ? (
        <button
          type="button"
          onClick={handleReveal}
          className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-bold text-base hover:bg-indigo-700 cursor-pointer"
        >
          秒停计时并翻面 <span className="hidden sm:inline text-xs opacity-75">[Space]</span>
        </button>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handleJudge(false)}
            className="flex items-center justify-center gap-2 py-4 rounded-2xl bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900 font-bold cursor-pointer"
          >
            <X className="w-5 h-5" /> 卡壳/想错 <span className="hidden sm:inline text-xs opacity-70">[1]</span>
          </button>
          <button
            type="button"
            onClick={() => handleJudge(true)}
            className="flex items-center justify-center gap-2 py-4 rounded-2xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 cursor-pointer"
          >
            <Check className="w-5 h-5" /> 过关 <span className="hidden sm:inline text-xs opacity-80">[Space]</span>
          </button>
        </div>
      )}
    </div>
  );
};
