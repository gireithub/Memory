import { describe, expect, it } from 'vitest';
import {
  applySiblingSoftBurying,
  buildTwoPhaseNewQueue,
  insertRetryWithSpacing,
  pickConfusionDrillNums,
  prioritizeDueQueue,
  spreadSameGroupAdjacent,
  type PrioritizedDueCandidate,
  type SessionQueueItem,
} from './cognitiveScheduler';
import { getPegGroup } from './pegParser';
import type { MergedPeg, PegMasteryMetrics } from '../types/peg';

function makePeg(num: string, enCode = 's-s'): MergedPeg {
  return {
    num,
    group: getPegGroup(num),
    zhWord: `词${num}`,
    zhHint: '',
    enWord: `word${num}`,
    enMeaning: `释义${num}`,
    enKK: 'w',
    enCode,
    personalNote: '',
    flaggedWeak: false,
    flaggedWeakTracks: { zh: false, en: false, both: false },
    isModifiedFromSource: false,
  };
}

function makeMetrics(
  num: string,
  overrides: Partial<PegMasteryMetrics> = {}
): PegMasteryMetrics {
  return {
    num,
    status: 'familiar',
    medianMs: 1400,
    reps: 3,
    lapses: 0,
    accuracy: 1,
    dueAt: Date.now() - 3600_000,
    isDue: true,
    retrievability: 0.85,
    stabilityDays: 6,
    daysSinceReview: 4,
    isLeech: false,
    contextMissAt: null,
    ...overrides,
  };
}

describe('cognitiveScheduler', () => {
  it('spreads adjacent cards from the same tens group apart', () => {
    const items = [
      { num: '10', group: '10-19' },
      { num: '11', group: '10-19' },
      { num: '12', group: '10-19' },
      { num: '20', group: '20-29' },
      { num: '30', group: '30-39' },
      { num: '40', group: '40-49' },
    ];
    const spread = spreadSameGroupAdjacent(items);
    expect(spread).toHaveLength(6);
    for (let i = 1; i < spread.length; i += 1) {
      expect(spread[i].group).not.toBe(spread[i - 1].group);
    }
  });

  it('orders normal due queues by urgency and activates Backlog Protection when due > 25', () => {
    const now = Date.now();
    // Normal load: lower R + weak comes before higher R familiar
    const normalCandidates: PrioritizedDueCandidate[] = [
      { num: '10', group: '10-19', direction: 'forward', metrics: makeMetrics('10', { retrievability: 0.91, status: 'familiar' }) },
      { num: '25', group: '20-29', direction: 'forward', metrics: makeMetrics('25', { retrievability: 0.62, status: 'weak' }) },
      { num: '38', group: '30-39', direction: 'forward', metrics: makeMetrics('38', { retrievability: 0.74, status: 'stale' }) },
    ];
    const normalPlan = prioritizeDueQueue({ items: normalCandidates, dailyNewLimit: 10, nowMs: now });
    expect(normalPlan.isBacklogActive).toBe(false);
    expect(normalPlan.recommendedNewLimit).toBe(10);
    expect(normalPlan.ordered[0].num).toBe('25');

    // Backlog load (30 due: 20 critical R in [0.75..0.92] + 10 deep decay R < 0.60)
    const backlogCandidates: PrioritizedDueCandidate[] = [];
    for (let i = 0; i < 20; i += 1) {
      const num = String(i + 10).padStart(2, '0');
      backlogCandidates.push({
        num,
        group: getPegGroup(num),
        direction: 'forward',
        metrics: makeMetrics(num, { retrievability: 0.75 + i * 0.008, status: 'familiar' }),
      });
    }
    for (let i = 0; i < 10; i += 1) {
      const num = String(i + 50).padStart(2, '0');
      backlogCandidates.push({
        num,
        group: getPegGroup(num),
        direction: 'forward',
        metrics: makeMetrics(num, { retrievability: 0.4 + i * 0.015, status: 'stale' }),
      });
    }

    const backlogPlan = prioritizeDueQueue({ items: backlogCandidates, dailyNewLimit: 10, nowMs: now });
    expect(backlogPlan.isBacklogActive).toBe(true);
    expect(backlogPlan.recommendedNewLimit).toBe(5);
    expect(backlogPlan.criticalCount).toBe(20);
    expect(backlogPlan.deepDecayCount).toBe(10);
    // First 4 items should be critical saveable cards (R >= 0.70), 5th interleaved deep-decay
    expect(backlogPlan.ordered.slice(0, 4).every((c) => (c.metrics.retrievability ?? 0) >= 0.7)).toBe(true);
    expect((backlogPlan.ordered[4].metrics.retrievability ?? 1) < 0.7).toBe(true);

    // Severe backlog (>40 due) pauses new cards completely
    const severeCandidates = [
      ...backlogCandidates,
      ...Array.from({ length: 15 }, (_, idx) => {
        const num = String(idx + 70).padStart(2, '0');
        return {
          num,
          group: getPegGroup(num),
          direction: 'forward' as const,
          metrics: makeMetrics(num, { retrievability: 0.8 }),
        };
      }),
    ];
    const severePlan = prioritizeDueQueue({ items: severeCandidates, dailyNewLimit: 10, nowMs: now });
    expect(severePlan.recommendedNewLimit).toBe(0);
  });

  it('softly buries non-urgent reverse siblings while preserving weak or severely decayed reverse cards', () => {
    const reverseDue: PrioritizedDueCandidate[] = [
      { num: '17', group: '10-19', direction: 'reverse', metrics: makeMetrics('17', { retrievability: 0.88, status: 'familiar' }) },
      { num: '24', group: '20-29', direction: 'reverse', metrics: makeMetrics('24', { retrievability: 0.55, status: 'stale' }) },
      { num: '33', group: '30-39', direction: 'reverse', metrics: makeMetrics('33', { retrievability: 0.85, status: 'weak' }) },
      { num: '49', group: '40-49', direction: 'reverse', metrics: makeMetrics('49', { retrievability: 0.86, status: 'familiar' }) },
    ];
    const recentForwardNums = new Set(['17', '24', '33']);
    const { kept, buried } = applySiblingSoftBurying({ reverseDue, recentForwardNums });

    expect(buried.map((x) => x.num)).toEqual(['17']);
    expect(kept.map((x) => x.num)).toEqual(['24', '33', '49']);
  });

  it('detects mirror and leading-zero confusion pairs and interleaves partners 1-2 cards apart', () => {
    const nums = ['7', '07', '17', '71', '47', '74', '29', '92'];
    const pegs = nums.map((n) => makePeg(n));
    const metricsByNum = new Map<string, PegMasteryMetrics>(
      nums.map((n) => [
        n,
        makeMetrics(n, { status: n === '17' || n === '07' ? 'weak' : 'familiar' }),
      ])
    );

    const { nums: drillNums, pairs } = pickConfusionDrillNums({
      pegs,
      metricsByNum,
      track: 'zh',
      maxPairs: 4,
      minPairs: 3,
      seedKey: 'test-conf',
    });

    expect(pairs).toHaveLength(4);
    expect(drillNums).toHaveLength(8);
    // Partners in block of 2 pairs should sit 2 positions apart (never immediately adjacent)
    for (let i = 0; i < drillNums.length - 1; i += 1) {
      const a = drillNums[i];
      const b = drillNums[i + 1];
      const isMirror = a.length === 2 && b.length === 2 && a === `${b[1]}${b[0]}`;
      expect(isMirror).toBe(false);
    }
  });

  it('inserts failed cards at +3 offset and injects familiar interference padding near queue end', () => {
    const pegs = ['01', '02', '03', '04', '05', '06', '07'].map((n) => makePeg(n));
    const queue: SessionQueueItem[] = pegs.slice(0, 5).map((peg) => ({ peg, direction: 'forward' }));
    const paddingPool = [pegs[5], pegs[6]];

    // Mid-queue failure (index 0, 4 remaining): inserts at index 0 + 1 + 3 = 4 with 0 padding
    const mid = insertRetryWithSpacing({
      queue,
      currentIndex: 0,
      failedItem: queue[0],
      paddingPool,
    });
    expect(mid.insertedPaddingCount).toBe(0);
    expect(mid.nextQueue[4].peg.num).toBe('01');
    expect(mid.nextQueue[4].isRetry).toBe(true);

    // End-of-queue failure (index 4, 0 remaining): injects 2 familiar padding cards before retry
    const end = insertRetryWithSpacing({
      queue,
      currentIndex: 4,
      failedItem: queue[4],
      paddingPool,
    });
    expect(end.insertedPaddingCount).toBe(2);
    expect(end.nextQueue[5].isPadding).toBe(true);
    expect(end.nextQueue[6].isPadding).toBe(true);
    expect(end.nextQueue[7].peg.num).toBe('05');
    expect(end.nextQueue[7].isRetry).toBe(true);
    expect(end.nextQueue[7].isPadding).toBe(false);
  });

  it('builds two-phase new-learning chunks of 5 with shuffled non-echo verification', () => {
    const unseen: SessionQueueItem[] = Array.from({ length: 10 }, (_, i) => ({
      peg: makePeg(String(30 + i)),
      direction: 'forward',
    }));
    const built = buildTwoPhaseNewQueue(unseen, 5, 'chunk-seed');
    expect(built).toHaveLength(20);

    // Chunk 1: first 5 exposed in order, next 5 verified shuffled without repeating index 4 at index 5
    expect(built.slice(0, 5).map((x) => x.peg.num)).toEqual(['30', '31', '32', '33', '34']);
    expect(built.slice(0, 5).every((x) => !x.isRetry)).toBe(true);
    expect(built.slice(5, 10).every((x) => x.isRetry)).toBe(true);
    expect(built[5].peg.num).not.toBe('34');
    expect(built.slice(5, 10).map((x) => x.peg.num).sort()).toEqual(['30', '31', '32', '33', '34']);

    // Chunk 2: next 5 exposed in order, followed by shuffled verification
    expect(built.slice(10, 15).map((x) => x.peg.num)).toEqual(['35', '36', '37', '38', '39']);
    expect(built[15].peg.num).not.toBe('39');
  });

  it('never places confusion partners back-to-back even for odd maxPairs=5 or minPairs=3', () => {
    const pegPool = ['17', '71', '28', '82', '39', '93', '46', '64', '07', '70'].map((num) =>
      makePeg(num)
    );
    const metrics = new Map<string, PegMasteryMetrics>(
      pegPool.map((p) => [p.num, makeMetrics(p.num, { status: 'weak', reps: 1 })])
    );

    for (const maxPairs of [3, 5]) {
      const res = pickConfusionDrillNums({
        pegs: pegPool,
        metricsByNum: metrics,
        track: 'zh',
        maxPairs,
        minPairs: 3,
      });
      expect(res.pairs).toHaveLength(maxPairs);
      expect(res.nums).toHaveLength(maxPairs * 2);
      for (const pair of res.pairs) {
        const idxA = res.nums.indexOf(pair.a);
        const idxB = res.nums.indexOf(pair.b);
        expect(Math.abs(idxA - idxB)).toBeGreaterThanOrEqual(2);
      }
    }
  });
});
