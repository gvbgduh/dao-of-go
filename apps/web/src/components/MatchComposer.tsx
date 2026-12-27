import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { PendingTurnStage } from '../hooks/useGameController';

export interface MatchComposerActionHandlers {
  readonly onPointerDown: () => void;
  readonly onPointerRelease: () => void;
}

export interface MatchComposerProps {
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly isScoring: boolean;
  readonly hidePlaceButton?: boolean;
  readonly actionHandlersRef?: { current: MatchComposerActionHandlers | null };
  readonly canAsk: boolean;
  readonly askTitle: string;
  readonly canPlace: boolean;
  readonly placeLabel: string;
  readonly pendingStage: PendingTurnStage;
  readonly keyboardInset: number;
  readonly onAsk: () => void;
  readonly onPlace: () => void;
}

const MAX_HEIGHT_CAP = 156;
const MIN_EXPANDED_CAP = 88;
const MIN_HEIGHT = 44;

function isFineDesktopPointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: fine)').matches && !window.matchMedia('(pointer: coarse)').matches;
}

function isTouchLikeDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
}

export const MatchComposer = memo(function MatchComposer(props: MatchComposerProps) {
  const {
    value,
    onChange,
    placeholder,
    ariaLabel,
    isScoring,
    hidePlaceButton = false,
    actionHandlersRef,
    canAsk,
    askTitle,
    canPlace,
    placeLabel,
    pendingStage,
    keyboardInset,
    onAsk,
    onPlace,
  } = props;

  const fieldRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hintId = useId();
  const [focused, setFocused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [doneLatched, setDoneLatched] = useState(false);
  const [isTouch, setIsTouch] = useState(isTouchLikeDevice);
  const focusedRef = useRef(false);
  const justFocusedFromBlurRef = useRef(false);
  const userSelectingRef = useRef(false);
  const pendingEndRestoreRafRef = useRef<number | null>(null);
  const caretWindowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurCollapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionPointerDownRef = useRef(false);
  const windowReleaseCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const coarse = window.matchMedia('(pointer: coarse)');
    const sync = () => setIsTouch(coarse.matches || navigator.maxTouchPoints > 0);
    coarse.addEventListener('change', sync);
    return () => coarse.removeEventListener('change', sync);
  }, []);

  const cancelPendingCaretRestore = useCallback(() => {
    if (pendingEndRestoreRafRef.current !== null) {
      cancelAnimationFrame(pendingEndRestoreRafRef.current);
      pendingEndRestoreRafRef.current = null;
    }
  }, []);

  const disarmCaretRestore = useCallback(() => {
    justFocusedFromBlurRef.current = false;
    if (caretWindowTimerRef.current !== null) {
      clearTimeout(caretWindowTimerRef.current);
      caretWindowTimerRef.current = null;
    }
    cancelPendingCaretRestore();
  }, [cancelPendingCaretRestore]);

  const cancelBlurCollapse = useCallback(() => {
    if (blurCollapseTimerRef.current !== null) {
      clearTimeout(blurCollapseTimerRef.current);
      blurCollapseTimerRef.current = null;
    }
  }, []);

  const clearActionReleaseListeners = useCallback(() => {
    windowReleaseCleanupRef.current?.();
    windowReleaseCleanupRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      disarmCaretRestore();
      cancelBlurCollapse();
      clearActionReleaseListeners();
    };
  }, [disarmCaretRestore, cancelBlurCollapse, clearActionReleaseListeners]);

  const showDoneButton = doneLatched || (focused && (isTouch || keyboardInset > 0));
  const enterSends = !isTouch && isFineDesktopPointer();
  // Focus-driven only: neither scrollHeight, width, draft length, nor newlines toggle data-expanded.
  const layoutExpanded = expanded || focused || doneLatched;
  const showDraftPreview = !layoutExpanded && value.length > 0;

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!layoutExpanded || value.length === 0) {
      el.style.height = `${MIN_HEIGHT}px`;
      el.scrollTop = 0;
      return;
    }
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const dynamicMax = Math.min(
      MAX_HEIGHT_CAP,
      Math.max(MIN_EXPANDED_CAP, Math.floor(viewportHeight * 0.32)),
    );
    const style = window.getComputedStyle(el);
    const borderY = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    el.style.height = 'auto';
    const measured = el.scrollHeight + borderY;
    el.style.height = `${Math.min(dynamicMax, Math.max(MIN_HEIGHT, measured))}px`;
  }, [layoutExpanded, value]);

  const restoreCaretToEnd = useCallback(() => {
    const active = textareaRef.current;
    if (!active || document.activeElement !== active) return;
    if (!focusedRef.current || userSelectingRef.current) return;
    const end = active.value.length;
    try {
      active.setSelectionRange(end, end);
    } catch {
      // Ignore selection errors on unsupported inputs.
    }
    active.scrollTop = active.scrollHeight;
  }, []);

  const scheduleCaretRestore = useCallback(() => {
    cancelPendingCaretRestore();
    pendingEndRestoreRafRef.current = requestAnimationFrame(() => {
      pendingEndRestoreRafRef.current = null;
      if (justFocusedFromBlurRef.current) restoreCaretToEnd();
    });
  }, [cancelPendingCaretRestore, restoreCaretToEnd]);

  useLayoutEffect(() => {
    resizeTextarea();
    if (focused && justFocusedFromBlurRef.current) {
      restoreCaretToEnd();
    }
  }, [focused, keyboardInset, resizeTextarea, restoreCaretToEnd]);

  useEffect(() => {
    if (!focused && !actionPointerDownRef.current && value.length === 0 && (expanded || doneLatched)) {
      setExpanded(false);
      setDoneLatched(false);
    }
  }, [focused, value.length, expanded, doneLatched]);

  useEffect(() => {
    const field = fieldRef.current;
    if (!field || typeof ResizeObserver === 'undefined') return;
    let lastWidth = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (field.clientWidth !== lastWidth) {
        lastWidth = field.clientWidth;
        resizeTextarea();
      }
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [resizeTextarea]);

  const scheduleBlurCollapse = useCallback((delayMs: number) => {
    cancelBlurCollapse();
    blurCollapseTimerRef.current = setTimeout(() => {
      blurCollapseTimerRef.current = null;
      if (!focusedRef.current && !actionPointerDownRef.current) {
        setExpanded(false);
        setDoneLatched(false);
      }
    }, delayMs);
  }, [cancelBlurCollapse]);

  const handleActionPointerRelease = useCallback(() => {
    clearActionReleaseListeners();
    if (!actionPointerDownRef.current) return;
    actionPointerDownRef.current = false;
    if (!focusedRef.current) scheduleBlurCollapse(180);
  }, [clearActionReleaseListeners, scheduleBlurCollapse]);

  const handleActionPointerDown = useCallback(() => {
    actionPointerDownRef.current = true;
    cancelBlurCollapse();
    clearActionReleaseListeners();
    const onWindowRelease = () => handleActionPointerRelease();
    window.addEventListener('pointerup', onWindowRelease, true);
    window.addEventListener('pointercancel', onWindowRelease, true);
    windowReleaseCleanupRef.current = () => {
      window.removeEventListener('pointerup', onWindowRelease, true);
      window.removeEventListener('pointercancel', onWindowRelease, true);
    };
  }, [cancelBlurCollapse, clearActionReleaseListeners, handleActionPointerRelease]);

  useLayoutEffect(() => {
    if (!actionHandlersRef) return;
    actionHandlersRef.current = {
      onPointerDown: handleActionPointerDown,
      onPointerRelease: handleActionPointerRelease,
    };
    return () => {
      actionHandlersRef.current = null;
    };
  }, [actionHandlersRef, handleActionPointerDown, handleActionPointerRelease]);

  const handleFocus = () => {
    cancelBlurCollapse();
    const wasFocused = focusedRef.current;
    focusedRef.current = true;
    setFocused(true);
    setExpanded(true);
    if (isTouch || keyboardInset > 0) setDoneLatched(true);
    const el = textareaRef.current;
    if (!wasFocused && el && el.value.length > 0) {
      userSelectingRef.current = false;
      justFocusedFromBlurRef.current = true;
      if (caretWindowTimerRef.current !== null) clearTimeout(caretWindowTimerRef.current);
      caretWindowTimerRef.current = setTimeout(() => {
        caretWindowTimerRef.current = null;
        justFocusedFromBlurRef.current = false;
      }, 280);
      scheduleCaretRestore();
    }
  };

  const handleBlur = () => {
    focusedRef.current = false;
    userSelectingRef.current = false;
    disarmCaretRestore();
    setFocused(false);
    // While an action button is held down, keep layout pinned until pointer release.
    if (actionPointerDownRef.current) return;
    // Defer collapse briefly so a button click starting during Safari keyboard dismissal stays stationary.
    scheduleBlurCollapse(180);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.blur();
      return;
    }
    if (event.key !== 'Enter') return;
    const cmdOrCtrl = event.metaKey || event.ctrlKey;
    if (cmdOrCtrl) {
      event.preventDefault();
      if (canAsk) onAsk();
      return;
    }
    if (enterSends && !event.shiftKey) {
      event.preventDefault();
      if (canAsk) onAsk();
    }
  };

  const buttonClass =
    'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-2.5 sm:px-3 text-xs sm:text-sm hover:border-[var(--border-strong)] disabled:opacity-45';

  return (
    <div className="match-composer" data-expanded={layoutExpanded ? 'true' : 'false'}>
      <div
        ref={fieldRef}
        className="match-composer-field"
        data-preview={showDraftPreview ? 'true' : 'false'}
      >
        <textarea
          ref={textareaRef}
          rows={1}
          aria-label={ariaLabel}
          aria-describedby={hintId}
          placeholder={placeholder}
          value={value}
          enterKeyHint="enter"
          onChange={(event) => {
            disarmCaretRestore();
            userSelectingRef.current = false;
            onChange(event.target.value);
          }}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={(event) => {
            disarmCaretRestore();
            handleKeyDown(event);
          }}
          onPointerDown={() => {
            if (focusedRef.current) {
              disarmCaretRestore();
              userSelectingRef.current = true;
            }
          }}
          onPointerUp={() => {
            if (justFocusedFromBlurRef.current) {
              scheduleCaretRestore();
            }
          }}
          onClick={() => {
            if (justFocusedFromBlurRef.current) {
              restoreCaretToEnd();
              scheduleCaretRestore();
            }
          }}
          onSelect={() => {
            const el = textareaRef.current;
            if (el && el.selectionStart !== el.selectionEnd && !justFocusedFromBlurRef.current) {
              userSelectingRef.current = true;
              disarmCaretRestore();
            }
          }}
        />
        {showDraftPreview && (
          <span className="match-composer-preview" aria-hidden="true">
            {value.replace(/\s+/g, ' ').trim() || 'Draft'}
          </span>
        )}
        <span id={hintId} className="sr-only">
          {enterSends
            ? 'Press Enter to ask, Shift plus Enter for a new line, Escape to leave the box. Enter never places a stone.'
            : 'Use Return for a new line, or Command/Control plus Enter or the Ask button to send. Enter never places a stone.'}
        </span>
      </div>
      <div
        className="match-composer-actions"
        onPointerDown={handleActionPointerDown}
        onPointerUp={handleActionPointerRelease}
        onPointerCancel={handleActionPointerRelease}
      >
        {showDoneButton && (
          <button
            type="button"
            className={buttonClass}
            aria-label="Hide keyboard"
            title="Hide keyboard to inspect board"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              clearActionReleaseListeners();
              actionPointerDownRef.current = false;
              cancelBlurCollapse();
              focusedRef.current = false;
              setFocused(false);
              setExpanded(false);
              setDoneLatched(false);
              textareaRef.current?.blur();
            }}
          >
            Done
          </button>
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={!canAsk}
          title={askTitle}
          onClick={onAsk}
        >
          {pendingStage === 'asking' ? 'Asking…' : 'Ask'}
        </button>
        {!isScoring && !hidePlaceButton && (
          <button
            type="button"
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-[var(--accent-azure)] bg-[var(--accent-azure)] px-3 text-sm font-semibold text-[var(--accent-azure-ink)] hover:brightness-110 disabled:opacity-45"
            disabled={!canPlace}
            title="Place the selected stone (and send any typed note together)"
            onClick={onPlace}
          >
            {pendingStage === 'submitting' ? 'Placing…' : placeLabel}
          </button>
        )}
      </div>
    </div>
  );
});
