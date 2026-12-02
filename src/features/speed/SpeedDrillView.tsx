import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Flame, Play, RotateCcw, Trophy, X, Zap } from 'lucide-react';
import { PegFrontFace, PegRevealFace } from '../../components/PegCardFaces';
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

interface SpeedDeckItem {
  peg: MergedPeg;
  isRetry?: boolean;
}

interface SpeedResultItem {
  peg: MergedPeg;
  responseMs: number;
  passed: boolean;
}

const TRACK_LABELS: Record<Track, string> = {
  zh: '中文',
  en: 'Major System',
  both: '双语',
};

export const SpeedDrillView: React.FC = () => {
  const {
    pegs,
    cards,
    reviewLogs,
    pegResetAt,
    settings,
    trainIntent,
    recordReview,
    flagPegsWeak,
    completeDailyQuest,
    launchNextDailyQuest,
    setActiveTab,
    setMobileTrainingActive,
  } = useApp();

  const [activeQuest, setActiveQuest] = useState<DailyQuestStage | null>(null);
  const [questResult, setQuestResult] = useState<DailyQuestCompletion | null>(null);
  const [track, setTrack] = useState<Track>(settings.primaryTrack);
  const [direction, setDirection] = useState<Direction>('forward');
  const [pool, setPool] = useState<string>('learned'); // 'learned' | 'unseen' | 'weak' | 'all' | groupId
  const [count, setCount] = useState<number>(30);
  const [phase, setPhase] = useState<'setup' | 'running' | 'summary'>('setup');

  const [deck, setDeck] = useState<SpeedDeckItem[]>([]);
  const [initialDeckPegs, setInitialDeckPegs] = useState<MergedPeg[]>([]);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [responseMs, setResponseMs] = useState(0);
  const [liveMs, setLiveMs] = useState(0);
  const [firstAttemptResults, setFirstAttemptResults] = useState<SpeedResultItem[]>([]);
  const [retryCount, setRetryCount] = useState(0);
  const [requeueHint, setRequeueHint] = useState<string | null>(null);

  const shownAtRef = useRef<number>(performance.now());
  const handledNonceRef = useRef<number>(0);
  const isMistakeRetryRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);

  const poolStats = useMemo(() => {
    const now = Date.now();
    const learned: MergedPeg[] = [];
    const unseen: MergedPeg[] = [];
    const weak: MergedPeg[] = [];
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
        pegResetAt
      );
      if (m.reps > 0) {
        learned.push(p);
        groupLearned[p.group] = (groupLearned[p.group] ?? 0) + 1;
      } else {
        unseen.push(p);
      }
      if (m.status === 'weak' || m.status === 'slow') {
        weak.push(p);
      }
    }
    return { learned, unseen, weak, groupLearned };
  }, [cards, direction, pegResetAt, pegs, reviewLogs, settings.targetResponseMs, track]);

  // If user has 0 learned pegs in this track on setup, fall back gracefully to 'all'
  useEffect(() => {
    if (phase === 'setup' && pool === 'learned' && poolStats.learned.length === 0) {
      setPool('all');
    }
  }, [phase, pool, poolStats.learned.length]);

  const startRound = useCallback(
    (items: MergedPeg[], nextTrack = track, nextDir = direction) => {
      if (items.length === 0) return;
      const shuffled = [...items].sort(() => Math.random() - 0.5);
      submittingRef.current = false;
      setTrack(nextTrack);
      setDirection(nextDir);
      setInitialDeckPegs(shuffled);
      setDeck(shuffled.map((peg) => ({ peg })));
      setIdx(0);
      setRevealed(false);
      setFirstAttemptResults([]);
      setRetryCount(0);
      setRequeueHint(null);
      setPhase('running');
      shownAtRef.current = performance.now();
    },
    [direction, track]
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
    } else if (trainIntent.groupId) {
      setPool(trainIntent.groupId);
      setPhase('setup');
    }
  }, [direction, pegs, startRound, track, trainIntent]);

  const candidatePegs = useMemo(() => {
    if (pool === 'all') return pegs;
    if (pool === 'learned') return poolStats.learned;
    if (pool === 'unseen') return poolStats.unseen;
    if (pool === 'weak') return poolStats.weak;
    return pegs.filter((p) => p.group === pool);
  }, [pegs, pool, poolStats.learned, poolStats.unseen, poolStats.weak]);

  const currentItem = deck[idx];
  const current = currentItem?.peg;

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
    setRequeueHint(null);
    if (settings.ttsAutoPlay && (track === 'en' || track === 'both')) {
      speakEnglishWord(current.enWord, { rate: settings.ttsRate, voiceName: settings.ttsVoiceName });
    }
  }, [current, phase, revealed, settings.ttsAutoPlay, settings.ttsRate, settings.ttsVoiceName, track]);

  const handleJudge = useCallback(
    async (passed: boolean) => {
      if (phase !== 'running' || !revealed || !currentItem || submittingRef.current) return;
      submittingRef.current = true;
      try {
        const peg = currentItem.peg;
        const target = settings.targetResponseMs;
        let rating: RatingLevel = 1;
        if (passed) {
          rating = responseMs <= target ? 4 : responseMs <= target * 2 ? 3 : 2;
        }

        await recordReview({
          num: peg.num,
          track,
          direction,
          rating,
          responseMs,
          mode: 'speed',
        });

        let nextFirstResults = firstAttemptResults;
        if (!currentItem.isRetry) {
          nextFirstResults = [...firstAttemptResults, { peg, responseMs, passed }];
          setFirstAttemptResults(nextFirstResults);
        }

        let nextDeckLen = deck.length;
        if (!passed) {
          // Append missed card to the end of the training queue
          nextDeckLen = deck.length + 1;
          setDeck((prev) => [...prev, { peg, isRetry: true }]);
          setRetryCount((n) => n + 1);
          setRequeueHint(`数字 ${peg.num} 已加入队尾重练`);
        } else {
          setRequeueHint(null);
        }

        if (idx + 1 >= nextDeckLen) {
          setPhase('summary');
          if (activeQuest) {
            const passedCount = nextFirstResults.filter((r) => r.passed).length;
            const medianMs = computeMedian(nextFirstResults.map((r) => r.responseMs));
            void completeDailyQuest(activeQuest, {
              totalItems: nextFirstResults.length,
              correctItems: passedCount,
              medianMs,
              isMistakeRetry: isMistakeRetryRef.current,
            }).then((res) => setQuestResult(res));
          }
        } else {
          setIdx((i) => i + 1);
          setRevealed(false);
        }
      } finally {
        submittingRef.current = false;
      }
    },
    [
      activeQuest,
      completeDailyQuest,
      currentItem,
      deck.length,
      direction,
      firstAttemptResults,
      idx,
      phase,
      recordReview,
      responseMs,
      revealed,
      settings.targetResponseMs,
      track,
    ]
  );

  useEffect(() => {
    if (phase !== 'running') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (!revealed) handleReveal();
        else void handleJudge(true);
      } else if (revealed && (e.key === '1' || e.key === 'ArrowLeft' || e.key === 'x' || e.key === 'X')) {
        e.preventDefault();
        void handleJudge(false);
      } else if (revealed && (e.key === '2' || e.key === 'ArrowRight')) {
        e.preventDefault();
        void handleJudge(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleJudge, handleReveal, phase, revealed]);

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
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Zap className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold">条件反射竞速</h3>
              <p className="text-xs text-slate-500">
                目标：在 {(settings.targetResponseMs / 1000).toFixed(1)}s 内大脑自动弹出画面，错题自动加入队尾重练
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
            <span>已学 {poolStats.learned.length}/110</span>
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
              未学 {poolStats.unseen.length}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">训练体系</label>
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
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">
              抽题池（按【{TRACK_LABELS[track]}】区分已学 / 未学）
            </label>
            <select
              value={pool}
              onChange={(e) => setPool(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-sm font-medium"
            >
              <option value="learned">仅已学桩（{poolStats.learned.length} 个）</option>
              <option value="unseen">仅未学新桩（{poolStats.unseen.length} 个）</option>
              <option value="weak">
                仅【{TRACK_LABELS[track]}】红/橙慢桩与弱桩（{poolStats.weak.length} 个）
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
                <h3 className="text-lg font-bold">竞速体检报告（{TRACK_LABELS[track]}）</h3>
                <p className="text-xs text-slate-500">
                  共完成 {firstAttemptResults.length} 桩
                  {retryCount > 0 ? `（含 ${retryCount} 次队尾重练全部过关）` : ''} · 已自动写入热力图
                </p>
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
              <div className="text-xs text-slate-500">首答正确率</div>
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
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h4 className="text-sm font-bold flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-rose-500" /> 本轮最慢 / 卡壳 Top {summaryStats.slowest.length}
              </h4>
              {summaryStats.missedNums.length > 0 && (
                <button
                  type="button"
                  onClick={() => flagPegsWeak(summaryStats.missedNums, track)}
                  className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  把 {summaryStats.missedNums.length} 个卡壳桩标为【{TRACK_LABELS[track]}】弱桩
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
                      {track === 'en'
                        ? `${item.peg.enWord} (${item.peg.enMeaning})`
                        : track === 'both'
                          ? `${item.peg.zhWord} / ${item.peg.enWord}`
                          : item.peg.zhWord}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!item.passed && (
                      <span className="px-2 py-0.5 rounded-md text-xs bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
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
              className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-rose-600 text-white font-semibold hover:bg-rose-700 cursor-pointer"
            >
              <Flame className="w-4 h-4" /> 一键轰炸 Top {summaryStats.slowest.length} 最慢桩
            </button>
            <button
              type="button"
              onClick={() => startRound(initialDeckPegs)}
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
        <div className="flex items-center gap-2">
          <span className="font-semibold tabular-nums">
            竞速 {idx + 1} / {deck.length}
          </span>
          {retryCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300 text-[11px] font-semibold">
              队尾重练 +{retryCount}
            </span>
          )}
        </div>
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

      {requeueHint && (
        <div className="text-center text-xs font-semibold text-rose-600 dark:text-rose-400">
          ↩ {requeueHint}
        </div>
      )}

      {current && currentItem && (
        <div
          onClick={() => !revealed && handleReveal()}
          className="relative min-h-[260px] sm:min-h-[340px] rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-5 sm:p-6 flex flex-col items-center justify-center text-center cursor-pointer select-none"
        >
          {currentItem.isRetry && (
            <span className="absolute top-4 left-4 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
              错题重练
            </span>
          )}

          <PegFrontFace
            peg={current}
            track={track}
            direction={direction}
            revealed={revealed}
            ttsRate={settings.ttsRate}
            ttsVoiceName={settings.ttsVoiceName}
          />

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
      )}

      <div className="pb-[calc(1rem+env(safe-area-inset-bottom,0px))] md:pb-0">
        {!revealed ? (
          <button
            type="button"
            onClick={handleReveal}
            className="w-full py-4 rounded-2xl bg-indigo-600 text-white font-bold text-base hover:bg-indigo-700 active:scale-[0.99] transition cursor-pointer"
          >
            秒停计时并翻面 <span className="hidden sm:inline text-xs opacity-75">[Space]</span>
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => void handleJudge(false)}
              className="flex flex-col items-center justify-center py-3.5 px-3 rounded-2xl bg-rose-50 text-rose-700 border-2 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900 font-bold active:scale-[0.98] transition cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 text-base">
                <X className="w-5 h-5" /> 错 · 卡壳
                <span className="hidden sm:inline text-xs font-normal opacity-70">[1]</span>
              </span>
              <span className="text-[11px] font-medium opacity-75 mt-0.5">加入队尾重练</span>
            </button>
            <button
              type="button"
              onClick={() => void handleJudge(true)}
              className="flex flex-col items-center justify-center py-3.5 px-3 rounded-2xl bg-emerald-600 text-white border-2 border-emerald-600 font-bold hover:bg-emerald-700 active:scale-[0.98] transition cursor-pointer shadow-xs"
            >
              <span className="inline-flex items-center gap-1.5 text-base">
                <Check className="w-5 h-5" /> 对 · 过关
                <span className="hidden sm:inline text-xs font-normal opacity-80">[Space]</span>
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
    </div>
  );
};
