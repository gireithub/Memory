import { useEffect, useRef } from 'react';
import { useUiStore } from '../stores/useUiStore';

export interface UseTrainingShortcutsOptions {
  enabled?: boolean;
  revealed: boolean;
  finished?: boolean;
  onReveal: () => void;
  onPass: () => void;
  onFail: () => void;
  onUndo?: () => void;
  onSpeak?: () => void;
  onEdit?: () => void;
}

function isInteractiveControlTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; getAttribute?: (name: string) => string | null };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'BUTTON' || tag === 'A') return true;
  if (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'button') return true;
  return false;
}
function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  if (typeof HTMLInputElement !== 'undefined' && target instanceof HTMLInputElement) return true;
  if (typeof HTMLTextAreaElement !== 'undefined' && target instanceof HTMLTextAreaElement) {
    return true;
  }
  if (typeof HTMLSelectElement !== 'undefined' && target instanceof HTMLSelectElement) return true;
  const el = target as { isContentEditable?: boolean; tagName?: string };
  if (el.isContentEditable) return true;
  if (
    typeof el.tagName === 'string' &&
    (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
  ) {
    return true;
  }
  return false;
}

/**
 * Shared modal-aware desktop keyboard shortcut hook for training views
 * (Flashcard, SpeedDrill, Warmup, DigitPractice).
 * Automatically suppresses shortcuts when `editingPegNum !== null`, during IME composition,
 * when modifier keys are held, or when focus is inside an editable form control.
 */
export function useTrainingShortcuts(options: UseTrainingShortcutsOptions): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const enabled = options.enabled ?? true;
  const finished = options.finished ?? false;

  useEffect(() => {
    if (!enabled || finished) return;
    if (typeof window === 'undefined') return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const current = optionsRef.current;
      if ((current.enabled ?? true) === false || current.finished) return;
      if (useUiStore.getState().editingPegNum !== null) return;
      if (isEditableEventTarget(e.target)) return;

      const isZKey = e.key === 'z' || e.key === 'Z' || e.code === 'KeyZ';
      if (isZKey && !e.altKey && !e.shiftKey && current.onUndo) {
        // Supports both bare `Z` and `⌘Z` / `Ctrl+Z`
        e.preventDefault();
        if (e.repeat) return;
        current.onUndo();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const isSpace = e.code === 'Space' || e.key === ' ';
      if (isSpace) {
        if (isInteractiveControlTarget(e.target)) return;
        e.preventDefault();
        if (e.repeat) return;
        if (!current.revealed) {
          current.onReveal();
        } else {
          current.onPass();
        }
        return;
      }

      if (e.repeat) return;

      if (current.revealed) {
        const isFail =
          e.key === '1' ||
          e.code === 'Digit1' ||
          e.code === 'Numpad1' ||
          e.key === 'ArrowLeft' ||
          e.code === 'ArrowLeft' ||
          e.key === 'x' ||
          e.key === 'X' ||
          e.code === 'KeyX';
        if (isFail) {
          e.preventDefault();
          current.onFail();
          return;
        }

        const isPass =
          e.key === '2' ||
          e.code === 'Digit2' ||
          e.code === 'Numpad2' ||
          e.key === 'ArrowRight' ||
          e.code === 'ArrowRight';
        if (isPass) {
          e.preventDefault();
          current.onPass();
          return;
        }
      }

      if ((e.key === 'r' || e.key === 'R' || e.code === 'KeyR') && current.onSpeak) {
        e.preventDefault();
        current.onSpeak();
        return;
      }

      if ((e.key === 'n' || e.key === 'N' || e.code === 'KeyN') && current.onEdit) {
        e.preventDefault();
        current.onEdit();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, finished]);
}
