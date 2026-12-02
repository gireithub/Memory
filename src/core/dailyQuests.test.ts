import { describe, expect, it } from 'vitest';
import { createEmptyCard } from 'ts-fsrs';
import {
  computeQuestStars,
  generateDailyQuests,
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

  it('schedules all 4 categories and every sub-type with 10 questions per stage on Day 1', () => {
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const stages = generateDailyQuests({
      date: '2026-12-01',
      track: 'zh',
      pegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now: new Date(2026, 11, 1, 9, 0, 0).getTime(),
    });

    const warmups = stages.filter((s) => s.category === 'warmup');
    const flashcards = stages.filter((s) => s.category === 'flashcard');
    const speeds = stages.filter((s) => s.category === 'speed');
    const practices = stages.filter((s) => s.category === 'practice');

    expect(warmups).toHaveLength(3);
    expect(flashcards).toHaveLength(2); // new + fallback consolidation review
    expect(speeds).toHaveLength(2); // forward + reverse
    expect(practices).toHaveLength(2); // random 20-digit + pi 20-digit
    expect(stages).toHaveLength(9);

    for (const s of stages) {
      expect(s.questionCount).toBe(10);
    }

    expect(practices[0].practiceDigits).toHaveLength(20);
    expect(practices[1].practiceDigits).toHaveLength(20);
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

  it('isolates per-track weak flags between zh, en, and both in daily quests', () => {
    const flaggedPegs = pegs.map((p) =>
      p.num === '99'
        ? { ...p, flaggedWeak: true, flaggedWeakTracks: { zh: true, en: false, both: false } }
        : p
    );
    const settings = { ...createDefaultSettings(), planStartDate: '2026-12-01' };
    const now = new Date(2026, 11, 1, 9, 0, 0).getTime();

    const zhStages = generateDailyQuests({
      date: '2026-12-01',
      track: 'zh',
      pegs: flaggedPegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });
    const enStages = generateDailyQuests({
      date: '2026-12-01',
      track: 'en',
      pegs: flaggedPegs,
      cards: {},
      reviewLogs: [],
      settings,
      dailyQuests: {},
      now,
    });

    const zhSpeedFwd = zhStages.find((s) => s.id === 'speed-forward');
    const enSpeedFwd = enStages.find((s) => s.id === 'speed-forward');
    expect(zhSpeedFwd?.targetNums).toContain('99');
    expect(enSpeedFwd?.targetNums).not.toContain('99');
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

  it('resolves default daily quest track across all completion combinations and primaryTrack settings', () => {
    expect(getDailyQuestTrackOrder('zh')).toEqual(['zh', 'en', 'both']);
    expect(getDailyQuestTrackOrder('en')).toEqual(['en', 'zh', 'both']);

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
    const newStage = stages.find((s) => s.id === 'flashcard-new');
    expect(newStage?.questionCount).toBe(5);
    expect(newStage?.isNewLearning).toBe(true);

    // Confusion-pair discrimination stage is automatically generated with preserveOrder: true
    const confusionStage = stages.find((s) => s.id === 'speed-confusion');
    expect(confusionStage).toBeDefined();
    expect(confusionStage?.preserveOrder).toBe(true);
    expect((confusionStage?.targetNums ?? []).length).toBeGreaterThanOrEqual(6);
  });
});
