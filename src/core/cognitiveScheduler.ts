import type {
  Direction,
  MergedPeg,
  PegMasteryMetrics,
  Track,
} from '../types/peg';

export const BACKLOG_THRESHOLD = 25;
export const SEVERE_BACKLOG_THRESHOLD = 40;
export const SIBLING_BURY_WINDOW_MS = 12 * 3600_000;
export const RETRY_SPACING_OFFSET = 3;
export const NEW_BATCH_CHUNK_SIZE = 5;

const DAY_MS = 86_400_000;

export interface PrioritizedDueCandidate {
  num: string;
  group: string;
  direction: Direction;
  metrics: PegMasteryMetrics;
}

export interface DuePrioritizationResult<T extends PrioritizedDueCandidate> {
  ordered: T[];
  isBacklogActive: boolean;
  recommendedNewLimit: number;
  criticalCount: number;
  deepDecayCount: number;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function deterministicUnitJitter(seedKey: string): number {
  return (hashSeed(seedKey) % 1000) / 1000;
}

/**
 * Reorders a scored list greedily so adjacent cards avoid sharing the same tens group (e.g. 40-49)
 * whenever an alternative candidate exists within a short lookahead window, preserving priority order.
 */
export function spreadSameGroupAdjacent<T extends { group: string }>(
  items: readonly T[],
  lookahead = 6
): T[] {
  if (items.length <= 2) return [...items];
  const pool = [...items];
  const result: T[] = [];

  while (pool.length > 0) {
    const prevGroup = result.length > 0 ? result[result.length - 1].group : null;
    let pickIdx = 0;

    if (prevGroup !== null && pool[0].group === prevGroup) {
      const limit = Math.min(pool.length, lookahead + 1);
      for (let i = 1; i < limit; i += 1) {
        if (pool[i].group !== prevGroup) {
          pickIdx = i;
          break;
        }
      }
    }

    result.push(pool.splice(pickIdx, 1)[0]);
  }

  return result;
}

function computeUrgencyScore(
  item: PrioritizedDueCandidate,
  nowMs: number,
  seedKey: string
): number {
  const r = item.metrics.retrievability ?? 0.85;
  let score = (1 - r) * 100;

  if (item.metrics.status === 'weak') score += 30;
  else if (item.metrics.status === 'stale') score += 22;
  else if (item.metrics.status === 'slow') score += 16;

  if (item.metrics.isLeech) score += 12;

  if (
    item.metrics.contextMissAt !== null &&
    nowMs - item.metrics.contextMissAt <= 7 * DAY_MS
  ) {
    score += 24;
  }

  // Slight deterministic jitter (0..2.5) to break ties without clumping numerical order
  score += deterministicUnitJitter(`${seedKey}:${item.num}:${item.direction}`) * 2.5;
  return score;
}

/**
 * Adaptive due-queue prioritization with Backlog Protection:
 * - Normal load (<= 25 due): sorts by urgency (low R(t) + weak/stale/slow/context-miss boosts).
 * - Backlog load (> 25 due): rescues the critical saveable band (R in [0.70, 0.95], descending R)
 *   interleaved 4:1 with deeply decayed cards (R < 0.70), and throttles new-card quota to prevent burnout.
 * Always spreads same-group cards apart so tens-group neighbors don't clump.
 */
export function prioritizeDueQueue<T extends PrioritizedDueCandidate>(params: {
  items: readonly T[];
  dailyNewLimit: number;
  nowMs?: number;
  seedKey?: string;
  backlogThreshold?: number;
}): DuePrioritizationResult<T> {
  const {
    items,
    dailyNewLimit,
    nowMs = Date.now(),
    seedKey = 'due',
    backlogThreshold = BACKLOG_THRESHOLD,
  } = params;

  if (items.length === 0) {
    return {
      ordered: [],
      isBacklogActive: false,
      recommendedNewLimit: dailyNewLimit,
      criticalCount: 0,
      deepDecayCount: 0,
    };
  }

  const isBacklogActive = items.length > backlogThreshold;

  if (!isBacklogActive) {
    const scored = items
      .map((item) => ({ item, score: computeUrgencyScore(item, nowMs, seedKey) }))
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);

    return {
      ordered: spreadSameGroupAdjacent(scored),
      isBacklogActive: false,
      recommendedNewLimit: dailyNewLimit,
      criticalCount: items.length,
      deepDecayCount: 0,
    };
  }

  // Backlog Protection mode: separate critical saveable band from deeply decayed band
  const critical: T[] = [];
  const deepDecay: T[] = [];

  for (const item of items) {
    const r = item.metrics.retrievability ?? 0.8;
    if (r >= 0.7) {
      critical.push(item);
    } else {
      deepDecay.push(item);
    }
  }

  // Critical band: descending R (save cards right on the edge of forgetting first, highest ROI)
  // while still honoring recent Digit Practice misses.
  critical.sort((a, b) => {
    const aCtx = a.metrics.contextMissAt !== null && nowMs - a.metrics.contextMissAt <= 7 * DAY_MS ? 0.04 : 0;
    const bCtx = b.metrics.contextMissAt !== null && nowMs - b.metrics.contextMissAt <= 7 * DAY_MS ? 0.04 : 0;
    const aScore = (a.metrics.retrievability ?? 0.85) + aCtx + deterministicUnitJitter(`${seedKey}:c:${a.num}:${a.direction}`) * 0.01;
    const bScore = (b.metrics.retrievability ?? 0.85) + bCtx + deterministicUnitJitter(`${seedKey}:c:${b.num}:${b.direction}`) * 0.01;
    return bScore - aScore;
  });

  // Deep decay band: descending R (closest to recoverable first)
  deepDecay.sort((a, b) => {
    const aScore = (a.metrics.retrievability ?? 0.5) + deterministicUnitJitter(`${seedKey}:d:${a.num}:${a.direction}`) * 0.01;
    const bScore = (b.metrics.retrievability ?? 0.5) + deterministicUnitJitter(`${seedKey}:d:${b.num}:${b.direction}`) * 0.01;
    return bScore - aScore;
  });

  const spreadCritical = spreadSameGroupAdjacent(critical);
  const spreadDeepDecay = spreadSameGroupAdjacent(deepDecay);

  // Interleave 4 critical : 1 deep-decay while avoiding same-group collisions at splice boundaries
  const critPool = [...spreadCritical];
  const deepPool = [...spreadDeepDecay];
  const pullNonClumping = (pool: T[], prevGroup: string | undefined): T | undefined => {
    if (pool.length === 0) return undefined;
    if (!prevGroup) return pool.shift();
    const idx = pool.findIndex((item) => item.group !== prevGroup);
    if (idx > 0) {
      return pool.splice(idx, 1)[0];
    }
    return pool.shift();
  };

  const interleaved: T[] = [];
  while (critPool.length > 0 || deepPool.length > 0) {
    for (let k = 0; k < 4 && critPool.length > 0; k += 1) {
      const picked = pullNonClumping(critPool, interleaved[interleaved.length - 1]?.group);
      if (picked) interleaved.push(picked);
    }
    if (deepPool.length > 0) {
      const picked = pullNonClumping(deepPool, interleaved[interleaved.length - 1]?.group);
      if (picked) interleaved.push(picked);
    }
  }

  const recommendedNewLimit =
    items.length > SEVERE_BACKLOG_THRESHOLD ? 0 : Math.min(dailyNewLimit, 5);

  return {
    ordered: interleaved,
    isBacklogActive: true,
    recommendedNewLimit,
    criticalCount: critical.length,
    deepDecayCount: deepDecay.length,
  };
}

/**
 * Soft Sibling Burying (同源错峰):
 * Defers reverse due cards whose forward sibling was already reviewed within 12h or is queued
 * in today's forward due list, avoiding priming-induced fake-fast recalls.
 * Severely decayed (R < 0.70) or weak reverse cards are kept rather than buried.
 */
export function applySiblingSoftBurying<T extends PrioritizedDueCandidate>(params: {
  reverseDue: readonly T[];
  recentForwardNums: ReadonlySet<string>;
}): { kept: T[]; buried: T[] } {
  const { reverseDue, recentForwardNums } = params;

  const kept: T[] = [];
  const buried: T[] = [];

  for (const item of reverseDue) {
    const isUrgentOverride =
      item.metrics.status === 'weak' ||
      (item.metrics.retrievability !== null && item.metrics.retrievability < 0.7);

    if (recentForwardNums.has(item.num) && !isUrgentOverride) {
      buried.push(item);
    } else {
      kept.push(item);
    }
  }

  return { kept, buried };
}

export interface ConfusionPair {
  a: string;
  b: string;
  reason: 'mirror' | 'leading-zero' | 'code-neighbor' | 'group-neighbor';
  weight: number;
}

/**
 * Returns direct structural confusion partners for a given peg number:
 * - Mirror digit reversal: "17" <-> "71", "47" <-> "74"
 * - Single vs leading-zero pair: "7" <-> "07", "0" <-> "00"
 */
export function getStructuralConfusionPartners(num: string): Array<{
  partner: string;
  reason: 'mirror' | 'leading-zero';
}> {
  const partners: Array<{ partner: string; reason: 'mirror' | 'leading-zero' }> = [];

  if (num.length === 1) {
    partners.push({ partner: `0${num}`, reason: 'leading-zero' });
  } else if (num.length === 2) {
    if (num[0] === '0') {
      partners.push({ partner: num[1], reason: 'leading-zero' });
    }
    if (num[0] !== num[1]) {
      partners.push({ partner: `${num[1]}${num[0]}`, reason: 'mirror' });
    }
  }

  return partners;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Identifies the highest-value confusable peg pairs among already-learned pegs
 * (mirror pairs, leading-zero pairs, and struggling same-group/same-consonant neighbors),
 * returning an interleaved sequence where partners sit 1-2 cards apart for sharp discrimination.
 */
export function pickConfusionDrillNums(params: {
  pegs: readonly MergedPeg[];
  metricsByNum: ReadonlyMap<string, PegMasteryMetrics>;
  track: Track;
  maxPairs?: number;
  minPairs?: number;
  seedKey?: string;
}): { nums: string[]; pairs: ConfusionPair[] } {
  const {
    pegs,
    metricsByNum,
    track,
    maxPairs = 5,
    minPairs = 3,
    seedKey = 'confusion',
  } = params;

  const pegByNum = new Map<string, MergedPeg>();
  const learnedPegs: MergedPeg[] = [];
  for (const p of pegs) {
    pegByNum.set(p.num, p);
    const m = metricsByNum.get(p.num);
    if (m && m.reps > 0) {
      learnedPegs.push(p);
    }
  }

  if (learnedPegs.length < minPairs * 2) {
    return { nums: [], pairs: [] };
  }

  const scoreStruggle = (m: PegMasteryMetrics): number => {
    let s = 0;
    if (m.status === 'weak') s += 40;
    else if (m.status === 'slow') s += 26;
    else if (m.status === 'stale') s += 22;
    else if (m.status === 'familiar') s += 10;
    if (m.isLeech) s += 15;
    s += Math.min(20, m.lapses * 4);
    if (m.contextMissAt !== null) s += 14;
    return s;
  };

  const candidates = new Map<string, ConfusionPair>();

  const considerPair = (
    a: string,
    b: string,
    reason: ConfusionPair['reason'],
    baseWeight: number
  ) => {
    if (a === b) return;
    const ma = metricsByNum.get(a);
    const mb = metricsByNum.get(b);
    if (!ma || !mb || ma.reps === 0 || mb.reps === 0) return;

    const key = pairKey(a, b);
    const weight =
      baseWeight +
      scoreStruggle(ma) +
      scoreStruggle(mb) +
      deterministicUnitJitter(`${seedKey}:${key}`) * 4;

    const existing = candidates.get(key);
    if (!existing || weight > existing.weight) {
      candidates.set(key, { a, b, reason, weight });
    }
  };

  // 1) Structural pairs: mirror (17 <-> 71) & leading-zero (7 <-> 07)
  for (const peg of learnedPegs) {
    const structPartners = getStructuralConfusionPartners(peg.num);
    for (const { partner, reason } of structPartners) {
      if (pegByNum.has(partner)) {
        considerPair(peg.num, partner, reason, reason === 'mirror' ? 30 : 28);
      }
    }
  }

  // 2) Major System shared-prefix consonant neighbors (for en / both tracks)
  if (track === 'en' || track === 'both') {
    const byFirstCode = new Map<string, MergedPeg[]>();
    for (const peg of learnedPegs) {
      const firstCode = peg.enCode.split('-')[0]?.trim().toLowerCase();
      if (!firstCode) continue;
      const list = byFirstCode.get(firstCode) ?? [];
      list.push(peg);
      byFirstCode.set(firstCode, list);
    }
    for (const bucket of byFirstCode.values()) {
      const struggling = bucket
        .filter((p) => {
          const m = metricsByNum.get(p.num);
          return m && (m.status === 'weak' || m.status === 'slow' || m.status === 'stale' || m.lapses > 0);
        })
        .slice(0, 4);
      for (let i = 0; i < struggling.length; i += 1) {
        for (let j = i + 1; j < struggling.length; j += 1) {
          considerPair(struggling[i].num, struggling[j].num, 'code-neighbor', 18);
        }
      }
    }
  }

  // 3) Same tens-group struggling neighbors (e.g. 42 & 47 both weak/slow)
  const byGroup = new Map<string, MergedPeg[]>();
  for (const peg of learnedPegs) {
    const m = metricsByNum.get(peg.num);
    if (!m || (m.status !== 'weak' && m.status !== 'slow' && m.status !== 'stale' && m.lapses === 0)) {
      continue;
    }
    const list = byGroup.get(peg.group) ?? [];
    list.push(peg);
    byGroup.set(peg.group, list);
  }
  for (const bucket of byGroup.values()) {
    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        considerPair(bucket[i].num, bucket[j].num, 'group-neighbor', 16);
      }
    }
  }

  // Greedily pick disjoint pairs with highest cognitive value
  const sortedCandidates = Array.from(candidates.values()).sort((x, y) => y.weight - x.weight);
  const pickedPairs: ConfusionPair[] = [];
  const usedNums = new Set<string>();

  for (const cand of sortedCandidates) {
    if (usedNums.has(cand.a) || usedNums.has(cand.b)) continue;
    pickedPairs.push(cand);
    usedNums.add(cand.a);
    usedNums.add(cand.b);
    if (pickedPairs.length >= maxPairs) break;
  }

  if (pickedPairs.length < minPairs) {
    return { nums: [], pairs: [] };
  }

  // Interleave pairs in blocks of 2 (or 3 for odd tail >= 3) so partners always appear 1-2 cards apart
  // (never back-to-back), maximizing discriminative retrieval without immediate echo.
  const nums: string[] = [];
  for (let i = 0; i < pickedPairs.length; ) {
    if (pickedPairs.length - i === 3) {
      const p1 = pickedPairs[i];
      const p2 = pickedPairs[i + 1];
      const p3 = pickedPairs[i + 2];
      nums.push(p1.a, p2.a, p3.a, p1.b, p2.b, p3.b);
      break;
    }
    const p1 = pickedPairs[i];
    const p2 = pickedPairs[i + 1];
    if (p2) {
      nums.push(p1.a, p2.a, p1.b, p2.b);
      i += 2;
    } else {
      nums.push(p1.a, p1.b);
      i += 1;
    }
  }

  return { nums, pairs: pickedPairs };
}

export interface SessionQueueItem {
  peg: MergedPeg;
  direction: Direction;
  isRetry?: boolean;
  /** Silent familiar-card interference pad injected near end of queue to prevent zero-gap retry echo */
  isPadding?: boolean;
}

/**
 * Within-session Expanding Retrieval + Interference Padding:
 * - Inserts a missed card +3 cards ahead (after 2-3 intervening cards).
 * - If fewer than 2 cards remain ahead of `currentIndex`, silently injects 1-2 distinct learned
 *   familiar/reflex padding cards (`isPadding: true`) between the miss and its retry so the retry
 *   never fires from raw working-memory echo.
 */
export function insertRetryWithSpacing<T extends SessionQueueItem>(params: {
  queue: readonly T[];
  currentIndex: number;
  failedItem: T;
  paddingPool: readonly MergedPeg[];
  offset?: number;
}): { nextQueue: T[]; insertedPaddingCount: number } {
  const {
    queue,
    currentIndex,
    failedItem,
    paddingPool,
    offset = RETRY_SPACING_OFFSET,
  } = params;

  const nextQueue = [...queue];
  const remainingCount = Math.max(0, nextQueue.length - 1 - currentIndex);
  const retryItem: T = {
    ...failedItem,
    isRetry: true,
    isPadding: false,
  };

  if (remainingCount >= 2) {
    const insertAt = Math.min(nextQueue.length, currentIndex + 1 + offset);
    nextQueue.splice(insertAt, 0, retryItem);
    return { nextQueue, insertedPaddingCount: 0 };
  }

  // Near the end of the queue: inject up to (2 - remainingCount) familiar interference pads
  const neededPads = Math.max(0, 2 - remainingCount);
  const recentNums = new Set<string>([failedItem.peg.num]);
  for (let i = Math.max(0, currentIndex - 3); i < nextQueue.length; i += 1) {
    recentNums.add(nextQueue[i].peg.num);
  }

  const pads: T[] = [];
  for (const peg of paddingPool) {
    if (pads.length >= neededPads) break;
    if (recentNums.has(peg.num)) continue;
    recentNums.add(peg.num);
    pads.push({
      ...failedItem,
      peg,
      isRetry: true, // Never advances FSRS or mutates speed stats
      isPadding: true,
    });
  }

  nextQueue.push(...pads, retryItem);
  return { nextQueue, insertedPaddingCount: pads.length };
}

/**
 * Two-phase new-learning queue builder (breaks serial-order reliance like 30->31->32):
 * Splits unseen items into working-memory chunks of 5:
 * - Phase 1: ordered initial exposure (normal FSRS review)
 * - Phase 2: shuffled active-retrieval verification (`isRetry: true`, never starting with the last card of Phase 1)
 */
export function buildTwoPhaseNewQueue<T extends SessionQueueItem>(
  unseenItems: readonly T[],
  chunkSize = NEW_BATCH_CHUNK_SIZE,
  seedKey = 'new-phase'
): T[] {
  if (unseenItems.length <= 2) {
    return [...unseenItems];
  }

  const result: T[] = [];
  for (let start = 0; start < unseenItems.length; start += chunkSize) {
    const chunk = unseenItems.slice(start, start + chunkSize);
    result.push(...chunk);

    if (chunk.length >= 2) {
      // Deterministic Fisher-Yates shuffle for Phase 2
      const verify = chunk.map((item) => ({ ...item, isRetry: true, isPadding: false }));
      let s = hashSeed(`${seedKey}:${start}:${chunk.map((c) => c.peg.num).join(',')}`) || 1;
      for (let i = verify.length - 1; i > 0; i -= 1) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const j = s % (i + 1);
        const tmp = verify[i];
        verify[i] = verify[j];
        verify[j] = tmp;
      }
      // Guarantee Phase 2 does not immediately repeat the last card of Phase 1
      const lastExposedNum = chunk[chunk.length - 1].peg.num;
      if (verify.length > 1 && verify[0].peg.num === lastExposedNum) {
        const swapIdx = verify.length - 1;
        const tmp = verify[0];
        verify[0] = verify[swapIdx];
        verify[swapIdx] = tmp;
      }
      result.push(...verify);
    }
  }

  return result;
}
