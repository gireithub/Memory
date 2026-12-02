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
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: readonly ReviewLogEvent[];
  cardLogIndex: CardLogIndex;
  track: Track;
  direction: Direction;
  targetResponseMs: number;
  pegResetAt?: Record<string, number>;
  progressResetAt?: number;
  fallbackGroupId?: string;
  limit: number;
  now: number;
  seedKey: string;
}): string[] {
  const {
    pegs,
    cards,
    reviewLogs,
    cardLogIndex,
    track,
    direction,
    targetResponseMs,
    pegResetAt,
    progressResetAt = 0,
    fallbackGroupId,
    limit,
    now,
    seedKey,
  } = params;

  const weakOrSlow: string[] = [];
  const learnedOther: string[] = [];
  const fallbackGroup: string[] = [];
  const remaining: string[] = [];

  for (const peg of pegs) {
    const m = computePegMastery(
      peg.num,
      track,
      direction,
      cards,
      reviewLogs,
      targetResponseMs,
      now,
      peg.flaggedWeakTracks[track],
      pegResetAt,
      cardLogIndex,
      progressResetAt
    );
    if (m.status === 'weak' || m.status === 'slow') {
      weakOrSlow.push(peg.num);
    } else if (m.reps > 0) {
      learnedOther.push(peg.num);
    } else if (fallbackGroupId && peg.group === fallbackGroupId) {
      fallbackGroup.push(peg.num);
    } else {
      remaining.push(peg.num);
    }
  }

  const ordered = [
    ...seededShuffle(weakOrSlow, `${seedKey}:ws`),
    ...seededShuffle(learnedOther, `${seedKey}:lo`),
    ...seededShuffle(fallbackGroup, `${seedKey}:fg`),
    ...seededShuffle(remaining, `${seedKey}:rm`),
  ];

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const num of ordered) {
    if (!seen.has(num)) {
      seen.add(num);
      unique.push(num);
      if (unique.length >= limit) break;
    }
  }
  return unique;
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
    // Fallback if pegs list is empty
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
  // ② FSRS 闪卡（今日新学 10 题 + 全部到期复习按每 10 题自动切关）
  // =========================================================================
  const unseenPegs = pegs.filter((p) => {
    const state = cards[makeCardKey(p.num, track, 'forward')];
    return !isActiveCardState(state, p.num, track, pegResetAt, progressResetAt);
  });

  let newStageNums: string[] = [];
  let newStageTitle = '闪卡 · 今日新学';
  let newStageSubtitle = '10 桩正向建桩，建立清晰第一画面';
  let newStageDir: Direction = todayPlan.direction;

  const targetGroupPegs = pegs.filter((p) => p.group === fallbackGroupId);
  const targetGroupUnseen = targetGroupPegs.filter((p) => {
    const st = cards[makeCardKey(p.num, track, 'forward')];
    return !isActiveCardState(st, p.num, track, pegResetAt, progressResetAt);
  });

  if (targetGroupUnseen.length > 0) {
    newStageNums = targetGroupPegs.slice(0, QUEST_STAGE_SIZE).map((p) => p.num);
    newStageTitle = `闪卡 · 主线建桩（${fallbackGroupId}）`;
    newStageSubtitle = `今日计划分组 ${fallbackGroupId}（10 桩正向建桩）`;
    newStageDir = 'forward';
  } else if (unseenPegs.length > 0) {
    newStageNums = unseenPegs.slice(0, QUEST_STAGE_SIZE).map((p) => p.num);
    newStageTitle = `闪卡 · 顺延新学（${newStageNums[0]}～${newStageNums[newStageNums.length - 1]}）`;
    newStageSubtitle = `自动顺延下一批未学数字桩（${newStageNums.length} 题）`;
    newStageDir = 'forward';
  } else {
    newStageNums = pickPrioritizedPegNums({
      pegs,
      cards,
      reviewLogs,
      cardLogIndex,
      track,
      direction: newStageDir,
      targetResponseMs: settings.targetResponseMs,
      pegResetAt,
      progressResetAt,
      fallbackGroupId,
      limit: QUEST_STAGE_SIZE,
      now,
      seedKey: `${date}:${track}:fc-reinforce`,
    });
    newStageTitle = newStageDir === 'reverse' ? '闪卡 · 反向薄弱强化' : '闪卡 · 慢桩专项强化';
    newStageSubtitle = '110 桩已全部点亮，精选 10 个薄弱/慢桩强化';
  }

  stages.push({
    id: 'flashcard-new',
    category: 'flashcard',
    categoryLabel: '② FSRS 闪卡',
    title: newStageTitle,
    subtitle: newStageSubtitle,
    questionCount: newStageNums.length || QUEST_STAGE_SIZE,
    track,
    direction: newStageDir,
    targetNums: newStageNums,
    groupId: fallbackGroupId,
  });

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
        cards,
        reviewLogs,
        cardLogIndex,
        track,
        direction: 'forward',
        targetResponseMs: settings.targetResponseMs,
        pegResetAt,
        progressResetAt,
        fallbackGroupId,
        limit: QUEST_STAGE_SIZE,
        now,
        seedKey: `${date}:${track}:due-replay-${idx}`,
      }),
    });
  }

  // Gather all currently due cards (forward first, then reverse) and chunk into stages of 10
  const dueForward: string[] = [];
  const dueReverse: string[] = [];
  for (const peg of pegs) {
    const fState = cards[makeCardKey(peg.num, track, 'forward')];
    if (
      isActiveCardState(fState, peg.num, track, pegResetAt, progressResetAt) &&
      normalizeFsrsCard(fState.card).due.getTime() <= now
    ) {
      dueForward.push(peg.num);
    }
    const rState = cards[makeCardKey(peg.num, track, 'reverse')];
    if (
      isActiveCardState(rState, peg.num, track, pegResetAt, progressResetAt) &&
      normalizeFsrsCard(rState.card).due.getTime() <= now
    ) {
      dueReverse.push(peg.num);
    }
  }

  const nextDueStartIdx =
    completedDueIndices.length > 0 ? completedDueIndices[completedDueIndices.length - 1] + 1 : 1;

  const dueChunks: Array<{ dir: Direction; nums: string[] }> = [];
  const shuffledDueF = seededShuffle(dueForward, `${date}:${track}:due-f`);
  for (let i = 0; i < shuffledDueF.length; i += QUEST_STAGE_SIZE) {
    dueChunks.push({ dir: 'forward', nums: shuffledDueF.slice(i, i + QUEST_STAGE_SIZE) });
  }
  const shuffledDueR = seededShuffle(dueReverse, `${date}:${track}:due-r`);
  for (let i = 0; i < shuffledDueR.length; i += QUEST_STAGE_SIZE) {
    dueChunks.push({ dir: 'reverse', nums: shuffledDueR.slice(i, i + QUEST_STAGE_SIZE) });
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
        subtitle: `FSRS 到期必刷队列 · 本关 ${chunk.nums.length} 题`,
        questionCount: chunk.nums.length,
        track,
        direction: chunk.dir,
        targetNums: chunk.nums,
      });
    });
  } else if (completedDueIndices.length === 0) {
    // No due cards yet (e.g., Day 1): schedule 1 reverse/reinforcement stage of 10 cards
    const reinforceNums = pickPrioritizedPegNums({
      pegs,
      cards,
      reviewLogs,
      cardLogIndex,
      track,
      direction: 'reverse',
      targetResponseMs: settings.targetResponseMs,
      pegResetAt,
      progressResetAt,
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
  // ③ 反射竞速（正向 + 反向，各 10 题）
  // =========================================================================
  const speedForwardNums = pickPrioritizedPegNums({
    pegs,
    cards,
    reviewLogs,
    cardLogIndex,
    track,
    direction: 'forward',
    targetResponseMs: settings.targetResponseMs,
    pegResetAt,
    progressResetAt,
    fallbackGroupId,
    limit: QUEST_STAGE_SIZE,
    now,
    seedKey: `${date}:${track}:speed-f`,
  });

  const speedReverseNums = pickPrioritizedPegNums({
    pegs,
    cards,
    reviewLogs,
    cardLogIndex,
    track,
    direction: 'reverse',
    targetResponseMs: settings.targetResponseMs,
    pegResetAt,
    progressResetAt,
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
      subtitle: '优先抽红/橙慢桩与已学桩 · 10 题冲刺 ≤1.5s',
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
