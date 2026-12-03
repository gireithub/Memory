import { describe, expect, it } from 'vitest';
import { createEmptyCard } from 'ts-fsrs';
import {
  computeQuestStars,
  generateDailyQuestPlan,
  generateDailyQuests,
  getDailyQuestCycleOrder,
  getDailyQuestTrackOrder,
  isDailyQuestTrackAllDone,
  makeDailyQuestKey,
  resolveDefaultDailyQuestTrack,
} from './dailyQuests';
import {
  buildCardLogIndex,
  makeCardKey,
  replayLogsToCardStates,
} from './fsrsEngine';
import { getPegGroup } from './pegParser';
import { createDefaultSettings } from './storage';
import type {
  CardKey,
  DailyQuestCompletion,
  MergedPeg,
  ReviewLogEvent,
  StoredCardState,
} from '../types/peg';

function makeSynthetic110Pegs(): MergedPeg[] {
  const pegs: MergedPeg[] = [];
  for (let i = 0; i < 10; i += 1) {
    const num = String(i);
    pegs.push({
      num,
      group: getPegGroup(num),
      zhWord: `单${num}`,
      zhHint: '',
      enWord: `word${num}`,
      enMeaning: `释义${num}`,
      enKK: 'w',
      enCode: 's',
      personalNote: '',
      flaggedWeak: false,
      flaggedWeakTracks: { zh: false, en: false, both: false },
      isModifiedFromSource: false,
    });
  }
  for (let i = 0; i < 100; i += 1) {
    const num = String(i).padStart(2, '0');
    pegs.push({
      num,
      group: getPegGroup(num),
      zhWord: `双${num}`,
      zhHint: '',
      enWord: `word${num}`,
      enMeaning: `释义${num}`,
      enKK: 'w',
      enCode: 's-s',
      personalNote: '',
      flaggedWeak: false,
      flaggedWeakTracks: { zh: false, en: false, both: false },
      isModifiedFromSource: false,
    });
  }
  return pegs;
}

describe('dailyQuests generator', () => {
  const pegs = makeSynthetic110Pegs();

  it('strictly isolates unseen cards at 0 learned pegs (new learning only; en adds 3 warmups) and unlocks consolidation/speed once learned', () => {
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const now = new Date(2026, 11, 1, 9, 0, 0).getTime();

    const zhStages = generateDailyQuests({
      date: '2026-12-01',
      track: 'zh',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    expect(zhStages.filter((s) => s.category === 'warmup')).toHaveLength(0);
    expect(zhStages.filter((s) => s.category === 'flashcard')).toHaveLength(1);
    expect(zhStages.filter((s) => s.category === 'speed')).toHaveLength(0);
    expect(zhStages.filter((s) => s.category === 'practice')).toHaveLength(0);
    expect(zhStages).toHaveLength(1);
    expect(zhStages[0].id).toBe('flashcard-new-1');
    expect(zhStages[0].isNewLearning).toBe(true);
    // Strict canonical 1..9, 0 order
    expect(zhStages[0].targetNums).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);

    const bothStages = generateDailyQuests({
      date: '2026-12-01',
      track: 'both',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    expect(bothStages.filter((s) => s.category === 'warmup')).toHaveLength(0);
    expect(bothStages.filter((s) => s.category === 'flashcard')).toHaveLength(1);
    expect(bothStages.filter((s) => s.category === 'speed')).toHaveLength(0);
    expect(bothStages.filter((s) => s.category === 'practice')).toHaveLength(0);

    const enStages = generateDailyQuests({
      date: '2026-12-01',
      track: 'en',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    expect(enStages.filter((s) => s.category === 'warmup')).toHaveLength(3);
    expect(enStages.filter((s) => s.category === 'flashcard')).toHaveLength(1);
    expect(enStages.filter((s) => s.category === 'speed')).toHaveLength(0);
    expect(enStages.filter((s) => s.category === 'practice')).toHaveLength(0);
    expect(enStages).toHaveLength(4);

    for (const s of enStages) {
      expect(s.questionCount).toBe(10);
    }

    // Once user learns 5 single-digit pegs (1..5), reverse consolidation, speed 1/2, and practice unlock using ONLY 1..5
    const cards: Record<CardKey, StoredCardState> = {};
    for (const num of ['1', '2', '3', '4', '5']) {
      const cardKey = makeCardKey(num, 'zh', 'forward');
      const card = createEmptyCard(new Date(now));
      card.due = new Date(now + 86_400_000 * 2);
      cards[cardKey] = {
        cardKey,
        num,
        track: 'zh',
        direction: 'forward',
        card,
        reps: 1,
        lapses: 0,
        recentMs: [1200],
        lastReviewedAt: now,
      };
    }

    const afterLearning5 = generateDailyQuests({
      date: '2026-12-01',
      track: 'zh',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });

    const newStage = afterLearning5.find((s) => s.id === 'flashcard-new-1');
    // Strictly pure unseen cards in 1..9, 0 -> 01..99, 00 order (never mixes already-learned 1..5)
    expect(newStage?.targetNums).toEqual(['6', '7', '8', '9', '0', '01', '02', '03', '04', '05']);

    const dueReverse = afterLearning5.find((s) => s.id === 'flashcard-due-1');
    const speedFwd = afterLearning5.find((s) => s.id === 'speed-forward');
    const speedRev = afterLearning5.find((s) => s.id === 'speed-reverse');
    expect(dueReverse?.questionCount).toBe(5);
    expect(speedFwd?.questionCount).toBe(5);
    expect(speedRev?.questionCount).toBe(5);
    for (const st of [dueReverse, speedFwd, speedRev]) {
      expect(new Set(st?.targetNums)).toEqual(new Set(['1', '2', '3', '4', '5']));
    }
  });

  it('splits dailyNewLimit > 10 into 10-card stages and deducts already-completed new stages today', () => {
    const now = new Date(2026, 11, 5, 9, 0, 0).getTime(); // Day 5 -> should NOT jump to 31-40!
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01', dailyNewLimit: 20 };

    const planBefore = generateDailyQuestPlan({
      date: '2026-12-05',
      track: 'en',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    const newStagesBefore = planBefore.stages.filter((s) => s.id.startsWith('flashcard-new-'));
    expect(newStagesBefore.map((s) => s.id)).toEqual(['flashcard-new-1', 'flashcard-new-2']);
    expect(newStagesBefore[0].targetNums).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
    expect(newStagesBefore[1].targetNums).toEqual([
      '01', '02', '03', '04', '05', '06', '07', '08', '09', '10',
    ]);
    expect(planBefore.summary.targetNewBudget).toBe(20);
    expect(planBefore.summary.completedNewCount).toBe(0);

    // Complete flashcard-new-1 (1..9, 0 learned)
    const cards: Record<CardKey, StoredCardState> = {};
    for (const num of newStagesBefore[0].targetNums ?? []) {
      const cardKey = makeCardKey(num, 'en', 'forward');
      const card = createEmptyCard(new Date(now));
      card.due = new Date(now + 86_400_000 * 2);
      cards[cardKey] = {
        cardKey,
        num,
        track: 'en',
        direction: 'forward',
        card,
        reps: 1,
        lapses: 0,
        recentMs: [1200],
        lastReviewedAt: now,
      };
    }
    const doneKey = makeDailyQuestKey('2026-12-05', 'en', 'flashcard-new-1');
    const planAfterFirst = generateDailyQuestPlan({
      date: '2026-12-05',
      track: 'en',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {
        [doneKey]: {
          key: doneKey,
          date: '2026-12-05',
          track: 'en',
          questId: 'flashcard-new-1',
          mode: 'flashcard',
          direction: 'forward',
          title: newStagesBefore[0].title,
          completedAt: now,
          totalItems: 10,
          correctItems: 10,
          accuracy: 100,
          stars: 3,
        },
      },
      now,
    });
    const newStagesAfter = planAfterFirst.stages.filter((s) => s.id.startsWith('flashcard-new-'));
    expect(newStagesAfter.map((s) => s.id)).toEqual(['flashcard-new-1', 'flashcard-new-2']);
    expect(newStagesAfter[1].targetNums).toEqual([
      '01', '02', '03', '04', '05', '06', '07', '08', '09', '10',
    ]);
    expect(planAfterFirst.summary.completedNewCount).toBe(10);
    expect(planAfterFirst.summary.remainingNewCount).toBe(10);
  });

  it('compacts en warmup from 3 stages to 1 pair-decode stage at >=30 learned pegs while preserving already-completed stages today', () => {
    const now = new Date(2026, 11, 10, 9, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const cards: Record<CardKey, StoredCardState> = {};

    const addLearned = (num: string) => {
      const cardKey = makeCardKey(num, 'en', 'forward');
      const card = createEmptyCard(new Date(now - 86_400_000));
      card.due = new Date(now + 86_400_000 * 3);
      cards[cardKey] = {
        cardKey,
        num,
        track: 'en',
        direction: 'forward',
        card,
        reps: 2,
        lapses: 0,
        recentMs: [1200],
        lastReviewedAt: now - 86_400_000,
      };
    };

    // 29 learned pegs -> still 3 warmups
    for (let i = 0; i < 10; i += 1) addLearned(String(i));
    for (let i = 0; i < 19; i += 1) addLearned(String(i).padStart(2, '0'));
    const stagesAt29 = generateDailyQuests({
      date: '2026-12-10',
      track: 'en',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    expect(stagesAt29.filter((s) => s.category === 'warmup').map((s) => s.id)).toEqual([
      'warmup-d2s',
      'warmup-s2d',
      'warmup-pair',
    ]);

    // 30 learned pegs -> compacts to 1 stage ('warmup-pair')
    addLearned('19');
    const stagesAt30 = generateDailyQuests({
      date: '2026-12-10',
      track: 'en',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    expect(stagesAt30.filter((s) => s.category === 'warmup').map((s) => s.id)).toEqual([
      'warmup-pair',
    ]);

    // If warmup-d2s was already completed earlier today before crossing 30, preserve it
    const d2sKey = makeDailyQuestKey('2026-12-10', 'en', 'warmup-d2s');
    const stagesWithCompleted = generateDailyQuests({
      date: '2026-12-10',
      track: 'en',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {
        [d2sKey]: {
          key: d2sKey,
          date: '2026-12-10',
          track: 'en',
          questId: 'warmup-d2s',
          mode: 'warmup',
          title: '热身 1：数字 → 辅音',
          completedAt: now - 1000,
          totalItems: 10,
          correctItems: 10,
          accuracy: 100,
          stars: 3,
        },
      },
      now,
    });
    expect(stagesWithCompleted.filter((s) => s.category === 'warmup').map((s) => s.id)).toEqual([
      'warmup-d2s',
      'warmup-pair',
    ]);
  });

  it('progressively unlocks digit practice using only learned pegs and unlocks Pi at >=50 two-digit pegs', () => {
    const now = new Date(2026, 11, 10, 9, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const cards: Record<CardKey, StoredCardState> = {};

    const markLearned = (num: string) => {
      const cardKey = makeCardKey(num, 'zh', 'forward');
      const card = createEmptyCard(new Date(now - 86_400_000));
      card.due = new Date(now + 86_400_000 * 3);
      cards[cardKey] = {
        cardKey,
        num,
        track: 'zh',
        direction: 'forward',
        card,
        reps: 2,
        lapses: 0,
        recentMs: [1200],
        lastReviewedAt: now - 86_400_000,
      };
    };

    // 1) 6 learned single-digit pegs -> single-digit practice only
    for (let i = 0; i < 6; i += 1) markLearned(String(i));
    const singleStages = generateDailyQuests({
      date: '2026-12-10',
      track: 'zh',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    }).filter((s) => s.category === 'practice');
    expect(singleStages).toHaveLength(1);
    expect(singleStages[0].id).toBe('practice-random');
    expect(singleStages[0].practiceChunkSize).toBe(1);
    expect(singleStages[0].practiceDigits).toHaveLength(6);
    for (const ch of singleStages[0].practiceDigits ?? '') {
      expect(['0', '1', '2', '3', '4', '5']).toContain(ch);
    }

    // 2) 6 learned two-digit pegs -> short 12-digit practice using ONLY those 6 two-digit pegs
    for (let i = 0; i < 6; i += 1) markLearned(String(i).padStart(2, '0'));
    const shortTwoDigitStages = generateDailyQuests({
      date: '2026-12-10',
      track: 'zh',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    }).filter((s) => s.category === 'practice');
    expect(shortTwoDigitStages).toHaveLength(1);
    expect(shortTwoDigitStages[0].practiceChunkSize).toBe(2);
    expect(shortTwoDigitStages[0].practiceDigits).toHaveLength(12);
    expect(shortTwoDigitStages[0].questionCount).toBe(6);

    // 3) 12 learned two-digit pegs -> full 20-digit random stage, Pi still locked
    for (let i = 6; i < 12; i += 1) markLearned(String(i).padStart(2, '0'));
    const fullRandomStages = generateDailyQuests({
      date: '2026-12-10',
      track: 'zh',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    }).filter((s) => s.category === 'practice');
    expect(fullRandomStages.map((s) => s.id)).toEqual(['practice-random']);
    expect(fullRandomStages[0].practiceDigits).toHaveLength(20);
    expect(fullRandomStages[0].questionCount).toBe(10);

    // 4) 50 learned two-digit pegs -> unlocks Pi 20-digit stage
    for (let i = 12; i < 50; i += 1) markLearned(String(i).padStart(2, '0'));
    const withPiStages = generateDailyQuests({
      date: '2026-12-10',
      track: 'zh',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    }).filter((s) => s.category === 'practice');
    expect(withPiStages.map((s) => s.id)).toEqual(['practice-random', 'practice-pi']);
    expect(withPiStages[1].practiceDigits).toHaveLength(20);
    expect(withPiStages[1].practiceChunkSize).toBe(2);
  });

  it('preserves reverse direction when rebuilding completed due stages', () => {
    const now = new Date(2026, 11, 10, 9, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const doneKey = makeDailyQuestKey('2026-12-10', 'zh', 'flashcard-due-1');
    const stages = generateDailyQuests({
      date: '2026-12-10',
      track: 'zh',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {
        [doneKey]: {
          key: doneKey,
          date: '2026-12-10',
          track: 'zh',
          questId: 'flashcard-due-1',
          mode: 'flashcard',
          direction: 'reverse',
          title: '闪卡 · 反向巩固复习',
          completedAt: now,
          totalItems: 10,
          correctItems: 10,
          accuracy: 100,
          stars: 3,
        },
      },
      now,
    });
    const completedDue = stages.find((s) => s.id === 'flashcard-due-1');
    expect(completedDue?.direction).toBe('reverse');
  });

  it('chunks large due review queues into 10-question stages and keeps completed stage IDs stable', () => {
    const now = new Date(2026, 11, 5, 10, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const cards: Record<CardKey, StoredCardState> = {};

    // Create 23 due forward cards
    for (let i = 0; i < 23; i += 1) {
      const num = String(i).padStart(2, '0');
      const cardKey = makeCardKey(num, 'zh', 'forward');
      const card = createEmptyCard(new Date(now - 86_400_000));
      card.due = new Date(now - 3600_000);
      cards[cardKey] = {
        cardKey,
        num,
        track: 'zh',
        direction: 'forward',
        card,
        reps: 2,
        lapses: 0,
        recentMs: [1400],
        lastReviewedAt: now - 86_400_000,
      };
    }

    const beforeComplete = generateDailyQuests({
      date: '2026-12-05',
      track: 'zh',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });

    const dueStagesBefore = beforeComplete.filter((s) => s.id.startsWith('flashcard-due-'));
    expect(dueStagesBefore.map((s) => s.questionCount)).toEqual([10, 10, 3]);
    expect(dueStagesBefore.map((s) => s.id)).toEqual([
      'flashcard-due-1',
      'flashcard-due-2',
      'flashcard-due-3',
    ]);

    // Simulate completing flashcard-due-1 (10 cards become future-due)
    for (const num of dueStagesBefore[0].targetNums ?? []) {
      const key = makeCardKey(num, 'zh', 'forward');
      cards[key].card.due = new Date(now + 86_400_000 * 3);
    }
    const doneKey = makeDailyQuestKey('2026-12-05', 'zh', 'flashcard-due-1');
    const dailyQuests: Record<string, DailyQuestCompletion> = {
      [doneKey]: {
        key: doneKey,
        date: '2026-12-05',
        track: 'zh',
        questId: 'flashcard-due-1',
        mode: 'flashcard',
        title: '闪卡 · 到期复习 1（正向）',
        completedAt: now,
        totalItems: 10,
        correctItems: 10,
        accuracy: 100,
        medianMs: 1200,
        stars: 3,
      },
    };

    const afterComplete = generateDailyQuests({
      date: '2026-12-05',
      track: 'zh',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests,
      now,
    });

    const dueStagesAfter = afterComplete.filter((s) => s.id.startsWith('flashcard-due-'));
    expect(dueStagesAfter.map((s) => s.id)).toEqual([
      'flashcard-due-1',
      'flashcard-due-2',
      'flashcard-due-3',
    ]);
    expect(dueStagesAfter.map((s) => s.questionCount)).toEqual([10, 10, 3]);
  });

  it('computes 1-3 star ratings accurately', () => {
    expect(computeQuestStars(100, 1100, 1500)).toBe(3);
    expect(computeQuestStars(90, 1800, 1500)).toBe(3);
    expect(computeQuestStars(90, 3000, 1500)).toBe(2);
    expect(computeQuestStars(75, null, 1500)).toBe(2);
    expect(computeQuestStars(50, null, 1500)).toBe(1);
  });

  it('isolates per-track weak flags between zh, en, and both in daily quests among learned pegs', () => {
    const flaggedPegs = pegs.map((p) =>
      p.num === '99'
        ? { ...p, flaggedWeak: true, flaggedWeakTracks: { zh: true, en: false, both: false } }
        : p
    );
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const now = new Date(2026, 11, 1, 9, 0, 0).getTime();

    // Mark 12 pegs (including '99') as learned in both zh and en so speed-forward selects 10 of 12
    const cards: Record<CardKey, StoredCardState> = {};
    const learnedList = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '01', '99'];
    for (const tr of ['zh', 'en'] as const) {
      for (const num of learnedList) {
        const cardKey = makeCardKey(num, tr, 'forward');
        const card = createEmptyCard(new Date(now - 86_400_000));
        card.due = new Date(now + 86_400_000 * 5);
        cards[cardKey] = {
          cardKey,
          num,
          track: tr,
          direction: 'forward',
          card,
          reps: 2,
          lapses: 0,
          recentMs: [1000],
          lastReviewedAt: now - 86_400_000,
        };
      }
    }

    const zhStages = generateDailyQuests({
      date: '2026-12-01',
      track: 'zh',
      pegs: flaggedPegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    const enStages = generateDailyQuests({
      date: '2026-12-01',
      track: 'en',
      pegs: flaggedPegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });

    const zhSpeedFwd = zhStages.find((s) => s.id === 'speed-forward');
    const enSpeedFwd = enStages.find((s) => s.id === 'speed-forward');
    expect(zhSpeedFwd?.targetNums).toContain('99');
    expect(zhSpeedFwd?.targetNums?.[0]).toBe('99'); // flagged weak prioritized first in zh
    expect(enSpeedFwd?.targetNums?.[0]).not.toBe('99'); // NOT flagged weak in en
  });

  it('produces identical stages with pre-built cardLogIndex and respects progressResetAt', () => {
    const now = new Date(2026, 11, 6, 10, 0, 0).getTime();
    const tOld = now - 3 * 86_400_000;
    const tReset = now - 86_400_000;
    const tFresh = now - 3_600_000;
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };

    const logs: ReviewLogEvent[] = [
      // Pre-reset logs (including weak/slow and due cards)
      {
        id: 'old-1',
        cardKey: makeCardKey('00', 'zh', 'forward'),
        num: '00',
        track: 'zh',
        direction: 'forward',
        rating: 1,
        responseMs: 4800,
        mode: 'flashcard',
        ts: tOld,
      },
      {
        id: 'old-2',
        cardKey: makeCardKey('01', 'zh', 'forward'),
        num: '01',
        track: 'zh',
        direction: 'forward',
        rating: 2,
        responseMs: 4500,
        mode: 'flashcard',
        ts: tOld + 1000,
      },
      // Post-reset log: mark 77 as weak
      {
        id: 'fresh-1',
        cardKey: makeCardKey('77', 'zh', 'forward'),
        num: '77',
        track: 'zh',
        direction: 'forward',
        rating: 1,
        responseMs: 5200,
        mode: 'flashcard',
        ts: tFresh,
      },
    ];

    const pegResetAt = { '01:zh': tOld + 5000 };
    const cardsWithoutReset = replayLogsToCardStates(logs, pegResetAt, 0);
    const indexWithoutReset = buildCardLogIndex(logs, pegResetAt, 0);

    // 1) Parity between internal index build and externally passed cardLogIndex
    const stagesInternal = generateDailyQuests({
      date: '2026-12-06',
      track: 'zh',
      pegs,
      cards: cardsWithoutReset,
      reviewLogs: logs,
      settings,
      dailyQuests: {},
      pegResetAt,
      now,
    });
    const stagesExternal = generateDailyQuests({
      date: '2026-12-06',
      track: 'zh',
      pegs,
      cards: cardsWithoutReset,
      reviewLogs: [], // empty logs proves external cardLogIndex is used directly
      settings,
      dailyQuests: {},
      pegResetAt,
      cardLogIndex: indexWithoutReset,
      now,
    });
    expect(stagesExternal).toEqual(stagesInternal);

    // 2) progressResetAt ignores stale pre-reset cards and stale completed due stages
    const staleDoneKey = makeDailyQuestKey('2026-12-06', 'zh', 'flashcard-due-1');
    const staleDailyQuests: Record<string, DailyQuestCompletion> = {
      [staleDoneKey]: {
        key: staleDoneKey,
        date: '2026-12-06',
        track: 'zh',
        questId: 'flashcard-due-1',
        mode: 'flashcard',
        title: '旧的已完成关卡',
        completedAt: tOld,
        totalItems: 10,
        correctItems: 10,
        accuracy: 100,
        stars: 3,
      },
    };

    const indexWithReset = buildCardLogIndex(logs, pegResetAt, tReset);
    const stagesResetInternal = generateDailyQuests({
      date: '2026-12-06',
      track: 'zh',
      pegs,
      cards: cardsWithoutReset, // intentionally includes stale pre-reset cards
      reviewLogs: logs,
      settings,
      dailyQuests: staleDailyQuests,
      pegResetAt,
      progressResetAt: tReset,
      now,
    });
    const stagesResetExternal = generateDailyQuests({
      date: '2026-12-06',
      track: 'zh',
      pegs,
      cards: cardsWithoutReset,
      reviewLogs: [],
      settings,
      dailyQuests: staleDailyQuests,
      pegResetAt,
      cardLogIndex: indexWithReset,
      progressResetAt: tReset,
      now,
    });

    expect(stagesResetExternal).toEqual(stagesResetInternal);
    // Stale pre-reset completion should be ignored (not shown as "旧的已完成关卡")
    expect(stagesResetExternal.some((s) => s.title === '旧的已完成关卡')).toBe(false);
    // Fresh post-reset weak peg '77' is still prioritized in speed-forward
    const speedFwd = stagesResetExternal.find((s) => s.id === 'speed-forward');
    expect(speedFwd?.targetNums).toContain('77');
    // Stale pre-reset due card '00' should NOT appear in due stages
    const dueStageNums = stagesResetExternal
      .filter((s) => s.id.startsWith('flashcard-due-') && s.direction === 'forward')
      .flatMap((s) => s.targetNums ?? []);
    expect(dueStageNums).not.toContain('00');
  });

  it('resolves default daily quest track and cycle order across all completion combinations and primaryTrack settings', () => {
    expect(getDailyQuestTrackOrder('zh')).toEqual(['zh', 'en', 'both']);
    expect(getDailyQuestTrackOrder('en')).toEqual(['en', 'zh', 'both']);

    expect(getDailyQuestCycleOrder('zh', 'zh')).toEqual(['en', 'both']);
    expect(getDailyQuestCycleOrder('zh', 'en')).toEqual(['both', 'zh']);
    expect(getDailyQuestCycleOrder('zh', 'both')).toEqual(['zh', 'en']);
    expect(getDailyQuestCycleOrder('en', 'en')).toEqual(['zh', 'both']);
    expect(getDailyQuestCycleOrder('en', 'zh')).toEqual(['both', 'en']);
    expect(getDailyQuestCycleOrder('en', 'both')).toEqual(['en', 'zh']);

    // primaryTrack === 'zh': zh -> en -> both, fallback zh
    expect(resolveDefaultDailyQuestTrack('zh', { zh: false, en: false, both: false })).toBe('zh');
    expect(resolveDefaultDailyQuestTrack('zh', { zh: true, en: false, both: false })).toBe('en');
    expect(resolveDefaultDailyQuestTrack('zh', { zh: true, en: true, both: false })).toBe('both');
    expect(resolveDefaultDailyQuestTrack('zh', { zh: true, en: true, both: true })).toBe('zh');
    expect(resolveDefaultDailyQuestTrack('zh', { zh: false, en: true, both: false })).toBe('zh');
    expect(resolveDefaultDailyQuestTrack('zh', { zh: true, en: false, both: true })).toBe('en');
    expect(resolveDefaultDailyQuestTrack('zh', { zh: false, en: false, both: true })).toBe('zh');
    expect(resolveDefaultDailyQuestTrack('zh', { zh: false, en: true, both: true })).toBe('zh');

    // primaryTrack === 'en': en -> zh -> both, fallback en
    expect(resolveDefaultDailyQuestTrack('en', { zh: false, en: false, both: false })).toBe('en');
    expect(resolveDefaultDailyQuestTrack('en', { zh: false, en: true, both: false })).toBe('zh');
    expect(resolveDefaultDailyQuestTrack('en', { zh: true, en: true, both: false })).toBe('both');
    expect(resolveDefaultDailyQuestTrack('en', { zh: true, en: true, both: true })).toBe('en');
    expect(resolveDefaultDailyQuestTrack('en', { zh: true, en: false, both: false })).toBe('en');
  });

  it('checks track completion status while honoring progressResetAt', () => {
    const now = new Date(2026, 11, 2, 10, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const stages = generateDailyQuests({
      date: '2026-12-02',
      track: 'zh',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });

    const dailyQuests: Record<string, DailyQuestCompletion> = {};
    expect(isDailyQuestTrackAllDone(stages, dailyQuests, '2026-12-02', 'zh', 0)).toBe(false);

    for (const s of stages) {
      const key = makeDailyQuestKey('2026-12-02', 'zh', s.id);
      dailyQuests[key] = {
        key,
        date: '2026-12-02',
        track: 'zh',
        questId: s.id,
        mode: s.category,
        title: s.title,
        completedAt: now,
        totalItems: s.questionCount,
        correctItems: s.questionCount,
        accuracy: 100,
        stars: 3,
      };
    }

    expect(isDailyQuestTrackAllDone(stages, dailyQuests, '2026-12-02', 'zh', 0)).toBe(true);
    // Reset timestamp newer than completions invalidates them
    expect(isDailyQuestTrackAllDone(stages, dailyQuests, '2026-12-02', 'zh', now + 1000)).toBe(
      false
    );
  });

  it('activates Backlog Protection on >25 due cards and adds automatic confusion-pair stage once learned pairs exist', () => {
    const now = new Date(2026, 11, 15, 10, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const cards: Record<CardKey, StoredCardState> = {};

    // Create 30 due forward cards including mirror & leading-zero pairs (0..9 + 00..19)
    const learnedNums = [
      '0', '1', '2', '3', '7', '00', '01', '02', '03', '07',
      '12', '21', '13', '31', '14', '41', '17', '71', '24', '42',
      '25', '52', '27', '72', '34', '43', '36', '63', '47', '74',
    ];
    for (const num of learnedNums) {
      const cardKey = makeCardKey(num, 'zh', 'forward');
      const card = createEmptyCard(new Date(now - 5 * 86_400_000));
      card.due = new Date(now - 3600_000);
      card.stability = 4;
      card.last_review = new Date(now - 5 * 86_400_000);
      cards[cardKey] = {
        cardKey,
        num,
        track: 'zh',
        direction: 'forward',
        card,
        reps: 2,
        lapses: 0,
        recentMs: [1400],
        firstReviewedAt: now - 10 * 86_400_000,
        lastReviewedAt: now - 5 * 86_400_000,
      };
    }

    const stages = generateDailyQuests({
      date: '2026-12-15',
      track: 'zh',
      pegs,
      cards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });

    // Backlog protection throttles new learning stage from 10 down to 5
    const newStage = stages.find((s) => s.id === 'flashcard-new-1');
    expect(newStage?.questionCount).toBe(5);
    expect(newStage?.isNewLearning).toBe(true);

    // Confusion-pair discrimination stage is automatically generated with preserveOrder: true
    const confusionStage = stages.find((s) => s.id === 'speed-confusion');
    expect(confusionStage).toBeDefined();
    expect(confusionStage?.preserveOrder).toBe(true);
    expect((confusionStage?.targetNums ?? []).length).toBeGreaterThanOrEqual(6);
  });

  it('assigns peg-group orderLabel on daily quest stages (1..9,0 when <=10; 01.. when >10)', () => {
    const pegs = makeSynthetic110Pegs();
    const settings = createDefaultSettings();
    const now = new Date('2026-12-15T10:00:00').getTime();

    // Small stage count (<= 10) uses single-digit labels
    const smallStages = generateDailyQuests({
      date: '2026-12-15',
      track: 'zh',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    expect(smallStages.length).toBeLessThanOrEqual(10);
    expect(smallStages[0].orderLabel).toBe('1');
    expect(smallStages[0].totalStages).toBe(smallStages.length);

    // Many due cards producing > 10 stages switches stage orderLabel to two-digit group (01..N)
    const manyDueCards: Record<CardKey, StoredCardState> = {};
    for (const p of pegs) {
      const cardKey = makeCardKey(p.num, 'en', 'forward');
      const card = createEmptyCard(new Date(now - 5 * 86_400_000));
      card.due = new Date(now - 3600_000);
      card.stability = 3;
      card.last_review = new Date(now - 5 * 86_400_000);
      manyDueCards[cardKey] = {
        cardKey,
        num: p.num,
        track: 'en',
        direction: 'forward',
        card,
        reps: 2,
        lapses: 0,
        recentMs: [1200],
        firstReviewedAt: now - 10 * 86_400_000,
        lastReviewedAt: now - 5 * 86_400_000,
      };
    }

    const largeStages = generateDailyQuests({
      date: '2026-12-15',
      track: 'en',
      pegs,
      cards: manyDueCards,
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    expect(largeStages.length).toBeGreaterThan(10);
    expect(largeStages[0].orderLabel).toBe('01');
    expect(largeStages[8].orderLabel).toBe('09');
    expect(largeStages[9].orderLabel).toBe('10');
    expect(largeStages[10].orderLabel).toBe('11');
  });

  it('preserves completed speed-confusion stage even if confusion pairs drop below threshold', () => {
    const pegs = makeSynthetic110Pegs();
    const now = Date.now();
    const date = '2026-12-15';
    const settings = { ...createDefaultSettings(), primaryTrack: 'zh' as const };
    const stages = generateDailyQuests({
      date,
      track: 'zh',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {
        [`${date}:zh:speed-confusion`]: {
          key: `${date}:zh:speed-confusion`,
          date,
          track: 'zh',
          questId: 'speed-confusion',
          mode: 'speed',
          direction: 'forward',
          title: '竞速 3：易混桩对抗辨析',
          completedAt: now,
          totalItems: 6,
          correctItems: 6,
          accuracy: 100,
          stars: 3,
        },
      },
      now,
    });
    expect(stages.some((s) => s.id === 'speed-confusion')).toBe(true);
  });
});
