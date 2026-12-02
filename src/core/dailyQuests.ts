import {
  applySiblingSoftBurying,
  pickConfusionDrillNums,
  prioritizeDueQueue,
  SIBLING_BURY_WINDOW_MS,
  spreadSameGroupAdjacent,
  type PrioritizedDueCandidate,
} from './cognitiveScheduler';
import { formatLocalDate, getCurrentPlanDay, PLAN_21_DAYS } from './curriculum';
import { PI_DIGITS_100 } from './digitChunker';
import {
  buildCardLogIndex,
  computePegMastery,
  getPegResetTimestamp,
  makeCardKey,
  normalizeFsrsCard,
  type CardLogIndex,
} from './fsrsEngine';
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
  practiceRangeLabel?: string;
}

export const QUEST_STAGE_SIZE = 10;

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
 * Picks the default track to expand on the Daily Quests dashboard:
 * - Returns the first track in `getDailyQuestTrackOrder(primaryTrack)` not yet all-done today.
 * - Falls back to `primaryTrack` when all 3 tracks are done (or all 3 are undone).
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

function pickPrioritizedPegNums(params: {
  pegs: MergedPeg[];
  metricsByNum: ReadonlyMap<string, PegMasteryMetrics>;
  fallbackGroupId?: string;
  limit: number;
  now: number;
  seedKey: string;
}): string[] {
  const { pegs, metricsByNum, fallbackGroupId, limit, now, seedKey } = params;

  const weakOrContext: MergedPeg[] = [];
  const staleList: Array<{ peg: MergedPeg; r: number }> = [];
  const slowList: MergedPeg[] = [];
  const learnedOther: Array<{ peg: MergedPeg; r: number }> = [];
  const fallbackGroup: MergedPeg[] = [];
  const remaining: MergedPeg[] = [];

  for (const peg of pegs) {
    const m = metricsByNum.get(peg.num);
    if (!m) {
      remaining.push(peg);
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
    } else if (m.reps > 0) {
      learnedOther.push({ peg, r: m.retrievability ?? 0.95 });
    } else if (fallbackGroupId && peg.group === fallbackGroupId) {
      fallbackGroup.push(peg);
    } else {
      remaining.push(peg);
    }
  }

  // Sort stale & learnedOther by lowest retrievability first (most at-risk recalled earliest)
  staleList.sort((a, b) => a.r - b.r);
  learnedOther.sort((a, b) => a.r - b.r);

  const orderedPegs = [
    ...seededShuffle(weakOrContext, `${seedKey}:wc`),
    ...staleList.map((e) => e.peg),
    ...seededShuffle(slowList, `${seedKey}:sl`),
    ...learnedOther.map((e) => e.peg),
    ...seededShuffle(fallbackGroup, `${seedKey}:fg`),
    ...seededShuffle(remaining, `${seedKey}:rm`),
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

function buildRandom20DigitsFromLearned(params: {
  pegs: MergedPeg[];
  cards: Record<CardKey, StoredCardState>;
  track: Track;
  pegResetAt?: Record<string, number>;
  progressResetAt?: number;
  fallbackGroupId?: string;
  seedKey: string;
}): string {
  const { pegs, cards, track, pegResetAt, progressResetAt = 0, fallbackGroupId, seedKey } = params;
  const twoDigitPegs = pegs.filter((p) => p.num.length === 2);
  const learnedTwoDigit = twoDigitPegs.filter((p) => {
    const fwd = cards[makeCardKey(p.num, track, 'forward')];
    const rev = cards[makeCardKey(p.num, track, 'reverse')];
    return (
      isActiveCardState(fwd, p.num, track, pegResetAt, progressResetAt) ||
      isActiveCardState(rev, p.num, track, pegResetAt, progressResetAt)
    );
  });

  let pool = learnedTwoDigit.map((p) => p.num);
  if (pool.length < QUEST_STAGE_SIZE) {
    const groupTwoDigit = twoDigitPegs
      .filter((p) => fallbackGroupId && p.group === fallbackGroupId && !pool.includes(p.num))
      .map((p) => p.num);
    pool = [...pool, ...groupTwoDigit];
  }
  if (pool.length < QUEST_STAGE_SIZE) {
    const allTwoDigit = twoDigitPegs.map((p) => p.num).filter((n) => !pool.includes(n));
    pool = [...pool, ...seededShuffle(allTwoDigit, `${seedKey}:fill`).slice(0, QUEST_STAGE_SIZE - pool.length)];
  }
  if (pool.length === 0) {
    return '01234567890123456789';
  }

  const shuffled = seededShuffle(pool, `${seedKey}:pick`);
  const picked: string[] = [];
  for (let i = 0; i < QUEST_STAGE_SIZE; i += 1) {
    picked.push(shuffled[i % shuffled.length]);
  }
  return picked.join('');
}

export function generateDailyQuests(params: {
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
}): DailyQuestStage[] {
  const now = params.now ?? Date.now();
  const date = params.date ?? formatLocalDate(new Date(now));
  const { track, pegs, cards, reviewLogs, settings, dailyQuests, pegResetAt } = params;
  const progressResetAt = params.progressResetAt ?? 0;
  const cardLogIndex =
    params.cardLogIndex ?? buildCardLogIndex(reviewLogs, pegResetAt, progressResetAt);

  const planDay = getCurrentPlanDay(settings.planStartDate, new Date(now));
  const todayPlan = PLAN_21_DAYS[planDay - 1] ?? PLAN_21_DAYS[0];
  const fallbackGroupId = todayPlan.targetGroupId ?? '0-9';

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

  const stages: Omit<DailyQuestStage, 'order'>[] = [];

  // =========================================================================
  // ① 规则热身（全部 3 个子类型，每关固定 10 题）
  // =========================================================================
  stages.push(
    {
      id: 'warmup-d2s',
      category: 'warmup',
      categoryLabel: '① 规则热身',
      title: '热身 1：数字 → 辅音',
      subtitle: '0～9 全部 10 个数字对应 Major System 辅音快闪',
      questionCount: QUEST_STAGE_SIZE,
      track,
      warmupSubMode: 'digit-to-sound',
    },
    {
      id: 'warmup-s2d',
      category: 'warmup',
      categoryLabel: '① 规则热身',
      title: '热身 2：辅音 → 数字',
      subtitle: '覆盖 0～9 的 10 个核心辅音反向解码',
      questionCount: QUEST_STAGE_SIZE,
      track,
      warmupSubMode: 'sound-to-digit',
    },
    {
      id: 'warmup-pair',
      category: 'warmup',
      categoryLabel: '① 规则热身',
      title: '热身 3：双辅音解码',
      subtitle: '10 组双辅音组合直接转两位数训练',
      questionCount: QUEST_STAGE_SIZE,
      track,
      warmupSubMode: 'pair-decode',
    }
  );

  // =========================================================================
  // ② FSRS 闪卡：先计算到期队列 + 同源软错峰 + 积压保护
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

  // Evaluate combined due load for Backlog Protection
  const combinedDuePlan = prioritizeDueQueue({
    items: [...dueForwardRaw, ...keptReverseDue],
    dailyNewLimit: settings.dailyNewLimit,
    nowMs: now,
    seedKey: `${date}:${track}:due-all`,
  });

  const prioritizedForwardNums = combinedDuePlan.ordered
    .filter((item) => item.direction === 'forward')
    .map((item) => item.num);
  const prioritizedReverseNums = combinedDuePlan.ordered
    .filter((item) => item.direction === 'reverse')
    .map((item) => item.num);

  // Build new-learning / reinforcement stage (throttled automatically under Backlog Protection)
  const unseenPegs = pegs.filter((p) => {
    const state = cards[makeCardKey(p.num, track, 'forward')];
    return !isActiveCardState(state, p.num, track, pegResetAt, progressResetAt);
  });

  const effectiveNewQuota = Math.min(QUEST_STAGE_SIZE, combinedDuePlan.recommendedNewLimit);
  const alreadyCompletedNew = Boolean(
    getValidDailyQuestCompletion(dailyQuests, date, track, 'flashcard-new', progressResetAt)
  );

  // Under severe backlog (>40 due) when user hasn't started new stage today, defer new cards completely
  if (effectiveNewQuota > 0 || alreadyCompletedNew || unseenPegs.length === 0) {
    let newStageNums: string[] = [];
    let newStageTitle = '闪卡 · 今日新学';
    let newStageSubtitle = '10 桩正向建桩，分小批打乱巩固';
    let newStageDir: Direction = todayPlan.direction;
    let isNewLearning = false;

    const targetGroupPegs = pegs.filter((p) => p.group === fallbackGroupId);
    const targetGroupUnseen = targetGroupPegs.filter((p) => {
      const st = cards[makeCardKey(p.num, track, 'forward')];
      return !isActiveCardState(st, p.num, track, pegResetAt, progressResetAt);
    });

    const quota = Math.max(1, effectiveNewQuota || QUEST_STAGE_SIZE);

    if (targetGroupUnseen.length > 0 && effectiveNewQuota > 0) {
      newStageNums = targetGroupPegs.slice(0, quota).map((p) => p.num);
      newStageTitle = combinedDuePlan.isBacklogActive
        ? `闪卡 · 轻载新学（${fallbackGroupId}）`
        : `闪卡 · 主线建桩（${fallbackGroupId}）`;
      newStageSubtitle = combinedDuePlan.isBacklogActive
        ? `积压保护已自动减负，今日仅新学 ${newStageNums.length} 桩`
        : `今日计划分组 ${fallbackGroupId}（${newStageNums.length} 桩正向建桩）`;
      newStageDir = 'forward';
      isNewLearning = true;
    } else if (unseenPegs.length > 0 && effectiveNewQuota > 0) {
      newStageNums = unseenPegs.slice(0, quota).map((p) => p.num);
      newStageTitle = `闪卡 · 顺延新学（${newStageNums[0]}～${newStageNums[newStageNums.length - 1]}）`;
      newStageSubtitle = combinedDuePlan.isBacklogActive
        ? `积压保护已减负 · 顺延新学 ${newStageNums.length} 题`
        : `自动顺延下一批未学数字桩（${newStageNums.length} 题）`;
      newStageDir = 'forward';
      isNewLearning = true;
    } else if (unseenPegs.length === 0) {
      const reinforceMetrics = newStageDir === 'reverse' ? reverseMetrics : forwardMetrics;
      newStageNums = pickPrioritizedPegNums({
        pegs,
        metricsByNum: reinforceMetrics,
        fallbackGroupId,
        limit: QUEST_STAGE_SIZE,
        now,
        seedKey: `${date}:${track}:fc-reinforce`,
      });
      newStageTitle = newStageDir === 'reverse' ? '闪卡 · 反向薄弱强化' : '闪卡 · 衰减与慢桩强化';
      newStageSubtitle = '110 桩已全部点亮，优先召回久未复习与薄弱/慢桩';
    }

    if (newStageNums.length > 0) {
      stages.push({
        id: 'flashcard-new',
        category: 'flashcard',
        categoryLabel: '② FSRS 闪卡',
        title: newStageTitle,
        subtitle: newStageSubtitle,
        questionCount: newStageNums.length,
        track,
        direction: newStageDir,
        targetNums: newStageNums,
        groupId: fallbackGroupId,
        isNewLearning,
      });
    }
  }

  // Preserve already-completed due stages today so stage IDs stay stable
  const completedDueIndices: number[] = [];
  const prefix = `${date}:${track}:flashcard-due-`;
  for (const key of Object.keys(dailyQuests)) {
    if (key.startsWith(prefix)) {
      const done = dailyQuests[key];
      if (progressResetAt > 0 && done.completedAt < progressResetAt) {
        continue;
      }
      const idx = Number(key.slice(prefix.length));
      if (Number.isInteger(idx) && idx > 0) {
        completedDueIndices.push(idx);
      }
    }
  }
  completedDueIndices.sort((a, b) => a - b);

  for (const idx of completedDueIndices) {
    const done = dailyQuests[`${prefix}${idx}`];
    stages.push({
      id: `flashcard-due-${idx}`,
      category: 'flashcard',
      categoryLabel: '② FSRS 闪卡',
      title: done.title || `闪卡 · 到期复习 ${idx}`,
      subtitle: `今日已完成（${done.correctItems}/${done.totalItems} · ${done.accuracy}%）`,
      questionCount: done.totalItems || QUEST_STAGE_SIZE,
      track,
      direction: 'forward',
      targetNums: pickPrioritizedPegNums({
        pegs,
        metricsByNum: forwardMetrics,
        fallbackGroupId,
        limit: QUEST_STAGE_SIZE,
        now,
        seedKey: `${date}:${track}:due-replay-${idx}`,
      }),
    });
  }

  const nextDueStartIdx =
    completedDueIndices.length > 0 ? completedDueIndices[completedDueIndices.length - 1] + 1 : 1;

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

  if (dueChunks.length > 0) {
    dueChunks.forEach((chunk, offset) => {
      const idx = nextDueStartIdx + offset;
      const dirLabel = chunk.dir === 'forward' ? '正向' : '反向';
      stages.push({
        id: `flashcard-due-${idx}`,
        category: 'flashcard',
        categoryLabel: '② FSRS 闪卡',
        title: `闪卡 · 到期复习 ${idx}（${dirLabel}）`,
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
  } else if (completedDueIndices.length === 0) {
    // No due cards yet (e.g., Day 1): schedule 1 reverse/reinforcement stage of 10 cards
    const reinforceNums = pickPrioritizedPegNums({
      pegs,
      metricsByNum: reverseMetrics,
      fallbackGroupId,
      limit: QUEST_STAGE_SIZE,
      now,
      seedKey: `${date}:${track}:fc-consolidate`,
    });
    stages.push({
      id: 'flashcard-due-1',
      category: 'flashcard',
      categoryLabel: '② FSRS 闪卡',
      title: '闪卡 · 反向巩固复习',
      subtitle: '当前无到期卡，安排 10 题反向巩固打通双向通路',
      questionCount: reinforceNums.length || QUEST_STAGE_SIZE,
      track,
      direction: 'reverse',
      targetNums: reinforceNums,
    });
  }

  // =========================================================================
  // ③ 反射竞速（正向 + 反向 + 已学达标时自动生成易混对抗辨析关）
  // =========================================================================
  const speedForwardNums = pickPrioritizedPegNums({
    pegs,
    metricsByNum: forwardMetrics,
    fallbackGroupId,
    limit: QUEST_STAGE_SIZE,
    now,
    seedKey: `${date}:${track}:speed-f`,
  });

  const speedReverseNums = pickPrioritizedPegNums({
    pegs,
    metricsByNum: reverseMetrics,
    fallbackGroupId,
    limit: QUEST_STAGE_SIZE,
    now,
    seedKey: `${date}:${track}:speed-r`,
  });

  stages.push(
    {
      id: 'speed-forward',
      category: 'speed',
      categoryLabel: '③ 反射竞速',
      title: '竞速 1：正向提速（数字 → 桩）',
      subtitle: '优先抽弱桩、久未复习与慢桩 · 10 题冲刺 ≤1.5s',
      questionCount: speedForwardNums.length || QUEST_STAGE_SIZE,
      track,
      direction: 'forward',
      targetNums: speedForwardNums,
    },
    {
      id: 'speed-reverse',
      category: 'speed',
      categoryLabel: '③ 反射竞速',
      title: '竞速 2：反向提速（桩 → 数字）',
      subtitle: '看桩秒报数字 · 10 题双向反射强化',
      questionCount: speedReverseNums.length || QUEST_STAGE_SIZE,
      track,
      direction: 'reverse',
      targetNums: speedReverseNums,
    }
  );

  // Automatic Confusion-Pair Discrimination stage once >= 3 learned confusable pairs exist
  const confusionDrill = pickConfusionDrillNums({
    pegs,
    metricsByNum: forwardMetrics,
    track,
    maxPairs: 5,
    minPairs: 3,
    seedKey: `${date}:${track}:confusion`,
  });
  if (confusionDrill.nums.length >= 6) {
    stages.push({
      id: 'speed-confusion',
      category: 'speed',
      categoryLabel: '③ 反射竞速',
      title: '竞速 3：易混桩对抗辨析',
      subtitle: `镜像/前导零/近邻易混对成对穿插（${confusionDrill.pairs.length} 组 ${confusionDrill.nums.length} 题）`,
      questionCount: confusionDrill.nums.length,
      track,
      direction: 'forward',
      targetNums: confusionDrill.nums,
      preserveOrder: true,
    });
  }

  // =========================================================================
  // ④ 数字串实战（随机 20 位 + 圆周率 π 20 位，各 10 个桩段）
  // =========================================================================
  const random20Digits = buildRandom20DigitsFromLearned({
    pegs,
    cards,
    track,
    pegResetAt,
    progressResetAt,
    fallbackGroupId,
    seedKey: `${date}:${track}:rand20`,
  });

  const piSegIndex = (planDay - 1) % 5; // 0..4 => 1-20, 21-40, 41-60, 61-80, 81-100
  const piStart = piSegIndex * 20;
  const piDigits = PI_DIGITS_100.slice(piStart, piStart + 20);
  const piRangeLabel = `小数第 ${piStart + 1}～${piStart + 20} 位`;

  stages.push(
    {
      id: 'practice-random',
      category: 'practice',
      categoryLabel: '④ 数字串实战',
      title: '实战 1：随机 20 位数字（10 桩）',
      subtitle: '优先用已学数字桩拼接 20 位数字，串联编故事并盲测 10 段',
      questionCount: QUEST_STAGE_SIZE,
      track,
      practiceSource: 'random',
      practiceDigits: random20Digits,
      practiceRangeLabel: '随机 20 位',
    },
    {
      id: 'practice-pi',
      category: 'practice',
      categoryLabel: '④ 数字串实战',
      title: `实战 2：圆周率 π 20 位（10 桩）`,
      subtitle: `圆周率 ${piRangeLabel} · 拆成 10 个桩段盲测回忆`,
      questionCount: QUEST_STAGE_SIZE,
      track,
      practiceSource: 'pi',
      practiceDigits: piDigits,
      practiceRangeLabel: `圆周率 π ${piRangeLabel}`,
    }
  );

  return stages.map((s, idx) => ({ ...s, order: idx + 1 }));
}
