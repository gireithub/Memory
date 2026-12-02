import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  type Card as FsrsCard,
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

const scheduler = fsrs(
  generatorParameters({
    enable_fuzz: false, // Deterministic replay across devices during sync merge
    enable_short_term: true,
  })
);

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

export function parseCardKey(cardKey: CardKey): { num: string; track: Track; direction: Direction } {
  const [num, track, direction] = cardKey.split(':') as [string, Track, Direction];
  return { num, track, direction };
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
      card.last_review === undefined
        ? undefined
        : card.last_review instanceof Date
          ? card.last_review
          : new Date(card.last_review),
  };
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

export function previewIntervals(state: StoredCardState | undefined, now = new Date()): Record<RatingLevel, string> {
  const card = state ? normalizeFsrsCard(state.card) : createEmptyCard(now);
  const outcomes = scheduler.repeat(card, now);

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

export function applyReviewToCard(
  existing: StoredCardState | undefined,
  event: ReviewLogEvent
): StoredCardState {
  const reviewDate = new Date(event.ts);
  const base = existing ?? createInitialCardState(event.num, event.track, event.direction, reviewDate);
  const currentCard = normalizeFsrsCard(base.card);

  const next = scheduler.next(currentCard, reviewDate, toFsrsGrade(event.rating));
  const recentMs = [...base.recentMs, Math.max(50, Math.round(event.responseMs))].slice(-5);

  return {
    ...base,
    card: next.card,
    reps: base.reps + 1,
    lapses: base.lapses + (event.rating === 1 ? 1 : 0),
    recentMs,
    lastReviewedAt: event.ts,
  };
}

/**
 * Rebuilds StoredCardState map deterministically from sorted review logs.
 * Ignores logs older than `pegResetAt["${num}:${track}"]` so edited pegs cleanly reset to unseen.
 * Ensures cross-device sync yields identical FSRS schedules.
 */
export function replayLogsToCardStates(
  logs: ReviewLogEvent[],
  pegResetAt?: Record<string, number>
): Record<CardKey, StoredCardState> {
  const sorted = [...logs].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const cards: Record<CardKey, StoredCardState> = {};

  for (const log of sorted) {
    const resetTs = getPegResetTimestamp(pegResetAt, log.num, log.track);
    if (resetTs > 0 && log.ts < resetTs) {
      continue;
    }
    cards[log.cardKey] = applyReviewToCard(cards[log.cardKey], log);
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
  logs: ReviewLogEvent[],
  targetResponseMs: number,
  nowMs = Date.now(),
  flaggedWeak = false,
  pegResetAt?: Record<string, number>
): PegMasteryMetrics {
  const key = makeCardKey(num, track, direction);
  const resetTs = getPegResetTimestamp(pegResetAt, num, track);
  const state = cards[key];
  const isStaleState = Boolean(state && resetTs > 0 && (state.lastReviewedAt ?? 0) < resetTs);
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
    };
  }

  const cardLogs = logs.filter((l) => l.cardKey === key && (resetTs === 0 || l.ts >= resetTs));
  const recentLogs = cardLogs.slice(-6);
  const passed = recentLogs.filter((l) => l.rating >= 2).length;
  const accuracy = recentLogs.length > 0 ? passed / recentLogs.length : null;
  const lastLog = recentLogs[recentLogs.length - 1];
  const medianMs = computeMedian(state.recentMs.slice(-3));
  const card = normalizeFsrsCard(state.card);
  const dueAt = card.due.getTime();
  const isDue = dueAt <= nowMs;

  let status: MasteryStatus;
  if (flaggedWeak || (lastLog && lastLog.rating === 1) || (accuracy !== null && accuracy < 0.7)) {
    status = 'weak';
  } else if (medianMs !== null && medianMs > targetResponseMs * 2) {
    status = 'slow';
  } else if (
    medianMs !== null &&
    medianMs <= targetResponseMs &&
    card.stability >= 5 &&
    (accuracy === null || accuracy >= 0.85)
  ) {
    status = 'reflex';
  } else if (medianMs !== null && medianMs <= targetResponseMs && state.reps >= 2) {
    status = 'reflex';
  } else {
    status = 'familiar';
  }

  return {
    num,
    status,
    medianMs,
    reps: state.reps,
    lapses: state.lapses,
    accuracy,
    dueAt,
    isDue,
  };
}

export function suggestRatingByResponseMs(responseMs: number, targetResponseMs: number): RatingLevel {
  if (responseMs <= targetResponseMs) return 4;
  if (responseMs <= targetResponseMs * 2) return 3;
  return 2;
}
