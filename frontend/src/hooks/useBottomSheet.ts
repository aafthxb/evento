"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
  type TransitionEvent,
} from "react";

const DRAWER_EXIT_FALLBACK_MS = 320;
const SWIPE_CLOSE_THRESHOLD_PX = 110;
const SWIPE_CLOSE_VELOCITY_PX_PER_MS = 0.55;
const SWIPE_FLICK_MIN_PX = 36;
const DRAG_ACTIVATION_SLOP_PX = 6;
const SNAP_BACK_CLEANUP_MS = 260;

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
  const [isEntered, setIsEntered] = useState(false);
  const [isClosing, setIsClosing] = useState(false);

  const panelRef = useRef<TPanel | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dragHandleRef = useRef<HTMLDivElement | null>(null);
  const dragHeaderRef = useRef<HTMLDivElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const enterRaf1Ref = useRef<number | null>(null);
  const enterRaf2Ref = useRef<number | null>(null);
  const isClosingRef = useRef(false);
  const wasOpenRef = useRef(false);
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

  const cancelPendingFrames = useCallback(() => {
    if (enterRaf1Ref.current !== null) {
      window.cancelAnimationFrame(enterRaf1Ref.current);
      enterRaf1Ref.current = null;
    }
    if (enterRaf2Ref.current !== null) {
      window.cancelAnimationFrame(enterRaf2Ref.current);
      enterRaf2Ref.current = null;
    }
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
    dragGestureRef.current = null;
    if (panelRef.current) {
      panelRef.current.style.transition = "";
      panelRef.current.style.transform = "";
    }
    if (backdropRef.current) {
      backdropRef.current.style.transition = "";
      backdropRef.current.style.opacity = "";
    }
  }, [clearSnapTimer]);

  const finishClose = useCallback(() => {
    clearExitTimer();
    cancelPendingFrames();
    clearDragStyles();

    const returnFocusEl = previousFocusRef.current;
    const shouldRestoreFocus =
      returnFocusEl &&
      returnFocusEl.isConnected &&
      (!document.activeElement ||
        document.activeElement === document.body ||
        Boolean(panelRef.current?.contains(document.activeElement)));

    isClosingRef.current = false;
    setIsClosing(false);
    setIsEntered(false);

    if (shouldRestoreFocus) {
      returnFocusEl.focus({ preventScroll: true });
    }
    previousFocusRef.current = null;
    onAfterCloseRef.current?.();
  }, [cancelPendingFrames, clearDragStyles, clearExitTimer]);

  useEffect(() => {
    setMounted(true);
    return () => {
      clearExitTimer();
      cancelPendingFrames();
      clearSnapTimer();
    };
  }, [cancelPendingFrames, clearExitTimer, clearSnapTimer]);

  useEffect(() => {
    if (!mounted) return;

    if (open) {
      clearExitTimer();
      cancelPendingFrames();
      clearDragStyles();
      isClosingRef.current = false;
      setIsClosing(false);

      if (!wasOpenRef.current) {
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLElement &&
          !panelRef.current?.contains(activeEl)
        ) {
          previousFocusRef.current = activeEl;
        }
        wasOpenRef.current = true;
        panelRef.current?.focus({ preventScroll: true });
      }

      if (prefersReducedMotion()) {
        setIsEntered(true);
      } else {
        enterRaf1Ref.current = window.requestAnimationFrame(() => {
          enterRaf1Ref.current = null;
          enterRaf2Ref.current = window.requestAnimationFrame(() => {
            enterRaf2Ref.current = null;
            setIsEntered(true);
          });
        });
      }
      return;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      cancelPendingFrames();
      clearExitTimer();
      if (snapTimerRef.current !== null) {
        clearDragStyles();
      }
      isClosingRef.current = true;
      setIsClosing(true);
      setIsEntered(false);

      if (prefersReducedMotion()) {
        finishClose();
      } else {
        exitTimerRef.current = window.setTimeout(() => {
          if (isClosingRef.current) {
            finishClose();
          }
        }, DRAWER_EXIT_FALLBACK_MS);
      }
    }
  }, [mounted, open, clearExitTimer, cancelPendingFrames, clearDragStyles, finishClose]);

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

  const shouldLockScroll = open || isClosing;
  useEffect(() => {
    if (!shouldLockScroll) return;

    const html = document.documentElement;
    const body = document.body;
    const scrollY = window.scrollY || html.scrollTop || body.scrollTop || 0;
    const lockBodyFixed = isMobileSheetViewport();

    const prevHtmlOverflow = html.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevHtmlScrollBehavior = html.style.scrollBehavior;

    const prevBodyOverflow = body.style.overflow;
    const prevBodyOverscroll = body.style.overscrollBehavior;
    const prevBodyPosition = body.style.position;
    const prevBodyTop = body.style.top;
    const prevBodyLeft = body.style.left;
    const prevBodyRight = body.style.right;
    const prevBodyWidth = body.style.width;

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overscrollBehavior = "none";

    // On mobile (< 768px), Sidebar is hidden so fixing <body> prevents iOS/Android
    // rubber-banding and background touch scrolling while preserving scroll offset.
    // On desktop, locking <html> alone keeps <aside class="sticky top-0"> visible.
    if (lockBodyFixed) {
      body.style.overflow = "hidden";
      body.style.position = "fixed";
      body.style.top = scrollY > 0 ? `-${scrollY}px` : "0";
      body.style.left = "0";
      body.style.right = "0";
      body.style.width = "100%";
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

      if (lockBodyFixed) {
        html.style.scrollBehavior = "auto";
        body.style.overflow = prevBodyOverflow;
        body.style.position = prevBodyPosition;
        body.style.top = prevBodyTop;
        body.style.left = prevBodyLeft;
        body.style.right = prevBodyRight;
        body.style.width = prevBodyWidth;
        window.scrollTo(0, scrollY);
        html.style.scrollBehavior = prevHtmlScrollBehavior;
      }
    };
  }, [shouldLockScroll]);

  const shouldRender = mounted && (open || isClosing);
  const isShown = open && isEntered && !isClosing;

  useEffect(() => {
    if (!shouldRender) return;
    const panel = panelRef.current;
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

    const canStartDrag = () =>
      openRef.current &&
      !isClosingRef.current &&
      !suspendCloseRef.current &&
      isMobileSheetViewport();

    const startGesture = (e: TouchEvent, source: "header" | "body") => {
      if (!canStartDrag() || e.touches.length !== 1) return;
      if (isInteractiveDragTarget(e.target)) return;
      if (source === "body" && bodyEl && bodyEl.scrollTop > 0) return;

      clearSnapTimer();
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
      dragGestureRef.current = null;
      if (prefersReducedMotion()) {
        clearDragStyles();
        return;
      }
      const backdrop = backdropRef.current;
      if (backdrop) {
        backdrop.style.transition =
          "opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)";
        backdrop.style.opacity = "";
      }
      panel.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      panel.style.transform = "translateY(0px)";
      clearSnapTimer();
      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        if (!isClosingRef.current) {
          clearDragStyles();
        }
      }, SNAP_BACK_CLEANUP_MS);
    };

    const onHandleTouchStart = (e: TouchEvent) => startGesture(e, "header");
    const onHeaderTouchStart = (e: TouchEvent) => startGesture(e, "header");
    const onBodyTouchStart = (e: TouchEvent) => startGesture(e, "body");

    const onTouchMove = (e: TouchEvent) => {
      const gesture = dragGestureRef.current;
      if (!gesture || !gesture.active) return;

      if (e.touches.length !== 1) {
        gesture.active = false;
        if (gesture.mode === "drag" && gesture.deltaY > 0) {
          snapBack();
        } else {
          dragGestureRef.current = null;
        }
        return;
      }

      if (gesture.mode === "scroll") return;

      const touch = e.touches[0];
      const rawDeltaX = touch.clientX - gesture.startX;
      const rawDeltaY = touch.clientY - gesture.startY;
      const now = e.timeStamp || performance.now();

      if (gesture.mode === "pending") {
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
          if (rawDeltaY < 0 || (bodyEl && bodyEl.scrollTop > 0)) {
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

      const clampedDeltaY = Math.max(0, rawDeltaY);
      gesture.deltaY = clampedDeltaY;
      recordSample(gesture, touch.clientY, now);

      panel.style.transition = "none";
      panel.style.transform = `translateY(${clampedDeltaY}px)`;

      const backdrop = backdropRef.current;
      if (backdrop) {
        const progress = Math.min(1, clampedDeltaY / 320);
        backdrop.style.transition = "none";
        backdrop.style.opacity = String(1 - progress * 0.6);
      }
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
        dragGestureRef.current = null;
        clearSnapTimer();
        if (prefersReducedMotion()) {
          clearDragStyles();
          onCloseRef.current();
          return;
        }
        const backdrop = backdropRef.current;
        if (backdrop) {
          backdrop.style.transition = "";
          backdrop.style.opacity = "";
        }
        panel.style.transition =
          "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
        panel.style.transform = "translateY(100%)";
        onCloseRef.current();
      } else if (deltaY > 0) {
        snapBack();
      } else {
        clearDragStyles();
      }
    };

    handleEl?.addEventListener("touchstart", onHandleTouchStart, { passive: true });
    headerEl?.addEventListener("touchstart", onHeaderTouchStart, { passive: true });
    bodyEl?.addEventListener("touchstart", onBodyTouchStart, { passive: true });
    panel.addEventListener("touchmove", onTouchMove, { passive: false });
    panel.addEventListener("touchend", finishGesture, { passive: true });
    panel.addEventListener("touchcancel", finishGesture, { passive: true });

    return () => {
      handleEl?.removeEventListener("touchstart", onHandleTouchStart);
      headerEl?.removeEventListener("touchstart", onHeaderTouchStart);
      bodyEl?.removeEventListener("touchstart", onBodyTouchStart);
      panel.removeEventListener("touchmove", onTouchMove);
      panel.removeEventListener("touchend", finishGesture);
      panel.removeEventListener("touchcancel", finishGesture);
      clearSnapTimer();
    };
  }, [shouldRender, clearDragStyles, clearSnapTimer]);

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
