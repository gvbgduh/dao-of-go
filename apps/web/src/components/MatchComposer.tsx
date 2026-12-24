import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { PendingTurnStage } from '../hooks/useGameController';

export interface MatchComposerProps {
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly isScoring: boolean;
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
const RESTING_MULTILINE_CAP = 88;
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
    canAsk,
    askTitle,
    canPlace,
    placeLabel,
    pendingStage,
    keyboardInset,
    onAsk,
    onPlace,
  } = props;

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
  const blurCollapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionPointerDownRef = useRef(false);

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

  const cancelBlurCollapse = useCallback(() => {
    if (blurCollapseTimerRef.current !== null) {
      clearTimeout(blurCollapseTimerRef.current);
      blurCollapseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingCaretRestore();
      cancelBlurCollapse();
    };
  }, [cancelPendingCaretRestore, cancelBlurCollapse]);

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const dynamicMax = Math.min(MAX_HEIGHT_CAP, Math.max(RESTING_MULTILINE_CAP, Math.floor(viewportHeight * 0.32)));
    const activeCap = expanded || focusedRef.current ? dynamicMax : RESTING_MULTILINE_CAP;
    const style = window.getComputedStyle(el);
    const borderY = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    if (value.length === 0) {
      el.style.height = `${MIN_HEIGHT}px`;
      return;
    }
    el.style.height = 'auto';
    const measured = el.scrollHeight + borderY;
    const nextHeight = Math.min(activeCap, Math.max(MIN_HEIGHT, measured));
    el.style.height = `${nextHeight}px`;
  }, [expanded, value]);

  useLayoutEffect(() => {
    resizeTextarea();
  }, [value, expanded, focused, keyboardInset, resizeTextarea]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        resizeTextarea();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [resizeTextarea]);

  const showDoneButton = doneLatched || (focused && (isTouch || keyboardInset > 0));
  const enterSends = !isTouch && isFineDesktopPointer();
  // Use content length/newlines (not width-dependent scrollHeight) so narrow mobile wrap never oscillates.
  const hasLongOrMultilineDraft = value.includes('\n') || value.length >= 24;
  const layoutExpanded = expanded || hasLongOrMultilineDraft || showDoneButton;

  const restoreCaretToEnd = useCallback(() => {
    const active = textareaRef.current;
    if (!active || document.activeElement !== active) return;
    if (userSelectingRef.current) return;
    if (active.selectionStart !== active.selectionEnd) return;
    const end = active.value.length;
    try {
      active.setSelectionRange(end, end);
    } catch {
      // Ignore selection errors on unsupported inputs.
    }
    active.scrollTop = active.scrollHeight;
  }, []);

  const scheduleBlurCollapse = useCallback((delayMs: number) => {
    cancelBlurCollapse();
    blurCollapseTimerRef.current = setTimeout(() => {
      blurCollapseTimerRef.current = null;
      if (!focusedRef.current) {
        setExpanded(false);
        setDoneLatched(false);
      }
    }, delayMs);
  }, [cancelBlurCollapse]);

  const handleFocus = () => {
    cancelBlurCollapse();
    const wasFocused = focusedRef.current;
    focusedRef.current = true;
    setFocused(true);
    setExpanded(true);
    if (isTouch || keyboardInset > 0) setDoneLatched(true);
    const el = textareaRef.current;
    if (!wasFocused && el && el.value.length > 0) {
      justFocusedFromBlurRef.current = true;
      cancelPendingCaretRestore();
      pendingEndRestoreRafRef.current = requestAnimationFrame(() => {
        pendingEndRestoreRafRef.current = null;
        if (!focusedRef.current) return;
        restoreCaretToEnd();
      });
    }
  };

  const handleBlur = () => {
    focusedRef.current = false;
    justFocusedFromBlurRef.current = false;
    userSelectingRef.current = false;
    cancelPendingCaretRestore();
    setFocused(false);
    if (actionPointerDownRef.current) {
      scheduleBlurCollapse(260);
      return;
    }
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
      <div className="match-composer-field">
        <textarea
          ref={textareaRef}
          rows={1}
          aria-label={ariaLabel}
          aria-describedby={hintId}
          placeholder={placeholder}
          value={value}
          enterKeyHint="enter"
          onChange={(event) => {
            justFocusedFromBlurRef.current = false;
            cancelPendingCaretRestore();
            userSelectingRef.current = false;
            onChange(event.target.value);
          }}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={(event) => {
            justFocusedFromBlurRef.current = false;
            handleKeyDown(event);
          }}
          onPointerDown={() => {
            if (focusedRef.current && !justFocusedFromBlurRef.current) {
              userSelectingRef.current = true;
              cancelPendingCaretRestore();
            }
          }}
          onPointerUp={() => {
            if (justFocusedFromBlurRef.current) {
              cancelPendingCaretRestore();
              requestAnimationFrame(() => restoreCaretToEnd());
            }
          }}
          onClick={() => {
            if (justFocusedFromBlurRef.current) {
              justFocusedFromBlurRef.current = false;
              cancelPendingCaretRestore();
              restoreCaretToEnd();
            }
          }}
          onSelect={() => {
            const el = textareaRef.current;
            if (el && el.selectionStart !== el.selectionEnd) {
              justFocusedFromBlurRef.current = false;
              userSelectingRef.current = true;
              cancelPendingCaretRestore();
            }
          }}
        />
        <span id={hintId} className="sr-only">
          {enterSends
            ? 'Press Enter to ask, Shift plus Enter for a new line, Escape to leave the box. Enter never places a stone.'
            : 'Use Return for a new line, or Command/Control plus Enter or the Ask button to send. Enter never places a stone.'}
        </span>
      </div>
      <div
        className="match-composer-actions"
        onPointerDown={() => {
          actionPointerDownRef.current = true;
          cancelBlurCollapse();
        }}
        onPointerUp={() => {
          actionPointerDownRef.current = false;
          if (!focusedRef.current) scheduleBlurCollapse(160);
        }}
        onPointerCancel={() => {
          actionPointerDownRef.current = false;
          if (!focusedRef.current) scheduleBlurCollapse(160);
        }}
      >
        {showDoneButton && (
          <button
            type="button"
            className={buttonClass}
            aria-label="Hide keyboard"
            title="Hide keyboard to inspect board"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => textareaRef.current?.blur()}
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
        {!isScoring && (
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
