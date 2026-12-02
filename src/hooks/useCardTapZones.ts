import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type React from 'react';

export type BackTapZone = 'fail' | 'deadzone' | 'pass';

export interface CardTapThresholds {
  /** Fraction of card width in the center that acts as an invisible deadzone (default 0.1 = 10%) */
  centerDeadzoneRatio: number;
  /** Minimum ms after flipping to back before back-side tap can judge (default 180ms) */
  revealCooldownMs: number;
  /** Maximum pointer travel in px before treating gesture as scroll/drag instead of tap (default 10px) */
  maxMovePx: number;
  /** Ms after window regains focus during which a card tap is ignored as a refocus click (default 250ms) */
  refocusGuardMs: number;
}

export const DEFAULT_CARD_TAP_THRESHOLDS: CardTapThresholds = {
  centerDeadzoneRatio: 0.1,
  revealCooldownMs: 180,
  maxMovePx: 10,
  refocusGuardMs: 250,
};

const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, [role="button"], [data-no-card-tap="true"]';
const BACK_SAFE_SELECTOR = '[data-no-back-tap="true"]';

/**
 * Resolves which horizontal zone of a revealed card was tapped.
 * Default 10% deadzone yields:
 * - Left 45%  (ratio < 0.45)  -> 'fail' (✗)
 * - Center 10% (0.45..0.55)   -> 'deadzone' (no-op)
 * - Right 45% (ratio > 0.55)  -> 'pass' (✓)
 */
export function resolveBackTapZone(
  clientX: number,
  rect: Pick<DOMRectReadOnly, 'left' | 'width'>,
  centerDeadzoneRatio = DEFAULT_CARD_TAP_THRESHOLDS.centerDeadzoneRatio
): BackTapZone {
  if (!Number.isFinite(rect.width) || rect.width <= 0) {
    return 'deadzone';
  }
  const clampedDeadzone = Math.max(0, Math.min(1, centerDeadzoneRatio));
  const halfDeadzone = clampedDeadzone / 2;
  const ratio = (clientX - rect.left) / rect.width;

  if (ratio < 0.5 - halfDeadzone) return 'fail';
  if (ratio > 0.5 + halfDeadzone) return 'pass';
  return 'deadzone';
}

interface ClosestCapableNode {
  closest?: (selector: string) => unknown;
  parentElement?: ClosestCapableNode | null;
}

/**
 * Checks whether an event target lies inside an interactive control (always ignored)
 * or a back-only protected region such as Flashcard's top utility bar (ignored when revealed).
 */
export function isExcludedCardTapTarget(
  target: EventTarget | null,
  revealed: boolean
): boolean {
  if (!target || typeof target !== 'object') return false;
  const node = target as ClosestCapableNode;
  const el = typeof node.closest === 'function' ? node : node.parentElement;
  if (!el || typeof el.closest !== 'function') return false;

  if (el.closest(INTERACTIVE_SELECTOR)) return true;
  if (revealed && el.closest(BACK_SAFE_SELECTOR)) return true;
  return false;
}

export interface PointerDownSnapshot {
  pointerId: number;
  x: number;
  y: number;
  revealedAtDown: boolean;
  movedTooFar: boolean;
  blockedByFocus: boolean;
  nonPrimaryButton: boolean;
}

export interface CardTapEvaluationInput {
  enabled: boolean;
  revealed: boolean;
  nowMs: number;
  revealedAtMs: number;
  lastWindowFocusAtMs: number;
  windowCurrentlyFocused: boolean;
  clientX: number;
  clientY: number;
  rect: Pick<DOMRectReadOnly, 'left' | 'width'>;
  target: EventTarget | null;
  modifierHeld: boolean;
  pointerDown: PointerDownSnapshot | null;
  thresholds?: Partial<CardTapThresholds>;
}

export type CardTapAction = 'none' | 'reveal' | 'fail' | 'pass';

/**
 * Pure decision function for card taps across front/back faces and all anti-misclick guards.
 */
export function evaluateCardTap(input: CardTapEvaluationInput): CardTapAction {
  if (!input.enabled) return 'none';
  if (input.modifierHeld) return 'none';

  const thresholds: CardTapThresholds = {
    ...DEFAULT_CARD_TAP_THRESHOLDS,
    ...input.thresholds,
  };

  if (isExcludedCardTapTarget(input.target, input.revealed)) {
    return 'none';
  }

  // Mac/desktop unfocused-window first-click guard
  if (!input.windowCurrentlyFocused) return 'none';
  if (
    input.lastWindowFocusAtMs > 0 &&
    input.nowMs - input.lastWindowFocusAtMs < thresholds.refocusGuardMs
  ) {
    return 'none';
  }

  if (input.pointerDown) {
    if (input.pointerDown.blockedByFocus) return 'none';
    if (input.pointerDown.nonPrimaryButton) return 'none';
    if (input.pointerDown.movedTooFar) return 'none';
    // Guard against a press that started on front face somehow completing after reveal
    if (input.pointerDown.revealedAtDown !== input.revealed) return 'none';

    const dist = Math.hypot(
      input.clientX - input.pointerDown.x,
      input.clientY - input.pointerDown.y
    );
    if (dist > thresholds.maxMovePx) return 'none';
  }

  if (!input.revealed) {
    return 'reveal';
  }

  // Back face: enforce post-flip double-tap cooldown
  if (
    input.revealedAtMs > 0 &&
    input.nowMs - input.revealedAtMs < thresholds.revealCooldownMs
  ) {
    return 'none';
  }

  const zone = resolveBackTapZone(
    input.clientX,
    input.rect,
    thresholds.centerDeadzoneRatio
  );
  if (zone === 'fail') return 'fail';
  if (zone === 'pass') return 'pass';
  return 'none';
}

export interface UseCardTapZonesOptions {
  enabled?: boolean;
  revealed: boolean;
  onReveal: () => void;
  onPass: () => void;
  onFail: () => void;
  thresholds?: Partial<CardTapThresholds>;
}

export interface CardTapZoneProps {
  onPointerDown: React.PointerEventHandler<HTMLElement>;
  onPointerMove: React.PointerEventHandler<HTMLElement>;
  onPointerCancel: React.PointerEventHandler<HTMLElement>;
  onClick: React.MouseEventHandler<HTMLElement>;
}

/**
 * Unified front/back card tap interaction for iPhone and Mac:
 * - Front: tap anywhere on card (except interactive controls) to reveal.
 * - Back: invisible left 45% = ✗ (fail), center 10% = safe deadzone, right 45% = ✓ (pass).
 * - Guards against scrolling/dragging, post-flip double-tap (180ms),
 *   interactive/back-safe controls, and Mac unfocused-window refocus clicks.
 */
export function useCardTapZones(options: UseCardTapZonesOptions): CardTapZoneProps {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const enabled = options.enabled ?? true;
  const { revealed } = options;

  const prevRevealedRef = useRef(revealed);
  const revealedAtRef = useRef<number>(revealed ? performance.now() : 0);
  const pointerDownRef = useRef<PointerDownSnapshot | null>(null);
  const windowBlurredRef = useRef(false);
  const lastWindowFocusAtRef = useRef<number>(0);

  // Stamp reveal timestamp synchronously on false -> true transition (covers button, Space, and card taps)
  useLayoutEffect(() => {
    if (!enabled) {
      pointerDownRef.current = null;
      return;
    }
    if (revealed && !prevRevealedRef.current) {
      revealedAtRef.current = performance.now();
    } else if (!revealed) {
      revealedAtRef.current = 0;
    }
    prevRevealedRef.current = revealed;
    pointerDownRef.current = null;
  }, [enabled, revealed]);

  // Track window blur/focus so clicking back into an unfocused Mac window won't trigger flip/judge
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onBlur = () => {
      windowBlurredRef.current = true;
      pointerDownRef.current = null;
    };

    const onFocus = () => {
      if (windowBlurredRef.current) {
        windowBlurredRef.current = false;
        lastWindowFocusAtRef.current = performance.now();
      }
    };

    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const onPointerDown = useCallback<React.PointerEventHandler<HTMLElement>>((e) => {
    const current = optionsRef.current;
    if ((current.enabled ?? true) === false) return;

    const now = performance.now();
    const refocusGuardMs =
      current.thresholds?.refocusGuardMs ?? DEFAULT_CARD_TAP_THRESHOLDS.refocusGuardMs;
    const docFocused =
      typeof document === 'undefined' || typeof document.hasFocus !== 'function'
        ? true
        : document.hasFocus();
    const recentlyRefocused =
      lastWindowFocusAtRef.current > 0 && now - lastWindowFocusAtRef.current < refocusGuardMs;

    pointerDownRef.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      revealedAtDown: current.revealed,
      movedTooFar: false,
      blockedByFocus: !docFocused || recentlyRefocused,
      nonPrimaryButton: e.pointerType === 'mouse' && e.button !== 0,
    };
  }, []);

  const onPointerMove = useCallback<React.PointerEventHandler<HTMLElement>>((e) => {
    const snap = pointerDownRef.current;
    if (!snap || snap.pointerId !== e.pointerId || snap.movedTooFar) return;

    const maxMovePx =
      optionsRef.current.thresholds?.maxMovePx ?? DEFAULT_CARD_TAP_THRESHOLDS.maxMovePx;
    if (Math.hypot(e.clientX - snap.x, e.clientY - snap.y) > maxMovePx) {
      snap.movedTooFar = true;
    }
  }, []);

  const onPointerCancel = useCallback<React.PointerEventHandler<HTMLElement>>(() => {
    pointerDownRef.current = null;
  }, []);

  const onClick = useCallback<React.MouseEventHandler<HTMLElement>>((e) => {
    const current = optionsRef.current;
    const snap = pointerDownRef.current;
    pointerDownRef.current = null;

    if ((current.enabled ?? true) === false) return;

    const now = performance.now();
    const docFocused =
      typeof document === 'undefined' || typeof document.hasFocus !== 'function'
        ? true
        : document.hasFocus();
    const rect = e.currentTarget.getBoundingClientRect();

    const action = evaluateCardTap({
      enabled: current.enabled ?? true,
      revealed: current.revealed,
      nowMs: now,
      revealedAtMs: revealedAtRef.current,
      lastWindowFocusAtMs: lastWindowFocusAtRef.current,
      windowCurrentlyFocused: docFocused,
      clientX: e.clientX,
      clientY: e.clientY,
      rect,
      target: e.target,
      modifierHeld: e.metaKey || e.ctrlKey || e.altKey,
      pointerDown: snap,
      thresholds: current.thresholds,
    });

    if (action === 'reveal') {
      // Stamp immediately so even same-tick double clicks are protected
      revealedAtRef.current = now;
      current.onReveal();
    } else if (action === 'fail') {
      current.onFail();
    } else if (action === 'pass') {
      current.onPass();
    }
  }, []);

  return useMemo(
    () => ({
      onPointerDown,
      onPointerMove,
      onPointerCancel,
      onClick,
    }),
    [onClick, onPointerCancel, onPointerDown, onPointerMove]
  );
}
