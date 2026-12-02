import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CARD_TAP_THRESHOLDS,
  evaluateCardTap,
  isExcludedCardTapTarget,
  resolveBackTapZone,
  type CardTapEvaluationInput,
} from './useCardTapZones';

function makeMockElement(matchedSelectors: string[]): EventTarget {
  return {
    closest(selector: string) {
      return matchedSelectors.some((s) => selector.includes(s)) ? {} : null;
    },
  } as unknown as EventTarget;
}

function makeBaseInput(overrides: Partial<CardTapEvaluationInput> = {}): CardTapEvaluationInput {
  return {
    enabled: true,
    revealed: true,
    nowMs: 1000,
    revealedAtMs: 500,
    lastWindowFocusAtMs: 0,
    windowCurrentlyFocused: true,
    clientX: 100,
    clientY: 200,
    rect: { left: 0, width: 400 },
    target: makeMockElement([]),
    modifierHeld: false,
    pointerDown: {
      pointerId: 1,
      x: 100,
      y: 200,
      revealedAtDown: true,
      movedTooFar: false,
      blockedByFocus: false,
      nonPrimaryButton: false,
    },
    ...overrides,
  };
}

describe('resolveBackTapZone', () => {
  const rect = { left: 100, width: 400 }; // 0% = 100, 45% = 280, 50% = 300, 55% = 320, 100% = 500

  it('splits card into 45% fail / 10% deadzone / 45% pass by default', () => {
    expect(resolveBackTapZone(100, rect)).toBe('fail');
    expect(resolveBackTapZone(279.9, rect)).toBe('fail');
    expect(resolveBackTapZone(280, rect)).toBe('deadzone');
    expect(resolveBackTapZone(300, rect)).toBe('deadzone');
    expect(resolveBackTapZone(320, rect)).toBe('deadzone');
    expect(resolveBackTapZone(320.1, rect)).toBe('pass');
    expect(resolveBackTapZone(500, rect)).toBe('pass');
  });

  it('returns deadzone safely when rect width is 0 or invalid', () => {
    expect(resolveBackTapZone(50, { left: 0, width: 0 })).toBe('deadzone');
    expect(resolveBackTapZone(50, { left: 0, width: -10 })).toBe('deadzone');
    expect(resolveBackTapZone(50, { left: 0, width: Number.NaN })).toBe('deadzone');
  });
});

describe('isExcludedCardTapTarget', () => {
  it('excludes interactive buttons on both front and back', () => {
    const btnTarget = makeMockElement(['button']);
    expect(isExcludedCardTapTarget(btnTarget, false)).toBe(true);
    expect(isExcludedCardTapTarget(btnTarget, true)).toBe(true);
  });

  it('excludes data-no-back-tap ONLY on back face, allowing front taps to flip', () => {
    const topBarTarget = makeMockElement(['[data-no-back-tap="true"]']);
    expect(isExcludedCardTapTarget(topBarTarget, false)).toBe(false);
    expect(isExcludedCardTapTarget(topBarTarget, true)).toBe(true);
  });

  it('falls back to parentElement when target is a text-like node without closest', () => {
    const textLikeTarget = {
      parentElement: {
        closest: (selector: string) => (selector.includes('button') ? {} : null),
      },
    } as unknown as EventTarget;
    expect(isExcludedCardTapTarget(textLikeTarget, false)).toBe(true);
  });
});

describe('evaluateCardTap', () => {
  it('reveals when tapping anywhere on front face (left, center, or right)', () => {
    for (const x of [10, 200, 390]) {
      const action = evaluateCardTap(
        makeBaseInput({
          revealed: false,
          revealedAtMs: 0,
          clientX: x,
          pointerDown: {
            pointerId: 1,
            x,
            y: 200,
            revealedAtDown: false,
            movedTooFar: false,
            blockedByFocus: false,
            nonPrimaryButton: false,
          },
        })
      );
      expect(action).toBe('reveal');
    }
  });

  it('judges fail on left 45%, none in center 10%, pass on right 45% of back face', () => {
    expect(
      evaluateCardTap(
        makeBaseInput({
          clientX: 170,
          pointerDown: {
            pointerId: 1,
            x: 170,
            y: 200,
            revealedAtDown: true,
            movedTooFar: false,
            blockedByFocus: false,
            nonPrimaryButton: false,
          },
        })
      )
    ).toBe('fail');

    expect(
      evaluateCardTap(
        makeBaseInput({
          clientX: 200,
          pointerDown: {
            pointerId: 1,
            x: 200,
            y: 200,
            revealedAtDown: true,
            movedTooFar: false,
            blockedByFocus: false,
            nonPrimaryButton: false,
          },
        })
      )
    ).toBe('none');

    expect(
      evaluateCardTap(
        makeBaseInput({
          clientX: 230,
          pointerDown: {
            pointerId: 1,
            x: 230,
            y: 200,
            revealedAtDown: true,
            movedTooFar: false,
            blockedByFocus: false,
            nonPrimaryButton: false,
          },
        })
      )
    ).toBe('pass');
  });

  it('enforces 180ms post-flip cooldown on back face', () => {
    const cooldown = DEFAULT_CARD_TAP_THRESHOLDS.revealCooldownMs;
    expect(
      evaluateCardTap(
        makeBaseInput({
          revealedAtMs: 1000,
          nowMs: 1000 + cooldown - 1,
        })
      )
    ).toBe('none');

    expect(
      evaluateCardTap(
        makeBaseInput({
          revealedAtMs: 1000,
          nowMs: 1000 + cooldown,
        })
      )
    ).toBe('fail');
  });

  it('ignores scrolls/drags exceeding maxMovePx', () => {
    // Flagged during pointermove
    expect(
      evaluateCardTap(
        makeBaseInput({
          pointerDown: {
            pointerId: 1,
            x: 100,
            y: 200,
            revealedAtDown: true,
            movedTooFar: true,
            blockedByFocus: false,
            nonPrimaryButton: false,
          },
        })
      )
    ).toBe('none');

    // Or release distance > 10px
    expect(
      evaluateCardTap(
        makeBaseInput({
          clientX: 100,
          clientY: 215,
        })
      )
    ).toBe('none');
  });

  it('blocks Mac unfocused-window refocus clicks', () => {
    expect(
      evaluateCardTap(
        makeBaseInput({
          windowCurrentlyFocused: false,
        })
      )
    ).toBe('none');

    expect(
      evaluateCardTap(
        makeBaseInput({
          nowMs: 1100,
          lastWindowFocusAtMs: 950, // 150ms ago (< 250ms guard)
        })
      )
    ).toBe('none');

    expect(
      evaluateCardTap(
        makeBaseInput({
          nowMs: 1300,
          lastWindowFocusAtMs: 950, // 350ms ago (>= 250ms guard)
        })
      )
    ).toBe('fail');

    expect(
      evaluateCardTap(
        makeBaseInput({
          pointerDown: {
            pointerId: 1,
            x: 100,
            y: 200,
            revealedAtDown: true,
            movedTooFar: false,
            blockedByFocus: true,
            nonPrimaryButton: false,
          },
        })
      )
    ).toBe('none');
  });

  it('ignores clicks started before reveal, modifier clicks, and non-primary mouse buttons', () => {
    expect(
      evaluateCardTap(
        makeBaseInput({
          revealed: true,
          pointerDown: {
            pointerId: 1,
            x: 100,
            y: 200,
            revealedAtDown: false,
            movedTooFar: false,
            blockedByFocus: false,
            nonPrimaryButton: false,
          },
        })
      )
    ).toBe('none');

    expect(evaluateCardTap(makeBaseInput({ modifierHeld: true }))).toBe('none');

    expect(
      evaluateCardTap(
        makeBaseInput({
          pointerDown: {
            pointerId: 1,
            x: 100,
            y: 200,
            revealedAtDown: true,
            movedTooFar: false,
            blockedByFocus: false,
            nonPrimaryButton: true,
          },
        })
      )
    ).toBe('none');
  });
});
