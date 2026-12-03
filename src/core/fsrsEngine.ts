import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  State,
  type Card as FsrsCard,
  type FSRS,
  type Grade,
} from 'ts-fsrs';
import type {
  CardKey,
  Direction,
  MasteryStatus,
  PegMasteryMetrics,
  RatingLevel,
  ReviewLogEvent,
  StoredCardState,
  Track,
} from '../types/peg';

export const DEFAULT_TARGET_RETENTION = 0.92;
export const MIN_TARGET_RETENTION = 0.85;
export const MAX_TARGET_RETENTION = 0.97;
export const TARGET_RETENTION_PRESETS = [0.88, 0.9, 0.92, 0.95] as const;

/** Responses slower than 15s are treated as distraction outliers and excluded from speed medians. */
export const MAX_VALID_RESPONSE_MS = 15_000;
/** Minimum FSRS stability (days) required for true long-term reflex status. */
export const REFLEX_MIN_STABILITY_DAYS = 5;
/** Minimum elapsed span between first and latest review to prove cross-day consolidation. */
export const REFLEX_MIN_CONSOLIDATION_MS = 12 * 3600_000;
/** Minimum days since review before moderate retrievability decay marks a card as stale. */
export const STALE_MIN_DAYS_SINCE_REVIEW = 3;
/** Retrievability floor below which any due learned card is marked stale regardless of days. */
export const STALE_SEVERE_RETRIEVABILITY = 0.7;
/** Cumulative lapse count threshold for Leech detection. */
export const LEECH_LAPSE_THRESHOLD = 4;

const DAY_MS = 86_400_000;

const schedulerCache = new Map<number, FSRS>();

export function normalizeTargetRetention(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TARGET_RETENTION;
  }
  const clamped = Math.min(MAX_TARGET_RETENTION, Math.max(MIN_TARGET_RETENTION, value));
  return Math.round(clamped * 100) / 100;
}

export function getFsrsScheduler(targetRetention?: number): FSRS {
  const retention = normalizeTargetRetention(targetRetention);
  let cached = schedulerCache.get(retention);
  if (!cached) {
    cached = fsrs(
      generatorParameters({
        request_retention: retention,
        enable_fuzz: false, // Deterministic replay across devices during sync merge
        enable_short_term: true,
      })
    );
    schedulerCache.set(retention, cached);
  }
  return cached;
}

export function isOutlierResponseMs(responseMs: number): boolean {
  return !Number.isFinite(responseMs) || responseMs > MAX_VALID_RESPONSE_MS;
}

export function makeCardKey(num: string, track: Track, direction: Direction): CardKey {
  return `${num}:${track}:${direction}`;
}

export function makeResetKey(num: string, track: Track): string {
  return `${num}:${track}`;
}

export function getPegResetTimestamp(
  pegResetAt: Record<string, number> | undefined,
  num: string,
  track: Track
): number {
  if (!pegResetAt) return 0;
  return pegResetAt[makeResetKey(num, track)] ?? 0;
}

export function toFsrsGrade(level: RatingLevel): Grade {
  switch (level) {
    case 1:
      return Rating.Again;
    case 2:
      return Rating.Hard;
    case 3:
      return Rating.Good;
    case 4:
      return Rating.Easy;
  }
}

export function normalizeFsrsCard(card: FsrsCard): FsrsCard {
  return {
    ...card,
    due: card.due instanceof Date ? card.due : new Date(card.due),
    last_review:
      card.last_review == null
        ? undefined
        : card.last_review instanceof Date
          ? card.last_review
          : new Date(card.last_review),
  };
}

export function computeRetrievability(
  card: FsrsCard,
  nowMs = Date.now(),
  targetRetention?: number
): number | null {
  const normalized = normalizeFsrsCard(card);
  if (
    normalized.state === State.New ||
    !normalized.last_review ||
    !Number.isFinite(normalized.stability) ||
    normalized.stability <= 0
  ) {
    return null;
  }
  const r = getFsrsScheduler(targetRetention).get_retrievability(
    normalized,
    new Date(nowMs),
    false
  );
  if (typeof r !== 'number' || !Number.isFinite(r)) {
    return null;
  }
  return Math.max(0, Math.min(1, r));
}

export function createInitialCardState(
  num: string,
  track: Track,
  direction: Direction,
  now = new Date()
): StoredCardState {
  return {
    cardKey: makeCardKey(num, track, direction),
    num,
    track,
    direction,
    card: createEmptyCard(now),
    reps: 0,
    lapses: 0,
    recentMs: [],
  };
}

export function previewIntervals(
  state: StoredCardState | undefined,
  now = new Date(),
  targetRetention?: number
): Record<RatingLevel, string> {
  const card = state ? normalizeFsrsCard(state.card) : createEmptyCard(now);
  const outcomes = getFsrsScheduler(targetRetention).repeat(card, now);

  const formatDelta = (due: Date): string => {
    const diffMs = Math.max(0, due.getTime() - now.getTime());
    const mins = Math.round(diffMs / 60000);
    if (mins < 60) return `${Math.max(1, mins)}分钟`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours}小时`;
    const days = Math.round(hours / 24);
    if (days < 30) return `${days}天`;
    const months = Math.round(days / 30);
    return `${months}个月`;
  };

  return {
    1: formatDelta(outcomes[Rating.Again].card.due),
    2: formatDelta(outcomes[Rating.Hard].card.due),
    3: formatDelta(outcomes[Rating.Good].card.due),
    4: formatDelta(outcomes[Rating.Easy].card.due),
  };
}

/**
 * Determines whether a Speed Drill review should advance FSRS scheduling:
 * - Unseen cards, failed recalls, currently due cards, or low-stability weak cards advance FSRS.
 * - Same-day non-due passes update response speed & heatmap only, preventing cramming inflation.
 */
export function shouldSpeedReviewAdvanceFsrs(
  existing: StoredCardState | undefined,
  event: ReviewLogEvent
): boolean {
  if (!existing || existing.reps === 0) return true;
  if (event.rating === 1) return true;
  const card = normalizeFsrsCard(existing.card);
  if (card.due.getTime() <= event.ts) return true;
  if (card.stability < 2) return true;
  return false;
}

export function applyReviewToCard(
  existing: StoredCardState | undefined,
  event: ReviewLogEvent,
  targetRetention?: number
): StoredCardState {
  const reviewDate = new Date(event.ts);

  // 1) Same-session mistake retry / consolidation verification:
  //    Verifies active retrieval without advancing FSRS intervals or polluting reaction-time stats.
  if (event.isRetry) {
    return existing ?? createInitialCardState(event.num, event.track, event.direction, reviewDate);
  }

  // 2) Contextual miss from Digit Practice:
  //    Gently pulls due date forward to surface in upcoming reviews without resetting mature stability.
  if (event.isContextFeedback) {
    if (!existing || existing.reps === 0) {
      return existing ?? createInitialCardState(event.num, event.track, event.direction, reviewDate);
    }
    const currentCard = normalizeFsrsCard(existing.card);
    const pulledDue =
      currentCard.due.getTime() > event.ts ? new Date(event.ts) : currentCard.due;
    return {
      ...existing,
      card: {
        ...currentCard,
        due: pulledDue,
      },
      lastContextMissAt: Math.max(existing.lastContextMissAt ?? 0, event.ts),
    };
  }

  const base = existing ?? createInitialCardState(event.num, event.track, event.direction, reviewDate);
  const currentCard = normalizeFsrsCard(base.card);
  const clampedMs = Math.max(50, Math.round(event.responseMs));
  const nextRecentMs = isOutlierResponseMs(clampedMs)
    ? base.recentMs
    : [...base.recentMs, clampedMs].slice(-5);

  const firstReviewedAt =
    base.firstReviewedAt !== undefined ? Math.min(base.firstReviewedAt, event.ts) : event.ts;
  const lastReviewedAt = Math.max(base.lastReviewedAt ?? 0, event.ts);

  // 3) Speed drill non-due pass: update speed & cross-day evidence without inflating FSRS due/stability
  if (event.mode === 'speed' && !shouldSpeedReviewAdvanceFsrs(existing, event)) {
    return {
      ...base,
      card: currentCard,
      reps: base.reps + 1,
      recentMs: nextRecentMs,
      firstReviewedAt,
      lastReviewedAt,
      lastContextMissAt: undefined,
    };
  }

  // 4) Standard FSRS-5 scheduling step
  const next = getFsrsScheduler(targetRetention).next(
    currentCard,
    reviewDate,
    toFsrsGrade(event.rating)
  );

  return {
    ...base,
    card: next.card,
    reps: base.reps + 1,
    lapses: base.lapses + (event.rating === 1 ? 1 : 0),
    recentMs: nextRecentMs,
    firstReviewedAt,
    lastReviewedAt,
    lastContextMissAt: event.rating >= 2 ? undefined : base.lastContextMissAt,
  };
}

export interface CardLogSummary {
  recentRatings: RatingLevel[];
  lastRating?: RatingLevel;
  /** Number of distinct UTC days with slow/failed (rating <= 2) non-retry logs */
  slowDayCount: number;
  /** Last UTC day bucket counted toward slowDayCount (for O(1) incremental updates) */
  lastSlowDayBucket: number;
  /** Timestamp of unresolved contextual miss from Digit Practice (0 if none/resolved) */
  contextMissAt: number;
}

export type CardLogIndex = Map<CardKey, CardLogSummary>;

function resolveEffectiveResetTimestamp(
  pegResetAt: Record<string, number> | undefined,
  num: string,
  track: Track,
  progressResetAt = 0
): number {
  const globalReset = progressResetAt > 0 ? progressResetAt : 0;
  const pegReset = getPegResetTimestamp(pegResetAt, num, track);
  return pegReset > globalReset ? pegReset : globalReset;
}

function getLocalDayBucket(ts: number): number {
  const d = new Date(ts);
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

function areLogsChronological(logs: readonly ReviewLogEvent[]): boolean {
  for (let i = 1; i < logs.length; i += 1) {
    if (logs[i].ts < logs[i - 1].ts) return false;
  }
  return true;
}

function applyLogToSummary(
  prev: CardLogSummary | undefined,
  log: ReviewLogEvent
): CardLogSummary | undefined {
  if (log.isRetry) {
    return prev;
  }

  if (log.isContextFeedback) {
    if (!prev || prev.recentRatings.length === 0) {
      // Unseen cards have no formal FSRS card state; ignore contextual feedback in index
      return prev;
    }
    return {
      ...prev,
      recentRatings: [...prev.recentRatings],
      contextMissAt: Math.max(prev.contextMissAt, log.ts),
    };
  }

  const recentRatings = prev ? [...prev.recentRatings, log.rating].slice(-6) : [log.rating];
  let slowDayCount = prev?.slowDayCount ?? 0;
  let lastSlowDayBucket = prev?.lastSlowDayBucket ?? -1;
  if (log.rating <= 2) {
    const dayBucket = getLocalDayBucket(log.ts);
    if (dayBucket !== lastSlowDayBucket) {
      slowDayCount += 1;
      lastSlowDayBucket = dayBucket;
    }
  }
  const contextMissAt = log.rating >= 2 ? 0 : (prev?.contextMissAt ?? 0);

  return {
    recentRatings,
    lastRating: log.rating,
    slowDayCount,
    lastSlowDayBucket,
    contextMissAt,
  };
}

/**
 * Single O(L) pass building an O(1) lookup index of recent valid ratings, multi-day slowness,
 * and contextual misses per cardKey.
 * Ignores logs older than `progressResetAt` or `pegResetAt["${num}:${track}"]`.
 */
export function buildCardLogIndex(
  logs: readonly ReviewLogEvent[],
  pegResetAt?: Record<string, number>,
  progressResetAt = 0
): CardLogIndex {
  const orderedLogs = areLogsChronological(logs)
    ? logs
    : [...logs].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const index: CardLogIndex = new Map();
  const globalReset = progressResetAt > 0 ? progressResetAt : 0;

  for (let i = 0; i < orderedLogs.length; i += 1) {
    const log = orderedLogs[i];
    const pegReset = getPegResetTimestamp(pegResetAt, log.num, log.track);
    const effectiveResetTs = pegReset > globalReset ? pegReset : globalReset;
    if (effectiveResetTs > 0 && log.ts < effectiveResetTs) {
      continue;
    }

    const updated = applyLogToSummary(index.get(log.cardKey), log);
    if (updated) {
      index.set(log.cardKey, updated);
    }
  }

  return index;
}

/**
 * Returns a new shallow-copied Map with O(1) incremental update for `log.cardKey`.
 */
export function updateCardLogIndex(
  index: CardLogIndex,
  log: ReviewLogEvent
): CardLogIndex {
  const next: CardLogIndex = new Map(index);
  const updated = applyLogToSummary(next.get(log.cardKey), log);
  if (updated) {
    next.set(log.cardKey, updated);
  }
  return next;
}

/**
 * Rebuilds StoredCardState map deterministically from sorted review logs.
 * Ignores logs older than `progressResetAt` or `pegResetAt["${num}:${track}"]` so reset pegs cleanly return to unseen.
 * Ensures cross-device sync yields identical FSRS schedules.
 */
export function replayLogsToCardStates(
  logs: readonly ReviewLogEvent[],
  pegResetAt?: Record<string, number>,
  progressResetAt = 0,
  targetRetention?: number
): Record<CardKey, StoredCardState> {
  const sorted = [...logs].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const cards: Record<CardKey, StoredCardState> = {};

  for (const log of sorted) {
    const effectiveResetTs = resolveEffectiveResetTimestamp(
      pegResetAt,
      log.num,
      log.track,
      progressResetAt
    );
    if (effectiveResetTs > 0 && log.ts < effectiveResetTs) {
      continue;
    }
    if (log.isRetry && !cards[log.cardKey]) {
      continue;
    }
    if (log.isContextFeedback && (!cards[log.cardKey] || cards[log.cardKey].reps === 0)) {
      continue;
    }
    cards[log.cardKey] = applyReviewToCard(cards[log.cardKey], log, targetRetention);
  }
  return cards;
}

export function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function computePegMastery(
  num: string,
  track: Track,
  direction: Direction,
  cards: Record<CardKey, StoredCardState>,
  logs: readonly ReviewLogEvent[],
  targetResponseMs: number,
  nowMs = Date.now(),
  flaggedWeak = false,
  pegResetAt?: Record<string, number>,
  logIndex?: CardLogIndex,
  progressResetAt = 0,
  targetRetention?: number
): PegMasteryMetrics {
  const key = makeCardKey(num, track, direction);
  const effectiveResetTs = resolveEffectiveResetTimestamp(pegResetAt, num, track, progressResetAt);
  const state = cards[key];
  const isStaleState = Boolean(
    state && effectiveResetTs > 0 && (state.lastReviewedAt ?? 0) < effectiveResetTs
  );

  let summary: CardLogSummary | undefined;
  if (logIndex) {
    summary = logIndex.get(key);
  } else {
    const matching: ReviewLogEvent[] = [];
    for (let i = 0; i < logs.length; i += 1) {
      const l = logs[i];
      if (l.cardKey !== key) continue;
      if (effectiveResetTs > 0 && l.ts < effectiveResetTs) continue;
      matching.push(l);
    }
    if (!areLogsChronological(matching)) {
      matching.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
    }
    for (let i = 0; i < matching.length; i += 1) {
      summary = applyLogToSummary(summary, matching[i]);
    }
  }

  const contextMissAt =
    summary && summary.contextMissAt > 0
      ? summary.contextMissAt
      : state?.lastContextMissAt && state.lastContextMissAt >= effectiveResetTs
        ? state.lastContextMissAt
        : null;

  if (!state || state.reps === 0 || isStaleState) {
    return {
      num,
      status: flaggedWeak ? 'weak' : 'unseen',
      medianMs: null,
      reps: 0,
      lapses: 0,
      accuracy: null,
      dueAt: null,
      isDue: false,
      retrievability: null,
      stabilityDays: null,
      daysSinceReview: null,
      isLeech: false,
      contextMissAt: null,
    };
  }

  const recentRatings = summary ? summary.recentRatings : [];
  const lastRating = summary?.lastRating;
  const slowDayCount = summary?.slowDayCount ?? 0;

  let passed = 0;
  for (let i = 0; i < recentRatings.length; i += 1) {
    if (recentRatings[i] >= 2) passed += 1;
  }
  const accuracy = recentRatings.length > 0 ? passed / recentRatings.length : null;

  const validRecentMs = state.recentMs.filter((ms) => !isOutlierResponseMs(ms)).slice(-3);
  const medianMs = computeMedian(validRecentMs);
  const hasRecentSpike = validRecentMs.some((ms) => ms > targetResponseMs * 2);

  const card = normalizeFsrsCard(state.card);
  const dueAt = card.due.getTime();
  const isDue = dueAt <= nowMs;
  const retention = normalizeTargetRetention(targetRetention);
  const retrievability = computeRetrievability(card, nowMs, retention);
  const stabilityDays =
    Number.isFinite(card.stability) && card.stability > 0 ? card.stability : null;

  const lastActivityTs = state.lastReviewedAt ?? card.last_review?.getTime() ?? null;
  const daysSinceReview =
    lastActivityTs !== null
      ? Math.round(Math.max(0, (nowMs - lastActivityTs) / DAY_MS) * 100) / 100
      : null;

  const staleThreshold = Math.min(0.82, Math.round((retention - 0.1) * 100) / 100);
  const isStale = Boolean(
    isDue &&
      retrievability !== null &&
      ((retrievability < staleThreshold &&
        daysSinceReview !== null &&
        daysSinceReview >= STALE_MIN_DAYS_SINCE_REVIEW) ||
        retrievability < STALE_SEVERE_RETRIEVABILITY)
  );

  // Cross-day consolidation check:
  // If firstReviewedAt is present (new logs), require >= 12h span between first and latest review.
  // For legacy stored cards without firstReviewedAt, rely on FSRS stability >= 5 && reps >= 2.
  const hasCrossDayConsolidation =
    state.firstReviewedAt !== undefined && state.lastReviewedAt !== undefined
      ? state.lastReviewedAt - state.firstReviewedAt >= REFLEX_MIN_CONSOLIDATION_MS
      : card.stability >= REFLEX_MIN_STABILITY_DAYS && state.reps >= 2;

  let status: MasteryStatus;
  if (flaggedWeak || lastRating === 1 || (accuracy !== null && accuracy < 0.7)) {
    status = 'weak';
  } else if (isStale) {
    status = 'stale';
  } else if (medianMs !== null && medianMs > targetResponseMs * 2) {
    status = 'slow';
  } else if (
    medianMs !== null &&
    medianMs <= targetResponseMs &&
    card.stability >= REFLEX_MIN_STABILITY_DAYS &&
    state.reps >= 2 &&
    hasCrossDayConsolidation &&
    !hasRecentSpike &&
    (accuracy === null || accuracy >= 0.85)
  ) {
    status = 'reflex';
  } else {
    status = 'familiar';
  }

  const isLeech =
    state.lapses >= LEECH_LAPSE_THRESHOLD ||
    (state.lapses >= 3 && accuracy !== null && accuracy < 0.7) ||
    (slowDayCount >= 3 && status !== 'reflex' && state.lapses >= 2);

  return {
    num,
    status,
    medianMs,
    reps: state.reps,
    lapses: state.lapses,
    accuracy,
    dueAt,
    isDue,
    retrievability,
    stabilityDays,
    daysSinceReview,
    isLeech,
    contextMissAt,
  };
}

export function suggestRatingByResponseMs(responseMs: number, targetResponseMs: number): RatingLevel {
  if (responseMs <= targetResponseMs) return 4;
  if (responseMs <= targetResponseMs * 2) return 3;
  return 2;
}
