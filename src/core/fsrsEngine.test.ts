import { describe, expect, it } from 'vitest';
import {
  applyReviewToCard,
  buildCardLogIndex,
  computePegMastery,
  makeCardKey,
  normalizeFsrsCard,
  replayLogsToCardStates,
  updateCardLogIndex,
} from './fsrsEngine';
import type { Direction, RatingLevel, ReviewLogEvent, Track } from '../types/peg';

describe('fsrsEngine', () => {
  it('tracks independent schedules per track x direction and advances due dates', () => {
    const t0 = new Date('2026-12-01T08:00:00Z').getTime();
    const zhFwdKey = makeCardKey('00', 'zh', 'forward');
    const enFwdKey = makeCardKey('00', 'en', 'forward');

    const log1: ReviewLogEvent = {
      id: 'd1-1',
      cardKey: zhFwdKey,
      num: '00',
      track: 'zh',
      direction: 'forward',
      rating: 4,
      responseMs: 900,
      mode: 'flashcard',
      ts: t0,
    };

    const state1 = applyReviewToCard(undefined, log1);
    expect(state1.reps).toBe(1);
    expect(state1.lapses).toBe(0);
    expect(state1.card.due.getTime()).toBeGreaterThan(t0);

    const cards = replayLogsToCardStates([log1]);
    expect(cards[zhFwdKey]).toBeDefined();
    expect(cards[enFwdKey]).toBeUndefined();
    expect(cards[zhFwdKey].card.due.getTime()).toBe(state1.card.due.getTime());
  });

  it('classifies mastery status into reflex / slow / weak accurately', () => {
    const t0 = new Date('2026-12-01T08:00:00Z').getTime();
    const fastKey = makeCardKey('01', 'zh', 'forward');
    const slowKey = makeCardKey('02', 'zh', 'forward');
    const weakKey = makeCardKey('03', 'zh', 'forward');

    const logs: ReviewLogEvent[] = [
      { id: '1', cardKey: fastKey, num: '01', track: 'zh', direction: 'forward', rating: 4, responseMs: 1100, mode: 'flashcard', ts: t0 },
      { id: '2', cardKey: fastKey, num: '01', track: 'zh', direction: 'forward', rating: 4, responseMs: 950, mode: 'speed', ts: t0 + 86400_000 },
      { id: '3', cardKey: slowKey, num: '02', track: 'zh', direction: 'forward', rating: 2, responseMs: 4200, mode: 'flashcard', ts: t0 },
      { id: '4', cardKey: weakKey, num: '03', track: 'zh', direction: 'forward', rating: 1, responseMs: 5000, mode: 'flashcard', ts: t0 },
    ];

    const cards = replayLogsToCardStates(logs);

    expect(computePegMastery('01', 'zh', 'forward', cards, logs, 1500, t0 + 90000_000).status).toBe('reflex');
    expect(computePegMastery('02', 'zh', 'forward', cards, logs, 1500, t0 + 90000_000).status).toBe('slow');
    expect(computePegMastery('03', 'zh', 'forward', cards, logs, 1500, t0 + 90000_000).status).toBe('weak');
    expect(computePegMastery('99', 'zh', 'forward', cards, logs, 1500, t0 + 90000_000).status).toBe('unseen');
  });

  it('auto-resets only the affected track when pegResetAt is newer than prior logs', () => {
    const t0 = new Date('2026-12-01T08:00:00Z').getTime();
    const tReset = t0 + 10_000;
    const tAfter = tReset + 5_000;

    const zhKey = makeCardKey('09', 'zh', 'forward');
    const enKey = makeCardKey('09', 'en', 'forward');
    const logs: ReviewLogEvent[] = [
      { id: 'z1', cardKey: zhKey, num: '09', track: 'zh', direction: 'forward', rating: 4, responseMs: 900, mode: 'flashcard', ts: t0 },
      { id: 'e1', cardKey: enKey, num: '09', track: 'en', direction: 'forward', rating: 4, responseMs: 950, mode: 'flashcard', ts: t0 },
    ];

    const pegResetAt = { '09:zh': tReset, '09:both': tReset };
    const cards = replayLogsToCardStates(logs, pegResetAt);

    expect(cards[zhKey]).toBeUndefined();
    expect(cards[enKey]?.reps).toBe(1);
    expect(computePegMastery('09', 'zh', 'forward', cards, logs, 1500, tReset + 1000, false, pegResetAt).status).toBe('unseen');
    expect(computePegMastery('09', 'en', 'forward', cards, logs, 1500, tReset + 1000, false, pegResetAt).reps).toBe(1);

    // New review after reset counts normally
    const logsAfter = [
      ...logs,
      { id: 'z2', cardKey: zhKey, num: '09', track: 'zh', direction: 'forward', rating: 3, responseMs: 1800, mode: 'flashcard', ts: tAfter } as ReviewLogEvent,
    ];
    const cardsAfter = replayLogsToCardStates(logsAfter, pegResetAt);
    expect(cardsAfter[zhKey]?.reps).toBe(1);
    expect(computePegMastery('09', 'zh', 'forward', cardsAfter, logsAfter, 1500, tAfter + 1000, false, pegResetAt).status).toBe('familiar');
  });

  it('matches linear scan 100% identically across random logs, pegResetAt, and progressResetAt', () => {
    // Deterministic LCG PRNG for reproducible exhaustive verification
    let seed = 421337;
    const nextInt = (max: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % max;
    };

    const nums = ['0', '3', '7', '00', '05', '12', '24', '39', '58', '71', '88', '99'];
    const tracks: Track[] = ['zh', 'en', 'both'];
    const directions: Direction[] = ['forward', 'reverse'];
    const ratings: RatingLevel[] = [1, 2, 3, 4];

    const baseTs = new Date('2026-11-01T00:00:00Z').getTime();
    const logs: ReviewLogEvent[] = [];

    for (let i = 0; i < 600; i += 1) {
      const num = nums[nextInt(nums.length)];
      const track = tracks[nextInt(tracks.length)];
      const direction = directions[nextInt(directions.length)];
      const rating = ratings[nextInt(ratings.length)];
      const responseMs = 400 + nextInt(5200);
      const ts = baseTs + i * 3_600_000 + nextInt(1000);
      logs.push({
        id: `rand-${i}`,
        cardKey: makeCardKey(num, track, direction),
        num,
        track,
        direction,
        rating,
        responseMs,
        mode: i % 3 === 0 ? 'speed' : 'flashcard',
        ts,
      });
    }

    const midTs = baseTs + 250 * 3_600_000;
    const lateTs = baseTs + 420 * 3_600_000;
    const nowMs = baseTs + 650 * 3_600_000;

    const pegResetAt: Record<string, number> = {
      '00:zh': midTs,
      '12:en': lateTs,
      '58:both': midTs + 50_000,
      '99:zh': nowMs + 10_000, // resets all logs for 99:zh
    };

    const scenarios = [
      { pegReset: undefined, progressResetAt: 0 },
      { pegReset: pegResetAt, progressResetAt: 0 },
      { pegReset: undefined, progressResetAt: midTs },
      { pegReset: pegResetAt, progressResetAt: midTs - 10 * 3_600_000 },
      { pegReset: pegResetAt, progressResetAt: lateTs },
    ];

    for (const scenario of scenarios) {
      const cards = replayLogsToCardStates(logs, scenario.pegReset, scenario.progressResetAt);
      const logIndex = buildCardLogIndex(logs, scenario.pegReset, scenario.progressResetAt);

      for (const num of nums) {
        for (const track of tracks) {
          for (const direction of directions) {
            for (const flaggedWeak of [false, true]) {
              const linear = computePegMastery(
                num,
                track,
                direction,
                cards,
                logs,
                1500,
                nowMs,
                flaggedWeak,
                scenario.pegReset,
                undefined,
                scenario.progressResetAt
              );
              const indexed = computePegMastery(
                num,
                track,
                direction,
                cards,
                [], // pass empty logs to prove O(1) index path never scans logs
                1500,
                nowMs,
                flaggedWeak,
                scenario.pegReset,
                logIndex,
                scenario.progressResetAt
              );
              expect(indexed).toEqual(linear);
            }
          }
        }
      }
    }
  });

  it('respects progressResetAt watermark in replayLogsToCardStates and stale cards in computePegMastery', () => {
    const t0 = new Date('2026-12-01T08:00:00Z').getTime();
    const tReset = t0 + 100_000;
    const tAfter = tReset + 20_000;

    const keyA = makeCardKey('10', 'zh', 'forward');
    const keyB = makeCardKey('11', 'zh', 'forward');

    const logs: ReviewLogEvent[] = [
      { id: 'a1', cardKey: keyA, num: '10', track: 'zh', direction: 'forward', rating: 4, responseMs: 800, mode: 'flashcard', ts: t0 },
      { id: 'b1', cardKey: keyB, num: '11', track: 'zh', direction: 'forward', rating: 1, responseMs: 4000, mode: 'flashcard', ts: t0 + 10_000 },
      { id: 'b2', cardKey: keyB, num: '11', track: 'zh', direction: 'forward', rating: 4, responseMs: 900, mode: 'speed', ts: tAfter },
    ];

    // Even if stale pre-reset cards remain in memory, progressResetAt treats keyA as unseen
    const staleCards = replayLogsToCardStates(logs);
    const indexWithReset = buildCardLogIndex(logs, undefined, tReset);

    const masteryAIndexed = computePegMastery('10', 'zh', 'forward', staleCards, [], 1500, tAfter + 1000, false, undefined, indexWithReset, tReset);
    const masteryALinear = computePegMastery('10', 'zh', 'forward', staleCards, logs, 1500, tAfter + 1000, false, undefined, undefined, tReset);
    expect(masteryAIndexed.status).toBe('unseen');
    expect(masteryAIndexed.reps).toBe(0);
    expect(masteryAIndexed).toEqual(masteryALinear);

    // Replay with progressResetAt excludes keyA and keeps only b2 for keyB
    const replayed = replayLogsToCardStates(logs, undefined, tReset);
    expect(replayed[keyA]).toBeUndefined();
    expect(replayed[keyB]?.reps).toBe(1);
    expect(replayed[keyB]?.lapses).toBe(0);

    const masteryBIndexed = computePegMastery('11', 'zh', 'forward', replayed, [], 1500, tAfter + 1000, false, undefined, indexWithReset, tReset);
    const masteryBLinear = computePegMastery('11', 'zh', 'forward', replayed, logs, 1500, tAfter + 1000, false, undefined, undefined, tReset);
    expect(masteryBIndexed.accuracy).toBe(1);
    expect(masteryBIndexed).toEqual(masteryBLinear);
  });

  it('incrementally updates CardLogIndex immutably via updateCardLogIndex and caps at last 6 ratings', () => {
    const t0 = new Date('2026-12-01T08:00:00Z').getTime();
    const key = makeCardKey('42', 'en', 'reverse');
    const otherKey = makeCardKey('43', 'en', 'reverse');

    const sequence: ReviewLogEvent[] = [
      { id: '1', cardKey: key, num: '42', track: 'en', direction: 'reverse', rating: 1, responseMs: 4200, mode: 'flashcard', ts: t0 },
      { id: '2', cardKey: otherKey, num: '43', track: 'en', direction: 'reverse', rating: 3, responseMs: 1600, mode: 'flashcard', ts: t0 + 1000 },
      { id: '3', cardKey: key, num: '42', track: 'en', direction: 'reverse', rating: 2, responseMs: 2800, mode: 'flashcard', ts: t0 + 2000 },
      { id: '4', cardKey: key, num: '42', track: 'en', direction: 'reverse', rating: 3, responseMs: 1800, mode: 'speed', ts: t0 + 3000 },
      { id: '5', cardKey: key, num: '42', track: 'en', direction: 'reverse', rating: 4, responseMs: 1100, mode: 'speed', ts: t0 + 4000 },
      { id: '6', cardKey: key, num: '42', track: 'en', direction: 'reverse', rating: 4, responseMs: 950, mode: 'speed', ts: t0 + 5000 },
      { id: '7', cardKey: key, num: '42', track: 'en', direction: 'reverse', rating: 4, responseMs: 900, mode: 'speed', ts: t0 + 6000 },
      { id: '8', cardKey: key, num: '42', track: 'en', direction: 'reverse', rating: 3, responseMs: 1400, mode: 'speed', ts: t0 + 7000 },
    ];

    let incremental = buildCardLogIndex([]);
    const snapshots: Array<{ index: ReturnType<typeof buildCardLogIndex>; expectedRatings: RatingLevel[] }> = [];

    for (let i = 0; i < sequence.length; i += 1) {
      const prev = incremental;
      incremental = updateCardLogIndex(prev, sequence[i]);

      // Immutability check: returns a new Map and never mutates prior Map
      expect(incremental).not.toBe(prev);

      const rebuilt = buildCardLogIndex(sequence.slice(0, i + 1));
      expect(incremental).toEqual(rebuilt);

      const summary = incremental.get(key);
      if (summary) {
        snapshots.push({ index: incremental, expectedRatings: [...summary.recentRatings] });
      }
    }

    // Earlier snapshots remain untouched after subsequent updates
    for (const snap of snapshots) {
      expect(snap.index.get(key)?.recentRatings).toEqual(snap.expectedRatings);
    }

    // Last 6 ratings for key drop the initial rating=1
    expect(incremental.get(key)).toMatchObject({
      recentRatings: [2, 3, 4, 4, 4, 3],
      lastRating: 3,
      slowDayCount: 1,
      contextMissAt: 0,
    });
    expect(incremental.get(otherKey)).toMatchObject({
      recentRatings: [3],
      lastRating: 3,
      slowDayCount: 0,
      contextMissAt: 0,
    });

    const cards = replayLogsToCardStates(sequence);
    const nowMs = t0 + 10_000;
    expect(computePegMastery('42', 'en', 'reverse', cards, [], 1500, nowMs, false, undefined, incremental)).toEqual(
      computePegMastery('42', 'en', 'reverse', cards, sequence, 1500, nowMs, false)
    );
  });

  it('prevents same-session retries and non-due speed cramming from polluting FSRS or speed stats', () => {
    const t0 = new Date('2026-12-01T08:00:00Z').getTime();
    const key = makeCardKey('17', 'zh', 'forward');

    // Initial lapse -> retry 60s later in 600ms (working memory echo)
    const missLog: ReviewLogEvent = {
      id: 'm1',
      cardKey: key,
      num: '17',
      track: 'zh',
      direction: 'forward',
      rating: 1,
      responseMs: 3800,
      mode: 'flashcard',
      ts: t0,
    };
    const retryLog: ReviewLogEvent = {
      id: 'm2',
      cardKey: key,
      num: '17',
      track: 'zh',
      direction: 'forward',
      rating: 4,
      responseMs: 600,
      mode: 'flashcard',
      ts: t0 + 60_000,
      isRetry: true,
    };

    const afterMiss = applyReviewToCard(undefined, missLog);
    const afterRetry = applyReviewToCard(afterMiss, retryLog);
    expect(afterRetry).toEqual(afterMiss);
    expect(afterRetry.recentMs).toEqual([3800]);
    expect(afterRetry.lapses).toBe(1);

    // Same-day non-due speed cramming does not advance FSRS stability/due
    const key2 = makeCardKey('24', 'zh', 'forward');
    const easyFlashcard: ReviewLogEvent = {
      id: 'f1',
      cardKey: key2,
      num: '24',
      track: 'zh',
      direction: 'forward',
      rating: 4,
      responseMs: 1100,
      mode: 'flashcard',
      ts: t0,
    };
    const sameDaySpeedPass: ReviewLogEvent = {
      id: 's1',
      cardKey: key2,
      num: '24',
      track: 'zh',
      direction: 'forward',
      rating: 4,
      responseMs: 900,
      mode: 'speed',
      ts: t0 + 3600_000, // 1 hour later, card is NOT due
    };
    const c1 = applyReviewToCard(undefined, easyFlashcard);
    const c2 = applyReviewToCard(c1, sameDaySpeedPass);
    expect(c2.card.due.getTime()).toBe(c1.card.due.getTime());
    expect(c2.card.stability).toBe(c1.card.stability);
    expect(c2.recentMs).toEqual([1100, 900]);

    // Same-day 2 reps must NOT falsely qualify as reflex (requires cross-day consolidation)
    const mSameDay = computePegMastery('24', 'zh', 'forward', { [key2]: c2 }, [easyFlashcard, sameDaySpeedPass], 1500, t0 + 3605_000);
    expect(mSameDay.status).toBe('familiar');
  });

  it('transitions long-unreviewed reflex cards to stale based on real-time FSRS retrievability R(t)', () => {
    const t0 = new Date('2026-10-01T08:00:00Z').getTime();
    const key = makeCardKey('47', 'zh', 'forward');
    const logs: ReviewLogEvent[] = [
      { id: '1', cardKey: key, num: '47', track: 'zh', direction: 'forward', rating: 4, responseMs: 1000, mode: 'flashcard', ts: t0 },
      { id: '2', cardKey: key, num: '47', track: 'zh', direction: 'forward', rating: 4, responseMs: 950, mode: 'speed', ts: t0 + 86_400_000 },
    ];
    const cards = replayLogsToCardStates(logs);

    // 2 days later: still fresh reflex
    const fresh = computePegMastery('47', 'zh', 'forward', cards, logs, 1500, t0 + 2 * 86_400_000);
    expect(fresh.status).toBe('reflex');
    expect(fresh.retrievability).not.toBeNull();
    expect(fresh.retrievability!).toBeGreaterThan(0.9);

    // 90 days later without review: retrievability decayed -> stale!
    const decayed = computePegMastery('47', 'zh', 'forward', cards, logs, 1500, t0 + 90 * 86_400_000);
    expect(decayed.status).toBe('stale');
    expect(decayed.isDue).toBe(true);
    expect(decayed.retrievability!).toBeLessThan(0.82);
  });

  it('filters >15s distraction outliers, detects leeches, and gently pulls due on Digit Practice context miss', () => {
    const t0 = new Date('2026-12-01T08:00:00Z').getTime();
    const key = makeCardKey('88', 'zh', 'forward');
    const logs: ReviewLogEvent[] = [
      { id: '1', cardKey: key, num: '88', track: 'zh', direction: 'forward', rating: 4, responseMs: 1000, mode: 'flashcard', ts: t0 },
      // Distraction outlier (45 seconds phone call) -> excluded from recentMs
      { id: '2', cardKey: key, num: '88', track: 'zh', direction: 'forward', rating: 2, responseMs: 45_000, mode: 'flashcard', ts: t0 + 86_400_000 },
    ];
    const cards = replayLogsToCardStates(logs);
    expect(cards[key].recentMs).toEqual([1000]);

    // Contextual feedback from Digit Practice pulls due date forward WITHOUT resetting stability
    const matureStability = cards[key].card.stability;
    const ctxMissTs = t0 + 2 * 86_400_000;
    const ctxLog: ReviewLogEvent = {
      id: 'ctx1',
      cardKey: key,
      num: '88',
      track: 'zh',
      direction: 'forward',
      rating: 2,
      responseMs: 3000,
      mode: 'practice',
      ts: ctxMissTs,
      isContextFeedback: true,
    };
    const afterCtx = replayLogsToCardStates([...logs, ctxLog]);
    expect(afterCtx[key].card.stability).toBe(matureStability);
    expect(afterCtx[key].card.due.getTime()).toBeLessThanOrEqual(ctxMissTs);
    expect(afterCtx[key].lastContextMissAt).toBe(ctxMissTs);

    // Leech detection at 4 lapses
    const leechKey = makeCardKey('63', 'zh', 'forward');
    const leechLogs: ReviewLogEvent[] = [0, 1, 2, 3].map((i) => ({
      id: `l-${i}`,
      cardKey: leechKey,
      num: '63',
      track: 'zh',
      direction: 'forward',
      rating: 1,
      responseMs: 4000,
      mode: 'flashcard',
      ts: t0 + i * 86_400_000,
    }));
    const leechCards = replayLogsToCardStates(leechLogs);
    const leechMetrics = computePegMastery('63', 'zh', 'forward', leechCards, leechLogs, 1500, t0 + 4 * 86_400_000);
    expect(leechMetrics.isLeech).toBe(true);
    expect(leechMetrics.status).toBe('weak');

    // Target retention controls interval tightness (higher retention -> shorter due interval)
    const r88 = applyReviewToCard(undefined, logs[0], 0.88);
    const r95 = applyReviewToCard(undefined, logs[0], 0.95);
    expect(r95.card.due.getTime()).toBeLessThan(r88.card.due.getTime());
  });

  it('normalizeFsrsCard keeps nullish last_review undefined instead of epoch 0', () => {
    const raw = {
      due: '2026-12-01T00:00:00.000Z',
      stability: 0,
      difficulty: 0,
      elapsed_days: 0,
      scheduled_days: 0,
      reps: 0,
      lapses: 0,
      state: 0,
      last_review: null,
    } as unknown as Parameters<typeof normalizeFsrsCard>[0];
    const normalized = normalizeFsrsCard(raw);
    expect(normalized.last_review).toBeUndefined();
  });

  it('ignores contextFeedback on unseen cards and sorts out-of-order logs in buildCardLogIndex', () => {
    const kUnseen = makeCardKey('12', 'zh', 'forward');
    const kSeen = makeCardKey('13', 'zh', 'forward');
    const t0 = new Date('2026-12-01T08:00:00Z').getTime();

    const idx = buildCardLogIndex([
      {
        id: 'ctx-unseen',
        cardKey: kUnseen,
        num: '12',
        track: 'zh',
        direction: 'forward',
        rating: 1,
        responseMs: 900,
        mode: 'speed',
        ts: t0,
        isContextFeedback: true,
      },
      // Later timestamp appears BEFORE earlier timestamp in array
      {
        id: 'seen-2',
        cardKey: kSeen,
        num: '13',
        track: 'zh',
        direction: 'forward',
        rating: 4,
        responseMs: 800,
        mode: 'flashcard',
        ts: t0 + 2000,
      },
      {
        id: 'seen-1',
        cardKey: kSeen,
        num: '13',
        track: 'zh',
        direction: 'forward',
        rating: 1,
        responseMs: 1200,
        mode: 'flashcard',
        ts: t0 + 1000,
      },
    ]);

    expect(idx.has(kUnseen)).toBe(false);
    const seen = idx.get(kSeen);
    expect(seen?.lastRating).toBe(4);
    expect(seen?.recentRatings).toEqual([1, 4]);
  });
});
