import { describe, expect, it } from 'vitest';
import {
  applyReviewToCard,
  computePegMastery,
  makeCardKey,
  replayLogsToCardStates,
} from './fsrsEngine';
import type { ReviewLogEvent } from '../types/peg';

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
});
