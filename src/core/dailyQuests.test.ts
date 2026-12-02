import { describe, expect, it } from 'vitest';
import { createEmptyCard } from 'ts-fsrs';
import {
  computeQuestStars,
  generateDailyQuests,
  makeDailyQuestKey,
} from './dailyQuests';
import { makeCardKey } from './fsrsEngine';
import { getPegGroup } from './pegParser';
import { createDefaultSettings } from './storage';
import type { CardKey, DailyQuestCompletion, MergedPeg, StoredCardState } from '../types/peg';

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
});
