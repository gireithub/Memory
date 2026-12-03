import {
  applySiblingSoftBurying,
  pickConfusionDrillNums,
  prioritizeDueQueue,
  SIBLING_BURY_WINDOW_MS,
  spreadSameGroupAdjacent,
  type PrioritizedDueCandidate,
} from './cognitiveScheduler';
import { formatLocalDate, getCurrentPlanDay, getPlan21Days } from './curriculum';
import { PI_DIGITS_100 } from './digitChunker';
import {
  buildCardLogIndex,
  computePegMastery,
  getPegResetTimestamp,
  makeCardKey,
  normalizeFsrsCard,
  type CardLogIndex,
} from './fsrsEngine';
import { comparePegNum, formatPegSequenceIndex, formatPegSequenceNum } from './pegParser';
import type {
  CardKey,
  DailyQuestCompletion,
  Direction,
  DrillMode,
  MergedPeg,
  PegMasteryMetrics,
  ReviewLogEvent,
  StoredCardState,
  Track,
  UserSettings,
} from '../types/peg';

export type WarmupSubMode = 'digit-to-sound' | 'sound-to-digit' | 'pair-decode';

export interface DailyQuestStage {
  id: string;
  order: number;
  totalStages: number;
  orderLabel: string;
  category: DrillMode;
  categoryLabel: string;
  title: string;
  subtitle: string;
  questionCount: number;
  track: Track;
  direction?: Direction;
  warmupSubMode?: WarmupSubMode;
  targetNums?: string[];
  groupId?: string;
  /** True when learning unseen pegs so FlashcardView uses two-phase shuffled mini-batches */
  isNewLearning?: boolean;
  /** True when targetNums order should be preserved (e.g. interleaved confusion pairs) */
  preserveOrder?: boolean;
  practiceSource?: 'random' | 'pi';
  practiceDigits?: string;
  practiceChunkSize?: 1 | 2;
  practiceRangeLabel?: string;
}

export interface DailyQuestNewPlanSummary {
  targetNewBudget: number;
  completedNewCount: number;
  remainingNewCount: number;
  unseenCount: number;
  dueCount: number;
  isBacklogActive: boolean;
  isBacklogPaused: boolean;
  learnedCount: number;
}

export interface DailyQuestTrackPlan {
  stages: DailyQuestStage[];
  summary: DailyQuestNewPlanSummary;
}

export const QUEST_STAGE_SIZE = 10;
export const WARMUP_COMPACT_THRESHOLD = 30;
export const PRACTICE_MIN_LEARNED_PEGS = 4;
export const PRACTICE_PI_UNLOCK_TWO_DIGIT = 50;

export function makeDailyQuestKey(date: string, track: Track, questId: string): string {
  return `${date}:${track}:${questId}`;
}

export function getValidDailyQuestCompletion(
  dailyQuests: Record<string, DailyQuestCompletion>,
  date: string,
  track: Track,
  questId: string,
  progressResetAt = 0
): DailyQuestCompletion | undefined {
  const done = dailyQuests[makeDailyQuestKey(date, track, questId)];
  if (!done) return undefined;
  if (progressResetAt > 0 && done.completedAt < progressResetAt) return undefined;
  return done;
}

export function isDailyQuestTrackAllDone(
  stages: readonly DailyQuestStage[],
  dailyQuests: Record<string, DailyQuestCompletion>,
  date: string,
  track: Track,
  progressResetAt = 0
): boolean {
  if (stages.length === 0) return false;
  return stages.every((s) =>
    Boolean(getValidDailyQuestCompletion(dailyQuests, date, track, s.id, progressResetAt))
  );
}

/**
 * Daily quest track progression order, honoring the user's primaryTrack setting:
 * - primaryTrack === 'zh' -> ['zh', 'en', 'both']
 * - primaryTrack === 'en' -> ['en', 'zh', 'both']
 */
export function getDailyQuestTrackOrder(primaryTrack: 'zh' | 'en'): readonly Track[] {
  return primaryTrack === 'en' ? ['en', 'zh', 'both'] : ['zh', 'en', 'both'];
}

/**
 * Circular progression order of the OTHER tracks starting right after `fromTrack`,
 * wrapping around to earlier tracks so every unfinished track is eventually picked up.
 */
export function getDailyQuestCycleOrder(
  primaryTrack: 'zh' | 'en',
  fromTrack: Track
): Track[] {
  const order = getDailyQuestTrackOrder(primaryTrack);
  const idx = order.indexOf(fromTrack);
  if (idx < 0) return [...order];
  return [...order.slice(idx + 1), ...order.slice(0, idx)];
}

/**
 * Picks the default track to expand on the Daily Quests dashboard:
 * - Always follows `getDailyQuestTrackOrder(primaryTrack)` without blocking on whether
 *   a secondary track has been started yet, so finishing zh seamlessly rotates to en -> both.
 * - Falls back to `primaryTrack` when all 3 tracks are done today.
 */
export function resolveDefaultDailyQuestTrack(
  primaryTrack: 'zh' | 'en',
  completedByTrack: Record<Track, boolean>
): Track {
  const order = getDailyQuestTrackOrder(primaryTrack);
  for (const track of order) {
    if (!completedByTrack[track]) {
      return track;
    }
  }
  return primaryTrack;
}

export function computeQuestStars(
  accuracy: number,
  medianMs?: number | null,
  targetResponseMs = 1500
): 1 | 2 | 3 {
  if (accuracy >= 90 && (medianMs == null || medianMs <= targetResponseMs * 1.4 || accuracy === 100)) {
    return 3;
  }
  if (accuracy >= 70) return 2;
  return 1;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle<T>(items: readonly T[], seedKey: string): T[] {
  const arr = [...items];
  let s = hashSeed(seedKey) || 1;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function isActiveCardState(
  state: StoredCardState | undefined,
  num: string,
  track: Track,
  pegResetAt?: Record<string, number>,
  progressResetAt = 0
): state is StoredCardState {
  if (!state || state.reps === 0) return false;
  const globalReset = progressResetAt > 0 ? progressResetAt : 0;
  const pegReset = getPegResetTimestamp(pegResetAt, num, track);
  const effectiveResetTs = pegReset > globalReset ? pegReset : globalReset;
  if (effectiveResetTs > 0 && (state.lastReviewedAt ?? 0) < effectiveResetTs) {
    return false;
  }
  return true;
}

function formatNewRangeLabel(nums: readonly string[]): string {
  if (nums.length === 0) return '';
  if (nums.length === 1) return nums[0];
  const first = nums[0];
  const last = nums[nums.length - 1];
  if (nums.length === 10 && first === '1' && last === '0') {
    return '1～9, 0';
  }
  if (last === '00' && nums.length >= 2 && nums[nums.length - 2] === '99') {
    return `${first}～99, 00`;
  }
  return `${first}～${last}`;
}

/**
 * Picks up to `limit` pegs strictly from `learnedNumSet` (never mixing unseen pegs),
 * prioritized by:
 * 1) weak or recent contextual miss
 * 2) stale (lowest retrievability first)
 * 3) slow
 * 4) learned pegs not yet practiced in this direction (e.g. just learned forward, ready for reverse)
 * 5) other learned pegs (lowest retrievability first)
 */
function pickPrioritizedLearnedPegNums(params: {
  pegs: readonly MergedPeg[];
  learnedNumSet: ReadonlySet<string>;
  metricsByNum: ReadonlyMap<string, PegMasteryMetrics>;
  limit: number;
  now: number;
  seedKey: string;
}): string[] {
  const { pegs, learnedNumSet, metricsByNum, limit, now, seedKey } = params;
  if (learnedNumSet.size === 0 || limit <= 0) return [];

  const weakOrContext: MergedPeg[] = [];
  const staleList: Array<{ peg: MergedPeg; r: number }> = [];
  const slowList: MergedPeg[] = [];
  const untestedDirection: MergedPeg[] = [];
  const learnedOther: Array<{ peg: MergedPeg; r: number }> = [];

  for (const peg of pegs) {
    if (!learnedNumSet.has(peg.num)) continue;
    const m = metricsByNum.get(peg.num);
    if (!m) {
      untestedDirection.push(peg);
      continue;
    }
    const hasRecentContextMiss =
      m.contextMissAt !== null && now - m.contextMissAt <= 7 * 86_400_000;

    if (m.status === 'weak' || hasRecentContextMiss) {
      weakOrContext.push(peg);
    } else if (m.status === 'stale') {
      staleList.push({ peg, r: m.retrievability ?? 0.65 });
    } else if (m.status === 'slow') {
      slowList.push(peg);
    } else if (m.reps === 0) {
      untestedDirection.push(peg);
    } else {
      learnedOther.push({ peg, r: m.retrievability ?? 0.95 });
    }
  }

  // Sort stale & learnedOther by lowest retrievability first (most at-risk recalled earliest)
  staleList.sort((a, b) => a.r - b.r);
  learnedOther.sort((a, b) => a.r - b.r);

  const orderedPegs = [
    ...seededShuffle(weakOrContext, `${seedKey}:wc`),
    ...staleList.map((e) => e.peg),
    ...seededShuffle(slowList, `${seedKey}:sl`),
    ...seededShuffle(untestedDirection, `${seedKey}:ud`),
    ...learnedOther.map((e) => e.peg),
  ];

  const uniquePegs: MergedPeg[] = [];
  const seen = new Set<string>();
  for (const peg of orderedPegs) {
    if (!seen.has(peg.num)) {
      seen.add(peg.num);
      uniquePegs.push(peg);
      if (uniquePegs.length >= limit) break;
    }
  }

  return spreadSameGroupAdjacent(uniquePegs).map((p) => p.num);
}

function collectLearnedNumsByLength(params: {
  pegs: readonly MergedPeg[];
  cards: Record<CardKey, StoredCardState>;
  track: Track;
  pegResetAt?: Record<string, number>;
  progressResetAt?: number;
}): { singles: string[]; doubles: string[]; learnedNumSet: Set<string> } {
  const { pegs, cards, track, pegResetAt, progressResetAt = 0 } = params;
  const singles: string[] = [];
  const doubles: string[] = [];
  const learnedNumSet = new Set<string>();
  for (const peg of pegs) {
    const fwd = cards[makeCardKey(peg.num, track, 'forward')];
    const rev = cards[makeCardKey(peg.num, track, 'reverse')];
    const learned =
      isActiveCardState(fwd, peg.num, track, pegResetAt, progressResetAt) ||
      isActiveCardState(rev, peg.num, track, pegResetAt, progressResetAt);
    if (!learned) continue;
    learnedNumSet.add(peg.num);
    if (peg.num.length === 1) singles.push(peg.num);
    else if (peg.num.length === 2) doubles.push(peg.num);
  }
  return { singles, doubles, learnedNumSet };
}

export interface GenerateDailyQuestsParams {
  date?: string;
  track: Track;
  pegs: MergedPeg[];
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: readonly ReviewLogEvent[];
  settings: UserSettings;
  dailyQuests: Record<string, DailyQuestCompletion>;
  pegResetAt?: Record<string, number>;
  cardLogIndex?: CardLogIndex;
  progressResetAt?: number;
  now?: number;
}

export function generateDailyQuestPlan(params: GenerateDailyQuestsParams): DailyQuestTrackPlan {
  const now = params.now ?? Date.now();
  const date = params.date ?? formatLocalDate(new Date(now));
  const { track, cards, reviewLogs, settings, dailyQuests, pegResetAt } = params;
  const progressResetAt = params.progressResetAt ?? 0;
  const cardLogIndex =
    params.cardLogIndex ?? buildCardLogIndex(reviewLogs, pegResetAt, progressResetAt);

  // Always enforce canonical 1..9, 0 -> 01..99, 00 order regardless of caller input order
  const pegs = [...params.pegs].sort((a, b) => comparePegNum(a.num, b.num));

  const planDays = getPlan21Days(settings.primaryTrack);
  const planDay = getCurrentPlanDay(settings.planStartDate, new Date(now));
  const todayPlan = planDays[planDay - 1] ?? planDays[0];

  const {
    singles: learnedSingleNums,
    doubles: learnedTwoDigitNums,
    learnedNumSet,
  } = collectLearnedNumsByLength({
    pegs,
    cards,
    track,
    pegResetAt,
    progressResetAt,
  });
  const totalLearnedCount = learnedNumSet.size;

  // Precompute O(1) mastery metrics for both forward and reverse directions once
  const forwardMetrics = new Map<string, PegMasteryMetrics>();
  const reverseMetrics = new Map<string, PegMasteryMetrics>();
  for (const peg of pegs) {
    forwardMetrics.set(
      peg.num,
      computePegMastery(
        peg.num,
        track,
        'forward',
        cards,
        reviewLogs,
        settings.targetResponseMs,
        now,
        peg.flaggedWeakTracks[track],
        pegResetAt,
        cardLogIndex,
        progressResetAt,
        settings.targetRetention
      )
    );
    reverseMetrics.set(
      peg.num,
      computePegMastery(
        peg.num,
        track,
        'reverse',
        cards,
        reviewLogs,
        settings.targetResponseMs,
        now,
        peg.flaggedWeakTracks[track],
        pegResetAt,
        cardLogIndex,
        progressResetAt,
        settings.targetRetention
      )
    );
  }

  const stages: Omit<DailyQuestStage, 'order' | 'totalStages' | 'orderLabel'>[] = [];

  // =========================================================================
  // Major 规则热身（仅 Major System 体系：已学 <30 桩保留 3 关；≥30 桩收敛为 1 关开机热身）
  // =========================================================================
  if (track === 'en') {
    const isCompactWarmup = totalLearnedCount >= WARMUP_COMPACT_THRESHOLD;
    const doneD2S = Boolean(
      getValidDailyQuestCompletion(dailyQuests, date, track, 'warmup-d2s', progressResetAt)
    );
    const doneS2D = Boolean(
      getValidDailyQuestCompletion(dailyQuests, date, track, 'warmup-s2d', progressResetAt)
    );

    if (!isCompactWarmup || doneD2S) {
      stages.push({
        id: 'warmup-d2s',
        category: 'warmup',
        categoryLabel: 'Major 规则热身',
        title: '热身 1：数字 → 辅音',
        subtitle: '1～9, 0 全部 10 个数字对应 Major System 辅音快闪',
        questionCount: QUEST_STAGE_SIZE,
        track,
        warmupSubMode: 'digit-to-sound',
      });
    }
    if (!isCompactWarmup || doneS2D) {
      stages.push({
        id: 'warmup-s2d',
        category: 'warmup',
        categoryLabel: 'Major 规则热身',
        title: '热身 2：辅音 → 数字',
        subtitle: '覆盖 1～9, 0 的 10 个核心辅音反向解码',
        questionCount: QUEST_STAGE_SIZE,
        track,
        warmupSubMode: 'sound-to-digit',
      });
    }
    stages.push({
      id: 'warmup-pair',
      category: 'warmup',
      categoryLabel: 'Major 规则热身',
      title: isCompactWarmup ? '开机热身：双辅音解码' : '热身 3：双辅音解码',
      subtitle: isCompactWarmup
        ? '英文已学 ≥30 桩自动减负 · 1 分钟 10 题双辅音解码开机热身'
        : '10 组双辅音组合直接转两位数训练',
      questionCount: QUEST_STAGE_SIZE,
      track,
      warmupSubMode: 'pair-decode',
    });
  }

  // =========================================================================
  // FSRS 闪卡：先计算到期队列 + 同源软错峰 + 积压保护
  // =========================================================================
  const dueForwardRaw: PrioritizedDueCandidate[] = [];
  const dueReverseRaw: PrioritizedDueCandidate[] = [];
  const recentForwardNums = new Set<string>();
  const siblingCutoff = now - SIBLING_BURY_WINDOW_MS;

  for (const peg of pegs) {
    const fState = cards[makeCardKey(peg.num, track, 'forward')];
    const fMetric = forwardMetrics.get(peg.num)!;
    const fActive = isActiveCardState(fState, peg.num, track, pegResetAt, progressResetAt);
    if (fActive) {
      if ((fState.lastReviewedAt ?? 0) >= siblingCutoff) {
        recentForwardNums.add(peg.num);
      }
      if (normalizeFsrsCard(fState.card).due.getTime() <= now) {
        dueForwardRaw.push({
          num: peg.num,
          group: peg.group,
          direction: 'forward',
          metrics: fMetric,
        });
        recentForwardNums.add(peg.num);
      }
    }

    const rState = cards[makeCardKey(peg.num, track, 'reverse')];
    const rMetric = reverseMetrics.get(peg.num)!;
    if (
      isActiveCardState(rState, peg.num, track, pegResetAt, progressResetAt) &&
      normalizeFsrsCard(rState.card).due.getTime() <= now
    ) {
      dueReverseRaw.push({
        num: peg.num,
        group: peg.group,
        direction: 'reverse',
        metrics: rMetric,
      });
    }
  }

  // Soft sibling burying: defer non-urgent reverse siblings whose forward counterpart is active today
  const { kept: keptReverseDue } = applySiblingSoftBurying({
    reverseDue: dueReverseRaw,
    recentForwardNums,
  });

  // Evaluate combined due load for Backlog Protection, then prioritize each direction independently
  // so group-spreading isn't disrupted by cross-direction filtering.
  const combinedDueCount = dueForwardRaw.length + keptReverseDue.length;
  const isCombinedBacklog = combinedDueCount > 25;
  const forwardDuePlan = prioritizeDueQueue({
    items: dueForwardRaw,
    dailyNewLimit: settings.dailyNewLimit,
    nowMs: now,
    seedKey: `${date}:${track}:due-forward`,
    backlogThreshold: isCombinedBacklog ? 0 : 25,
  });
  const reverseDuePlan = prioritizeDueQueue({
    items: keptReverseDue,
    dailyNewLimit: settings.dailyNewLimit,
    nowMs: now,
    seedKey: `${date}:${track}:due-reverse`,
    backlogThreshold: isCombinedBacklog ? 0 : 25,
  });
  const combinedDuePlan = {
    isBacklogActive: isCombinedBacklog,
    recommendedNewLimit:
      combinedDueCount > 45
        ? 0
        : isCombinedBacklog
          ? Math.min(settings.dailyNewLimit, 5)
          : settings.dailyNewLimit,
  };

  const prioritizedForwardNums = forwardDuePlan.ordered.map((item) => item.num);
  const prioritizedReverseNums = reverseDuePlan.ordered.map((item) => item.num);

  // =========================================================================
  // 闪卡 · 新学关（严格只取正向未学，按 1..9,0 -> 01..99,00 顺次，每 10 题拆关）
  // =========================================================================
  const unseenPegs = pegs.filter((p) => {
    const state = cards[makeCardKey(p.num, track, 'forward')];
    return !isActiveCardState(state, p.num, track, pegResetAt, progressResetAt);
  });

  // Preserve already-completed new stages today (supports legacy 'flashcard-new' and indexed 'flashcard-new-N')
  const completedNewStages: Array<{ id: string; idx: number; done: DailyQuestCompletion }> = [];
  const legacyNewDone = getValidDailyQuestCompletion(
    dailyQuests,
    date,
    track,
    'flashcard-new',
    progressResetAt
  );
  if (legacyNewDone) {
    completedNewStages.push({ id: 'flashcard-new', idx: 1, done: legacyNewDone });
  }

  const newPrefix = `${date}:${track}:flashcard-new-`;
  for (const key of Object.keys(dailyQuests)) {
    if (!key.startsWith(newPrefix)) continue;
    const done = dailyQuests[key];
    if (progressResetAt > 0 && done.completedAt < progressResetAt) continue;
    const idx = Number(key.slice(newPrefix.length));
    if (Number.isInteger(idx) && idx > 0) {
      completedNewStages.push({ id: `flashcard-new-${idx}`, idx, done });
    }
  }
  completedNewStages.sort((a, b) => a.idx - b.idx || a.id.localeCompare(b.id));

  let completedNewCount = 0;
  for (const entry of completedNewStages) {
    const { id, done } = entry;
    const isReinforceDone = Boolean(done.title?.includes('强化'));
    if (!isReinforceDone) {
      completedNewCount += done.totalItems || QUEST_STAGE_SIZE;
    }
    const doneDir: Direction =
      done.direction ?? (done.title?.includes('反向') ? 'reverse' : 'forward');
    const replayLimit = done.totalItems || QUEST_STAGE_SIZE;
    const learnedReplayNums = pickPrioritizedLearnedPegNums({
      pegs,
      learnedNumSet,
      metricsByNum: doneDir === 'reverse' ? reverseMetrics : forwardMetrics,
      limit: replayLimit,
      now,
      seedKey: `${date}:${track}:new-replay-${id}`,
    });
    const replayNums =
      learnedReplayNums.length > 0
        ? learnedReplayNums
        : pegs.slice(0, replayLimit).map((p) => p.num);
    stages.push({
      id,
      category: 'flashcard',
      categoryLabel: 'FSRS 闪卡',
      title: done.title || '闪卡 · 今日新学',
      subtitle: `今日已完成（${done.correctItems}/${done.totalItems} · ${done.accuracy}%）`,
      questionCount: replayNums.length,
      track,
      direction: doneDir,
      targetNums: replayNums,
      isNewLearning: false,
    });
  }

  const targetNewBudget = unseenPegs.length > 0 ? combinedDuePlan.recommendedNewLimit : 0;
  const remainingNewQuota = Math.max(0, targetNewBudget - completedNewCount);
  const nextNewPegs = unseenPegs.slice(0, remainingNewQuota);

  const nextNewStartIdx =
    completedNewStages.length > 0
      ? Math.max(...completedNewStages.map((s) => s.idx)) + 1
      : 1;

  if (nextNewPegs.length > 0) {
    const newChunks: MergedPeg[][] = [];
    for (let i = 0; i < nextNewPegs.length; i += QUEST_STAGE_SIZE) {
      newChunks.push(nextNewPegs.slice(i, i + QUEST_STAGE_SIZE));
    }

    const totalNewStages = completedNewStages.length + newChunks.length;
    newChunks.forEach((chunk, offset) => {
      const stageIdx = nextNewStartIdx + offset;
      const chunkNums = chunk.map((p) => p.num);
      const rangeLabel = formatNewRangeLabel(chunkNums);
      const isBacklog = combinedDuePlan.isBacklogActive;
      const indexSuffix =
        totalNewStages > 1 ? ` ${formatPegSequenceNum(stageIdx, totalNewStages)}` : '';
      stages.push({
        id: `flashcard-new-${stageIdx}`,
        category: 'flashcard',
        categoryLabel: 'FSRS 闪卡',
        title: isBacklog
          ? `闪卡 · 轻载新学${indexSuffix}（${rangeLabel}）`
          : `闪卡 · 今日新学${indexSuffix}（${rangeLabel}）`,
        subtitle: isBacklog
          ? `积压保护已减负 · 纯未学新桩 ${chunkNums.length} 题，5 张小批打乱巩固`
          : `按 1～9, 0 / 01～99, 00 顺次新学 ${chunkNums.length} 桩 · 5 张小批打乱巩固`,
        questionCount: chunkNums.length,
        track,
        direction: 'forward',
        targetNums: chunkNums,
        groupId: chunk[0].group,
        isNewLearning: true,
      });
    });
  } else if (unseenPegs.length === 0 && completedNewStages.length === 0 && learnedNumSet.size > 0) {
    // All 110 pegs learned -> provide 1 reinforcement stage drawing strictly from learned pegs
    const reinforceDir: Direction = todayPlan.direction;
    const reinforceMetrics = reinforceDir === 'reverse' ? reverseMetrics : forwardMetrics;
    const reinforceNums = pickPrioritizedLearnedPegNums({
      pegs,
      learnedNumSet,
      metricsByNum: reinforceMetrics,
      limit: QUEST_STAGE_SIZE,
      now,
      seedKey: `${date}:${track}:fc-reinforce`,
    });
    if (reinforceNums.length > 0) {
      stages.push({
        id: 'flashcard-new-1',
        category: 'flashcard',
        categoryLabel: 'FSRS 闪卡',
        title: reinforceDir === 'reverse' ? '闪卡 · 反向薄弱强化' : '闪卡 · 衰减与慢桩强化',
        subtitle: '110 桩已全部点亮，优先召回久未复习与薄弱/慢桩',
        questionCount: reinforceNums.length,
        track,
        direction: reinforceDir,
        targetNums: reinforceNums,
        isNewLearning: false,
      });
    }
  }

  // =========================================================================
  // 闪卡 · 到期复习（或无到期卡且已学 >0 时的反向巩固复习）
  // =========================================================================
  const completedDueIndices: number[] = [];
  const duePrefix = `${date}:${track}:flashcard-due-`;
  for (const key of Object.keys(dailyQuests)) {
    if (key.startsWith(duePrefix)) {
      const done = dailyQuests[key];
      if (progressResetAt > 0 && done.completedAt < progressResetAt) {
        continue;
      }
      const idx = Number(key.slice(duePrefix.length));
      if (Number.isInteger(idx) && idx > 0) {
        completedDueIndices.push(idx);
      }
    }
  }
  completedDueIndices.sort((a, b) => a - b);

  const dueChunks: Array<{ dir: Direction; nums: string[] }> = [];
  for (let i = 0; i < prioritizedForwardNums.length; i += QUEST_STAGE_SIZE) {
    dueChunks.push({
      dir: 'forward',
      nums: prioritizedForwardNums.slice(i, i + QUEST_STAGE_SIZE),
    });
  }
  for (let i = 0; i < prioritizedReverseNums.length; i += QUEST_STAGE_SIZE) {
    dueChunks.push({
      dir: 'reverse',
      nums: prioritizedReverseNums.slice(i, i + QUEST_STAGE_SIZE),
    });
  }

  const totalDueStages = completedDueIndices.length + dueChunks.length;

  for (const idx of completedDueIndices) {
    const done = dailyQuests[`${duePrefix}${idx}`];
    const doneDir: Direction =
      done.direction ?? (done.title?.includes('反向') ? 'reverse' : 'forward');
    const replayLimit = done.totalItems || QUEST_STAGE_SIZE;
    const learnedReplayNums = pickPrioritizedLearnedPegNums({
      pegs,
      learnedNumSet,
      metricsByNum: doneDir === 'reverse' ? reverseMetrics : forwardMetrics,
      limit: replayLimit,
      now,
      seedKey: `${date}:${track}:due-replay-${idx}`,
    });
    const replayNums =
      learnedReplayNums.length > 0
        ? learnedReplayNums
        : pegs.slice(0, replayLimit).map((p) => p.num);
    stages.push({
      id: `flashcard-due-${idx}`,
      category: 'flashcard',
      categoryLabel: 'FSRS 闪卡',
      title: done.title || `闪卡 · 到期复习 ${formatPegSequenceNum(idx, totalDueStages)}`,
      subtitle: `今日已完成（${done.correctItems}/${done.totalItems} · ${done.accuracy}%）`,
      questionCount: replayNums.length,
      track,
      direction: doneDir,
      targetNums: replayNums,
    });
  }

  const nextDueStartIdx =
    completedDueIndices.length > 0 ? completedDueIndices[completedDueIndices.length - 1] + 1 : 1;

  if (dueChunks.length > 0) {
    dueChunks.forEach((chunk, offset) => {
      const idx = nextDueStartIdx + offset;
      const dirLabel = chunk.dir === 'forward' ? '正向' : '反向';
      stages.push({
        id: `flashcard-due-${idx}`,
        category: 'flashcard',
        categoryLabel: 'FSRS 闪卡',
        title: `闪卡 · 到期复习 ${formatPegSequenceNum(idx, totalDueStages)}（${dirLabel}）`,
        subtitle: combinedDuePlan.isBacklogActive
          ? `积压保护 · 临界高价值抢救队列（本关 ${chunk.nums.length} 题）`
          : `按遗忘风险与衰减度智能排期 · 本关 ${chunk.nums.length} 题`,
        questionCount: chunk.nums.length,
        track,
        direction: chunk.dir,
        targetNums: chunk.nums,
        preserveOrder: true,
      });
    });
  } else if (completedDueIndices.length === 0 && learnedNumSet.size > 0) {
    // No due cards yet, but user has learned pegs -> schedule reverse consolidation strictly from learned pegs
    const reinforceNums = pickPrioritizedLearnedPegNums({
      pegs,
      learnedNumSet,
      metricsByNum: reverseMetrics,
      limit: QUEST_STAGE_SIZE,
      now,
      seedKey: `${date}:${track}:fc-consolidate`,
    });
    if (reinforceNums.length > 0) {
      stages.push({
        id: 'flashcard-due-1',
        category: 'flashcard',
        categoryLabel: 'FSRS 闪卡',
        title: '闪卡 · 反向巩固复习',
        subtitle: `当前无到期卡，仅用已学 ${reinforceNums.length} 桩做反向巩固打通双向通路`,
        questionCount: reinforceNums.length,
        track,
        direction: 'reverse',
        targetNums: reinforceNums,
      });
    }
  }

  // =========================================================================
  // 反射竞速（严格仅抽已学桩：0 已学时等待新学完成后自动解锁；≥3 对已学易混桩自动解锁辨析关）
  // =========================================================================
  const doneSpeedForward = getValidDailyQuestCompletion(
    dailyQuests,
    date,
    track,
    'speed-forward',
    progressResetAt
  );
  const doneSpeedReverse = getValidDailyQuestCompletion(
    dailyQuests,
    date,
    track,
    'speed-reverse',
    progressResetAt
  );

  if (learnedNumSet.size > 0 || doneSpeedForward) {
    const speedForwardNums = pickPrioritizedLearnedPegNums({
      pegs,
      learnedNumSet,
      metricsByNum: forwardMetrics,
      limit: QUEST_STAGE_SIZE,
      now,
      seedKey: `${date}:${track}:speed-f`,
    });
    const effectiveNums =
      speedForwardNums.length > 0
        ? speedForwardNums
        : pegs.slice(0, doneSpeedForward?.totalItems || QUEST_STAGE_SIZE).map((p) => p.num);
    if (speedForwardNums.length > 0 || doneSpeedForward) {
      const qCount = effectiveNums.length;
      stages.push({
        id: 'speed-forward',
        category: 'speed',
        categoryLabel: '反射竞速',
        title: '竞速 1：正向提速（数字 → 桩）',
        subtitle: `仅抽已学桩（优先弱/慢/久未复习）· ${qCount} 题冲刺 ≤1.5s`,
        questionCount: qCount,
        track,
        direction: 'forward',
        targetNums: effectiveNums,
      });
    }
  }

  if (learnedNumSet.size > 0 || doneSpeedReverse) {
    const speedReverseNums = pickPrioritizedLearnedPegNums({
      pegs,
      learnedNumSet,
      metricsByNum: reverseMetrics,
      limit: QUEST_STAGE_SIZE,
      now,
      seedKey: `${date}:${track}:speed-r`,
    });
    const effectiveNums =
      speedReverseNums.length > 0
        ? speedReverseNums
        : pegs.slice(0, doneSpeedReverse?.totalItems || QUEST_STAGE_SIZE).map((p) => p.num);
    if (speedReverseNums.length > 0 || doneSpeedReverse) {
      const qCount = effectiveNums.length;
      stages.push({
        id: 'speed-reverse',
        category: 'speed',
        categoryLabel: '反射竞速',
        title: '竞速 2：反向提速（桩 → 数字）',
        subtitle: `仅抽已学桩 · 看桩秒报数字（${qCount} 题双向反射强化）`,
        questionCount: qCount,
        track,
        direction: 'reverse',
        targetNums: effectiveNums,
      });
    }
  }

  // Automatic Confusion-Pair Discrimination stage once >= 3 learned confusable pairs exist
  const doneSpeedConfusion = getValidDailyQuestCompletion(
    dailyQuests,
    date,
    track,
    'speed-confusion',
    progressResetAt
  );
  const confusionDrill = pickConfusionDrillNums({
    pegs,
    metricsByNum: forwardMetrics,
    track,
    maxPairs: 5,
    minPairs: 3,
    seedKey: `${date}:${track}:confusion`,
  });
  if (confusionDrill.nums.length >= 6 || doneSpeedConfusion) {
    const fallbackNums =
      confusionDrill.nums.length >= 6
        ? confusionDrill.nums
        : (() => {
            const learned = pickPrioritizedLearnedPegNums({
              pegs,
              learnedNumSet,
              metricsByNum: forwardMetrics,
              limit: doneSpeedConfusion?.totalItems || 6,
              now,
              seedKey: `${date}:${track}:confusion-replay`,
            });
            return learned.length > 0
              ? learned
              : pegs.slice(0, doneSpeedConfusion?.totalItems || 6).map((p) => p.num);
          })();
    const pairCount =
      confusionDrill.pairs.length > 0
        ? confusionDrill.pairs.length
        : Math.max(1, Math.floor(fallbackNums.length / 2));
    stages.push({
      id: 'speed-confusion',
      category: 'speed',
      categoryLabel: '反射竞速',
      title: '竞速 3：易混桩对抗辨析',
      subtitle: `镜像/前导零/近邻易混对成对穿插（${pairCount} 组 ${fallbackNums.length} 题）`,
      questionCount: fallbackNums.length,
      track,
      direction: 'forward',
      targetNums: fallbackNums,
      preserveOrder: true,
    });
  }

  // =========================================================================
  // 数字串实战（阶梯式适配：仅用已学桩；≥50 两位桩解锁圆周率 π 20 位）
  // =========================================================================
  const donePracticeRandom = getValidDailyQuestCompletion(
    dailyQuests,
    date,
    track,
    'practice-random',
    progressResetAt
  );
  const donePracticePi = getValidDailyQuestCompletion(
    dailyQuests,
    date,
    track,
    'practice-pi',
    progressResetAt
  );

  if (learnedTwoDigitNums.length >= QUEST_STAGE_SIZE) {
    const picked = seededShuffle(learnedTwoDigitNums, `${date}:${track}:rand20`).slice(
      0,
      QUEST_STAGE_SIZE
    );
    stages.push({
      id: 'practice-random',
      category: 'practice',
      categoryLabel: '数字串实战',
      title: '实战 1：随机 20 位数字（10 桩）',
      subtitle: '全用已学两位桩拼接 20 位数字，串联编故事并盲测 10 段',
      questionCount: QUEST_STAGE_SIZE,
      track,
      practiceSource: 'random',
      practiceDigits: picked.join(''),
      practiceChunkSize: 2,
      practiceRangeLabel: '随机 20 位',
    });
  } else if (learnedTwoDigitNums.length >= PRACTICE_MIN_LEARNED_PEGS) {
    const picked = seededShuffle(learnedTwoDigitNums, `${date}:${track}:rand-short`);
    const digitLen = picked.length * 2;
    stages.push({
      id: 'practice-random',
      category: 'practice',
      categoryLabel: '数字串实战',
      title: `实战：已学两位桩串联（${digitLen} 位）`,
      subtitle: `仅用当前已学 ${picked.length} 个两位桩编故事并盲测，绝不混入未学数字`,
      questionCount: picked.length,
      track,
      practiceSource: 'random',
      practiceDigits: picked.join(''),
      practiceChunkSize: 2,
      practiceRangeLabel: `已学两位 ${digitLen} 位`,
    });
  } else if (learnedSingleNums.length >= PRACTICE_MIN_LEARNED_PEGS) {
    const picked = seededShuffle(learnedSingleNums, `${date}:${track}:rand-single`).slice(
      0,
      QUEST_STAGE_SIZE
    );
    stages.push({
      id: 'practice-random',
      category: 'practice',
      categoryLabel: '数字串实战',
      title: `实战：单位数桩串联（${picked.length} 位）`,
      subtitle: '仅用已学 1～9, 0 单位数桩逐位串联故事并盲测，学够两位桩自动升级',
      questionCount: picked.length,
      track,
      practiceSource: 'random',
      practiceDigits: picked.join(''),
      practiceChunkSize: 1,
      practiceRangeLabel: `单位数 ${picked.length} 位`,
    });
  } else if (donePracticeRandom) {
    const fallbackSingles = pegs
      .filter((p) => p.num.length === 1)
      .map((p) => p.num)
      .slice(0, Math.min(QUEST_STAGE_SIZE, donePracticeRandom.totalItems || QUEST_STAGE_SIZE));
    stages.push({
      id: 'practice-random',
      category: 'practice',
      categoryLabel: '数字串实战',
      title: donePracticeRandom.title || '实战：数字串串联',
      subtitle: `今日已完成（${donePracticeRandom.correctItems}/${donePracticeRandom.totalItems} · ${donePracticeRandom.accuracy}%）`,
      questionCount: donePracticeRandom.totalItems || fallbackSingles.length,
      track,
      practiceSource: 'random',
      practiceDigits: fallbackSingles.join('') || '1234567890',
      practiceChunkSize: 1,
      practiceRangeLabel: '数字实战',
    });
  }

  if (learnedTwoDigitNums.length >= PRACTICE_PI_UNLOCK_TWO_DIGIT || Boolean(donePracticePi)) {
    const piSegIndex = (planDay - 1) % 5; // 0..4 => 1-20, 21-40, 41-60, 61-80, 81-100
    const piStart = piSegIndex * 20;
    const piDigits = PI_DIGITS_100.slice(piStart, piStart + 20);
    const piRangeLabel = `小数第 ${piStart + 1}～${piStart + 20} 位`;

    stages.push({
      id: 'practice-pi',
      category: 'practice',
      categoryLabel: '数字串实战',
      title: '实战 2：圆周率 π 20 位（10 桩）',
      subtitle: `圆周率 ${piRangeLabel} · 拆成 10 个桩段盲测回忆`,
      questionCount: QUEST_STAGE_SIZE,
      track,
      practiceSource: 'pi',
      practiceDigits: piDigits,
      practiceChunkSize: 2,
      practiceRangeLabel: `圆周率 π ${piRangeLabel}`,
    });
  }

  const totalStages = stages.length;
  const orderedStages = stages.map((s, idx) => ({
    ...s,
    order: idx + 1,
    totalStages,
    orderLabel: formatPegSequenceIndex(idx, totalStages),
  }));
  return {
    stages: orderedStages,
    summary: {
      targetNewBudget,
      completedNewCount,
      remainingNewCount: nextNewPegs.length,
      unseenCount: unseenPegs.length,
      dueCount: combinedDueCount,
      isBacklogActive: combinedDuePlan.isBacklogActive,
      isBacklogPaused: unseenPegs.length > 0 && combinedDuePlan.recommendedNewLimit === 0,
      learnedCount: totalLearnedCount,
    },
  };
}

export function generateDailyQuests(params: GenerateDailyQuestsParams): DailyQuestStage[] {
  return generateDailyQuestPlan(params).stages;
}
