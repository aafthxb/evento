"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
  type TransitionEvent,
} from "react";

const DRAWER_EXIT_FALLBACK_MS = 340;
const SWIPE_ALREADY_DISMISSED_FALLBACK_MS = 160;
const SWIPE_CLOSE_THRESHOLD_PX = 110;
const SWIPE_CLOSE_VELOCITY_PX_PER_MS = 0.55;
const SWIPE_FLICK_MIN_PX = 36;
const DRAG_ACTIVATION_SLOP_PX = 4;
const SNAP_BACK_CLEANUP_MS = 260;

type SheetPhase = "closed" | "entering" | "open" | "closing";

interface DragSample {
  y: number;
  t: number;
}

interface ActiveDragGesture {
  active: boolean;
  source: "header" | "body";
  mode: "pending" | "drag" | "scroll";
  startX: number;
  startY: number;
  deltaY: number;
  samples: DragSample[];
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function isMobileSheetViewport(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(max-width: 767px)").matches;
}

function isInteractiveDragTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "button, a, input, select, textarea, label, [role='button'], [data-no-sheet-drag]"
    )
  );
}

export interface UseBottomSheetOptions {
  open: boolean;
  onClose: () => void;
  suspendClose?: boolean;
  /** Return true to handle Escape internally without closing the sheet. */
  onEscape?: () => boolean | void;
  /** Called after the exit animation finishes and drag/focus state has been reset. */
  onAfterClose?: () => void;
}

export interface UseBottomSheetResult<TPanel extends HTMLElement = HTMLDivElement> {
  mounted: boolean;
  shouldRender: boolean;
  isShown: boolean;
  isClosing: boolean;
  panelRef: RefObject<TPanel | null>;
  backdropRef: RefObject<HTMLDivElement | null>;
  dragHandleRef: RefObject<HTMLDivElement | null>;
  dragHeaderRef: RefObject<HTMLDivElement | null>;
  scrollBodyRef: RefObject<HTMLDivElement | null>;
  handlePanelTransitionEnd: (e: TransitionEvent<HTMLElement>) => void;
  handleBackdropClick: () => void;
}

export function useBottomSheet<TPanel extends HTMLElement = HTMLDivElement>({
  open,
  onClose,
  suspendClose = false,
  onEscape,
  onAfterClose,
}: UseBottomSheetOptions): UseBottomSheetResult<TPanel> {
  const [mounted, setMounted] = useState(false);
  const [phase, setPhase] = useState<SheetPhase>("closed");
  const [prevOpen, setPrevOpen] = useState(false);

  // Sync phase during render so shouldRender never dips to false when `open` flips true -> false.
  if (mounted && open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setPhase(prefersReducedMotion() ? "open" : "entering");
    } else if (phase !== "closed") {
      setPhase("closing");
    }
  }

  const panelRef = useRef<TPanel | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dragHandleRef = useRef<HTMLDivElement | null>(null);
  const dragHeaderRef = useRef<HTMLDivElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const enterRafRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingDragYRef = useRef<number | null>(null);
  const isClosingRef = useRef(false);
  const swipeClosingRef = useRef(false);
  const swipeAlreadyPastPanelRef = useRef(false);
  const hasEnteredRef = useRef(false);
  const dragGestureRef = useRef<ActiveDragGesture | null>(null);

  const openRef = useRef(open);
  const suspendCloseRef = useRef(suspendClose);
  const onCloseRef = useRef(onClose);
  const onEscapeRef = useRef(onEscape);
  const onAfterCloseRef = useRef(onAfterClose);
  openRef.current = open;
  suspendCloseRef.current = suspendClose;
  onCloseRef.current = onClose;
  onEscapeRef.current = onEscape;
  onAfterCloseRef.current = onAfterClose;

  isClosingRef.current = phase === "closing" || swipeClosingRef.current;

  const cancelEnterFrame = useCallback(() => {
    if (enterRafRef.current !== null) {
      window.cancelAnimationFrame(enterRafRef.current);
      enterRafRef.current = null;
    }
  }, []);

  const cancelDragFrame = useCallback(() => {
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    pendingDragYRef.current = null;
  }, []);

  const clearExitTimer = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  const clearSnapTimer = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  }, []);

  const clearDragStyles = useCallback(() => {
    clearSnapTimer();
    cancelDragFrame();
    dragGestureRef.current = null;
    if (panelRef.current) {
      panelRef.current.style.transition = "";
      panelRef.current.style.transform = "";
    }
    if (backdropRef.current) {
      backdropRef.current.style.transition = "";
      backdropRef.current.style.opacity = "";
    }
  }, [clearSnapTimer, cancelDragFrame]);

  const finishClose = useCallback(() => {
    clearExitTimer();
    cancelEnterFrame();
    clearDragStyles();

    const returnFocusEl = previousFocusRef.current;
    const shouldRestoreFocus =
      returnFocusEl &&
      returnFocusEl.isConnected &&
      (!document.activeElement ||
        document.activeElement === document.body ||
        Boolean(panelRef.current?.contains(document.activeElement)));

    swipeClosingRef.current = false;
    swipeAlreadyPastPanelRef.current = false;
    hasEnteredRef.current = false;
    isClosingRef.current = false;
    setPhase("closed");

    if (shouldRestoreFocus) {
      returnFocusEl.focus({ preventScroll: true });
    }
    previousFocusRef.current = null;
    onAfterCloseRef.current?.();
  }, [cancelEnterFrame, clearDragStyles, clearExitTimer]);

  useEffect(() => {
    setMounted(true);
    return () => {
      clearExitTimer();
      cancelEnterFrame();
      clearSnapTimer();
      cancelDragFrame();
    };
  }, [cancelEnterFrame, cancelDragFrame, clearExitTimer, clearSnapTimer]);

  useEffect(() => {
    if (!mounted) return;

    if (phase === "entering") {
      clearExitTimer();
      cancelEnterFrame();
      clearDragStyles();
      swipeClosingRef.current = false;
      swipeAlreadyPastPanelRef.current = false;

      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLElement &&
        !panelRef.current?.contains(activeEl)
      ) {
        previousFocusRef.current = activeEl;
      }

      if (prefersReducedMotion()) {
        setPhase("open");
        return;
      }

      // Flush initial offscreen transform so a single rAF reliably triggers the enter transition.
      void panelRef.current?.offsetHeight;
      enterRafRef.current = window.requestAnimationFrame(() => {
        enterRafRef.current = null;
        setPhase((cur) => (cur === "entering" ? "open" : cur));
      });
      return;
    }

    if (phase === "open") {
      clearExitTimer();
      cancelEnterFrame();
      if (!hasEnteredRef.current) {
        hasEnteredRef.current = true;
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLElement &&
          !previousFocusRef.current &&
          !panelRef.current?.contains(activeEl)
        ) {
          previousFocusRef.current = activeEl;
        }
        if (!panelRef.current?.contains(document.activeElement)) {
          panelRef.current?.focus({ preventScroll: true });
        }
      }
      return;
    }

    if (phase === "closing") {
      cancelEnterFrame();
      clearExitTimer();

      if (prefersReducedMotion() || !hasEnteredRef.current) {
        finishClose();
        return;
      }

      if (!swipeClosingRef.current) {
        clearDragStyles();
      }

      const fallbackMs = swipeAlreadyPastPanelRef.current
        ? SWIPE_ALREADY_DISMISSED_FALLBACK_MS
        : DRAWER_EXIT_FALLBACK_MS;

      exitTimerRef.current = window.setTimeout(() => {
        if (isClosingRef.current) {
          finishClose();
        }
      }, fallbackMs);
    }
  }, [
    mounted,
    phase,
    clearExitTimer,
    cancelEnterFrame,
    clearDragStyles,
    finishClose,
  ]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !suspendCloseRef.current) {
        if (onEscapeRef.current?.() === true) {
          return;
        }
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  const shouldLockScroll = mounted && phase !== "closed";
  useEffect(() => {
    if (!shouldLockScroll) return;

    const html = document.documentElement;
    const body = document.body;
    const lockBodyOverflow = isMobileSheetViewport();

    const prevHtmlOverflow = html.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyOverscroll = body.style.overscrollBehavior;

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overscrollBehavior = "none";

    // On mobile (< 768px), lock body overflow without position:fixed to avoid
    // full-document reflows and scrollTo jumps when the sheet closes.
    // On desktop, locking <html> alone keeps <aside class="sticky top-0"> intact.
    if (lockBodyOverflow) {
      body.style.overflow = "hidden";
    }

    const lockedContainers: Array<{
      el: HTMLElement;
      overflowY: string;
      overscrollBehaviorY: string;
    }> = [];
    const mainEl = document.querySelector("main");
    if (mainEl instanceof HTMLElement) {
      const computed = window.getComputedStyle(mainEl);
      if (
        (computed.overflowY === "auto" || computed.overflowY === "scroll") &&
        mainEl.scrollHeight > mainEl.clientHeight
      ) {
        lockedContainers.push({
          el: mainEl,
          overflowY: mainEl.style.overflowY,
          overscrollBehaviorY: mainEl.style.overscrollBehaviorY,
        });
        mainEl.style.overflowY = "hidden";
        mainEl.style.overscrollBehaviorY = "none";
      }
    }

    return () => {
      for (const item of lockedContainers) {
        item.el.style.overflowY = item.overflowY;
        item.el.style.overscrollBehaviorY = item.overscrollBehaviorY;
      }

      html.style.overflow = prevHtmlOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.overscrollBehavior = prevBodyOverscroll;
      if (lockBodyOverflow) {
        body.style.overflow = prevBodyOverflow;
      }
    };
  }, [shouldLockScroll]);

  const shouldRender = mounted && phase !== "closed";
  const isShown = phase === "open";
  const isClosing = phase === "closing";

  useEffect(() => {
    if (!shouldRender) return;
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    const handleEl = dragHandleRef.current;
    const headerEl = dragHeaderRef.current;
    const bodyEl = scrollBodyRef.current;
    if (!panel) return;

    const recordSample = (gesture: ActiveDragGesture, y: number, t: number) => {
      gesture.samples.push({ y, t });
      const cutoff = t - 140;
      while (gesture.samples.length > 2 && gesture.samples[0].t < cutoff) {
        gesture.samples.shift();
      }
    };

    const flushDragTransform = () => {
      dragRafRef.current = null;
      const y = pendingDragYRef.current;
      if (y === null) return;
      panel.style.transition = "none";
      panel.style.transform = `translate3d(0, ${y}px, 0)`;

      const currentBackdrop = backdropRef.current;
      if (currentBackdrop) {
        const progress = Math.min(1, y / 320);
        currentBackdrop.style.transition = "none";
        currentBackdrop.style.opacity = String(1 - progress * 0.65);
      }
    };

    const scheduleDragTransform = (y: number) => {
      pendingDragYRef.current = y;
      if (dragRafRef.current === null) {
        dragRafRef.current = window.requestAnimationFrame(flushDragTransform);
      }
    };

    const canStartDrag = () =>
      openRef.current &&
      !isClosingRef.current &&
      !suspendCloseRef.current &&
      isMobileSheetViewport();

    const startGesture = (e: TouchEvent, source: "header" | "body") => {
      if (!canStartDrag() || e.touches.length !== 1) return;
      if (isInteractiveDragTarget(e.target)) return;
      if (source === "body" && bodyEl && bodyEl.scrollTop > 1) return;

      clearSnapTimer();
      cancelDragFrame();
      const touch = e.touches[0];
      const now = e.timeStamp || performance.now();
      dragGestureRef.current = {
        active: true,
        source,
        mode: "pending",
        startX: touch.clientX,
        startY: touch.clientY,
        deltaY: 0,
        samples: [{ y: touch.clientY, t: now }],
      };
    };

    const snapBack = () => {
      cancelDragFrame();
      dragGestureRef.current = null;
      if (prefersReducedMotion()) {
        clearDragStyles();
        return;
      }
      const currentBackdrop = backdropRef.current;
      if (currentBackdrop) {
        currentBackdrop.style.transition =
          "opacity 200ms cubic-bezier(0.22, 1, 0.36, 1)";
        currentBackdrop.style.opacity = "1";
      }
      panel.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      panel.style.transform = "translate3d(0, 0, 0)";
      clearSnapTimer();
      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        if (!isClosingRef.current) {
          clearDragStyles();
        }
      }, SNAP_BACK_CLEANUP_MS);
    };

    const onBackdropTouchMove = (e: TouchEvent) => {
      if (isMobileSheetViewport() && e.cancelable) {
        e.preventDefault();
      }
    };

    const onHandleTouchStart = (e: TouchEvent) => startGesture(e, "header");
    const onHeaderTouchStart = (e: TouchEvent) => startGesture(e, "header");
    const onBodyTouchStart = (e: TouchEvent) => startGesture(e, "body");

    const onTouchMove = (e: TouchEvent) => {
      const gesture = dragGestureRef.current;

      // Prevent background rubber-banding on non-scrollable panel regions (e.g., sticky footer).
      if (!gesture || !gesture.active) {
        if (isMobileSheetViewport() && e.cancelable) {
          const target = e.target;
          const insideBody =
            bodyEl && target instanceof Node && bodyEl.contains(target);
          if (!insideBody) {
            const isEditableRangeOrTextarea =
              target instanceof Element &&
              Boolean(target.closest("textarea, input[type='range']"));
            if (!isEditableRangeOrTextarea) {
              e.preventDefault();
            }
          }
        }
        return;
      }

      if (e.touches.length !== 1) {
        gesture.active = false;
        if (gesture.mode === "drag" && gesture.deltaY > 0) {
          snapBack();
        } else {
          dragGestureRef.current = null;
        }
        return;
      }

      if (gesture.mode === "scroll") {
        if (
          gesture.source === "body" &&
          bodyEl &&
          bodyEl.scrollHeight <= bodyEl.clientHeight &&
          e.cancelable
        ) {
          e.preventDefault();
        }
        return;
      }

      const touch = e.touches[0];
      const rawDeltaX = touch.clientX - gesture.startX;
      const rawDeltaY = touch.clientY - gesture.startY;
      const now = e.timeStamp || performance.now();

      if (gesture.mode === "pending") {
        const isPullingDown =
          rawDeltaY > 0 && Math.abs(rawDeltaY) >= Math.abs(rawDeltaX);
        const atTopOfBody = !bodyEl || bodyEl.scrollTop <= 1;

        // Claim downward pull immediately before slop threshold so mobile browsers
        // cannot start native pull-to-refresh or background overscroll.
        if (
          isPullingDown &&
          (gesture.source === "header" || atTopOfBody) &&
          e.cancelable
        ) {
          e.preventDefault();
        }

        if (
          Math.abs(rawDeltaX) < DRAG_ACTIVATION_SLOP_PX &&
          Math.abs(rawDeltaY) < DRAG_ACTIVATION_SLOP_PX
        ) {
          return;
        }

        if (Math.abs(rawDeltaX) > Math.abs(rawDeltaY)) {
          gesture.mode = "scroll";
          return;
        }

        if (gesture.source === "body") {
          if (rawDeltaY < 0 || (bodyEl && bodyEl.scrollTop > 1)) {
            gesture.mode = "scroll";
            return;
          }
        } else if (rawDeltaY <= 0) {
          if (e.cancelable) e.preventDefault();
          return;
        }

        gesture.mode = "drag";
      }

      if (e.cancelable) e.preventDefault();

      const clampedDeltaY = Math.max(0, rawDeltaY - DRAG_ACTIVATION_SLOP_PX);
      gesture.deltaY = clampedDeltaY;
      recordSample(gesture, touch.clientY, now);
      scheduleDragTransform(clampedDeltaY);
    };

    const finishGesture = (e: TouchEvent) => {
      const gesture = dragGestureRef.current;
      if (!gesture || !gesture.active) return;
      gesture.active = false;

      if (gesture.mode !== "drag") {
        dragGestureRef.current = null;
        return;
      }

      const deltaY = gesture.deltaY;
      const now = e.timeStamp || performance.now();
      const samples = gesture.samples;
      const last = samples[samples.length - 1];
      const first = samples[0];
      let velocity = 0;
      if (last && first && now - last.t <= 120) {
        const dt = last.t - first.t;
        if (dt > 0) {
          velocity = (last.y - first.y) / dt;
        }
      }

      const shouldClose =
        openRef.current &&
        !isClosingRef.current &&
        !suspendCloseRef.current &&
        (deltaY >= SWIPE_CLOSE_THRESHOLD_PX ||
          (deltaY >= SWIPE_FLICK_MIN_PX &&
            velocity >= SWIPE_CLOSE_VELOCITY_PX_PER_MS));

      if (shouldClose) {
        cancelDragFrame();
        dragGestureRef.current = null;
        clearSnapTimer();
        if (prefersReducedMotion()) {
          clearDragStyles();
          onCloseRef.current();
          return;
        }

        swipeClosingRef.current = true;
        isClosingRef.current = true;

        const panelHeight = Math.max(panel.getBoundingClientRect().height, 1);
        const remainingPx = Math.max(0, panelHeight - deltaY);
        const alreadyPastPanel = deltaY >= panelHeight;
        swipeAlreadyPastPanelRef.current = alreadyPastPanel;

        const speed = Math.max(velocity, 0.85);
        const durationMs = alreadyPastPanel
          ? 140
          : Math.round(Math.min(240, Math.max(140, remainingPx / speed)));

        // Fade backdrop directly from its current dragged opacity to avoid a bright flash.
        const currentBackdrop = backdropRef.current;
        if (currentBackdrop) {
          currentBackdrop.style.transition = `opacity ${Math.min(durationMs, 180)}ms ease-out`;
          currentBackdrop.style.opacity = "0";
        }

        panel.style.transition = `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        panel.style.transform = alreadyPastPanel
          ? `translate3d(0, ${deltaY}px, 0)`
          : "translate3d(0, 100%, 0)";

        onCloseRef.current();
      } else if (deltaY > 0) {
        snapBack();
      } else {
        clearDragStyles();
      }
    };

    backdrop?.addEventListener("touchmove", onBackdropTouchMove, { passive: false });
    handleEl?.addEventListener("touchstart", onHandleTouchStart, { passive: true });
    headerEl?.addEventListener("touchstart", onHeaderTouchStart, { passive: true });
    bodyEl?.addEventListener("touchstart", onBodyTouchStart, { passive: true });
    panel.addEventListener("touchmove", onTouchMove, { passive: false });
    panel.addEventListener("touchend", finishGesture, { passive: true });
    panel.addEventListener("touchcancel", finishGesture, { passive: true });

    return () => {
      backdrop?.removeEventListener("touchmove", onBackdropTouchMove);
      handleEl?.removeEventListener("touchstart", onHandleTouchStart);
      headerEl?.removeEventListener("touchstart", onHeaderTouchStart);
      bodyEl?.removeEventListener("touchstart", onBodyTouchStart);
      panel.removeEventListener("touchmove", onTouchMove);
      panel.removeEventListener("touchend", finishGesture);
      panel.removeEventListener("touchcancel", finishGesture);
      clearSnapTimer();
      cancelDragFrame();
    };
  }, [shouldRender, clearDragStyles, clearSnapTimer, cancelDragFrame]);

  const handlePanelTransitionEnd = useCallback(
    (e: TransitionEvent<HTMLElement>) => {
      if (
        e.target === e.currentTarget &&
        e.propertyName === "transform" &&
        isClosingRef.current
      ) {
        finishClose();
      }
    },
    [finishClose]
  );

  const handleBackdropClick = useCallback(() => {
    if (!suspendCloseRef.current && !isClosingRef.current && openRef.current) {
      onCloseRef.current();
    }
  }, []);

  return {
    mounted,
    shouldRender,
    isShown,
    isClosing,
    panelRef,
    backdropRef,
    dragHandleRef,
    dragHeaderRef,
    scrollBodyRef,
    handlePanelTransitionEnd,
    handleBackdropClick,
  };
}
