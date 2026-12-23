"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarCheck,
  Compass,
  Home,
  Settings2,
  Shield,
  Ticket,
  User,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { BRAND } from "@/config/brand";
import { clearMobileTabGlide, markMobileTabGlide } from "@/lib/navTransition";
import {
  canAccessCommunitiesAndRoles,
  canManageCommunities,
  canManageRoles,
  canViewManagedEvents,
} from "@/lib/permissions";

export { canAccessCommunitiesAndRoles, canManageCommunities, canManageRoles };

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const GLIDE_DEFER_MS = 180;
const GLIDE_SAFETY_TIMEOUT_MS = 650;
const CANCELED_NAV_TIMEOUT_MS = 2200;
const SUPERSEDED_RECONCILE_MS = 450;
const POINTER_NO_CLICK_TIMEOUT_MS = 350;
const SPRING_STIFFNESS = 420;
const SPRING_DAMPING = 32;
const MAX_FRAME_DT = 0.032;
const MAX_SUBSTEP_DT = 0.008;
const MAX_SLIME_STRETCH = 0.18;
const VELOCITY_HALF_SATURATION = 900;
const SETTLE_POS_EPSILON = 0.2;
const SETTLE_VEL_EPSILON = 4;

interface TabMetric {
  left: number;
  width: number;
  centerX: number;
}

interface ActiveGlideState {
  active: boolean;
  targetHref: string | null;
}

interface PendingNav {
  href: string;
  startedAt: number;
  clicked: boolean;
}

interface SpringState {
  x: number;
  vx: number;
  w: number;
  vw: number;
  baseWidth: number;
  targetLeft: number;
  targetX: number;
  targetW: number;
  visible: boolean;
  lastTime: number;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

function getMobileRouteTitle(pathname: string): string {
  if (pathname === "/certificates" || pathname.startsWith("/certificates/")) {
    return "Certificates";
  }
  if (pathname === "/admin/accounts" || pathname.startsWith("/admin/accounts/")) {
    return "Create Account";
  }
  if (pathname === "/admin/communities" || pathname.startsWith("/admin/communities/")) {
    return "Communities";
  }
  if (pathname === "/admin/roles" || pathname.startsWith("/admin/roles/")) {
    return "Roles & Access";
  }
  if (pathname === "/admin/logs" || pathname.startsWith("/admin/logs/")) {
    return "Audit Logs";
  }
  if (pathname === "/communities" || pathname.startsWith("/communities/")) {
    return "Communities";
  }
  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) {
    return "Home";
  }
  if (pathname === "/tickets" || pathname.startsWith("/tickets/")) {
    return "My Tickets";
  }
  if (pathname === "/manage" || pathname.startsWith("/manage/")) {
    return "Managed Events";
  }
  if (pathname === "/profile" || pathname.startsWith("/profile/")) {
    return "Profile";
  }
  if (pathname === "/") {
    return "Explore Events";
  }
  return BRAND.name;
}

export function MobileTopBar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const title = getMobileRouteTitle(pathname);
  const onCommunitiesRoute =
    pathname === "/communities" || pathname.startsWith("/communities/");
  const showCommunitiesAction = onCommunitiesRoute && canManageCommunities(user);
  const showRolesAction = onCommunitiesRoute && canManageRoles(user);

  return (
    <header className="md:hidden sticky top-0 z-30 pt-[env(safe-area-inset-top)] glass-mobile-header">
      <div className="h-14 px-4 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1 flex flex-col justify-center">
          <h1 className="font-headline text-[16px] font-semibold tracking-[-0.01em] text-slate-900 leading-none truncate">
            {title}
          </h1>
        </div>
        {(showCommunitiesAction || showRolesAction) && (
          <div className="flex items-center justify-end gap-2 shrink-0 whitespace-nowrap">
            {showCommunitiesAction && (
              <Link
                href="/admin/communities"
                aria-label="Manage communities"
                className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform touch-manipulation"
              >
                <Settings2 className="w-[18px] h-[18px]" aria-hidden="true" />
              </Link>
            )}
            {showRolesAction && (
              <Link
                href="/admin/roles"
                aria-label="Manage roles and access"
                className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform touch-manipulation"
              >
                <Shield className="w-[18px] h-[18px]" aria-hidden="true" />
              </Link>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

function MobileTabBarInner() {
  const pathname = usePathname();
  const { user } = useAuth();

  const matchesPath = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  const tabs = [
    { href: "/dashboard", label: "Home", icon: Home, active: matchesPath("/dashboard") },
    { href: "/", label: "Explore", icon: Compass, active: matchesPath("/") },
    { href: "/tickets", label: "Tickets", icon: Ticket, active: matchesPath("/tickets") },
    ...(user || canViewManagedEvents(user)
      ? [
          {
            href: "/manage",
            label: "Manage",
            icon: CalendarCheck,
            active:
              matchesPath("/manage") ||
              matchesPath("/admin/accounts") ||
              matchesPath("/admin/communities") ||
              matchesPath("/admin/roles") ||
              matchesPath("/admin/logs"),
          },
        ]
      : []),
    {
      href: "/profile",
      label: "Profile",
      icon: User,
      active: matchesPath("/profile") || matchesPath("/certificates"),
    },
  ];

  const routeActiveHref = tabs.find((tab) => tab.active)?.href ?? null;
  const tabKeys = tabs.map((tab) => tab.href).join("|");

  const [optimisticHref, setOptimisticHref] = useState<string | null>(null);
  const activeHref = optimisticHref ?? routeActiveHref;

  const navRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLAnchorElement | null>>({});

  const hasMeasuredRef = useRef(false);
  const lastRenderedHrefRef = useRef<string | null>(null);
  const cachedMetricsRef = useRef<Record<string, TabMetric>>({});
  const lastLayoutSignatureRef = useRef<{
    trackWidth: number;
    viewportWidth: number;
    tabKeys: string;
  }>({
    trackWidth: 0,
    viewportWidth: 0,
    tabKeys: "",
  });
  const activeGlideRef = useRef<ActiveGlideState>({
    active: false,
    targetHref: null,
  });
  const springRef = useRef<SpringState>({
    x: 0,
    vx: 0,
    w: 0,
    vw: 0,
    baseWidth: 0,
    targetLeft: 0,
    targetX: 0,
    targetW: 0,
    visible: false,
    lastTime: 0,
  });

  const latestRouteHrefRef = useRef<string | null>(routeActiveHref);
  latestRouteHrefRef.current = routeActiveHref;
  const optimisticHrefRef = useRef<string | null>(optimisticHref);
  optimisticHrefRef.current = optimisticHref;
  const tabKeysRef = useRef<string>(tabKeys);
  tabKeysRef.current = tabKeys;

  const rafIdRef = useRef<number | null>(null);
  const glideGenRef = useRef(0);
  const pendingNavRef = useRef<PendingNav | null>(null);
  const pendingResizeRef = useRef(false);
  const lockTimerRef = useRef<number | null>(null);
  const canceledNavTimerRef = useRef<number | null>(null);
  const pointerNoClickTimerRef = useRef<number | null>(null);
  const pointerCleanupRef = useRef<(() => void) | null>(null);

  const setPillGliding = useCallback((gliding: boolean) => {
    const pillEl = pillRef.current;
    if (!pillEl) return;
    if (gliding) {
      pillEl.dataset.gliding = "true";
    } else {
      delete pillEl.dataset.gliding;
    }
  }, []);

  const refreshTabMetrics = useCallback((): boolean => {
    const trackEl = trackRef.current;
    const keys = tabKeysRef.current.split("|").filter(Boolean);
    const nextMetrics: Record<string, TabMetric> = {};
    const prevMetrics = cachedMetricsRef.current;
    let metricsChanged = Object.keys(prevMetrics).length !== keys.length;

    for (const href of keys) {
      const el = tabRefs.current[href];
      if (!el || el.offsetWidth === 0) continue;
      const left = el.offsetLeft;
      const width = el.offsetWidth;
      const metric: TabMetric = {
        left,
        width,
        centerX: left + width / 2,
      };
      nextMetrics[href] = metric;
      const prev = prevMetrics[href];
      if (
        !prev ||
        Math.abs(prev.left - left) > 0.5 ||
        Math.abs(prev.width - width) > 0.5
      ) {
        metricsChanged = true;
      }
    }

    const trackWidth = trackEl ? trackEl.offsetWidth : 0;
    const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 0;
    const prevLayout = lastLayoutSignatureRef.current;
    const layoutChanged =
      Math.abs(prevLayout.trackWidth - trackWidth) > 0.5 ||
      prevLayout.viewportWidth !== viewportWidth ||
      prevLayout.tabKeys !== tabKeysRef.current;

    cachedMetricsRef.current = nextMetrics;
    lastLayoutSignatureRef.current = {
      trackWidth,
      viewportWidth,
      tabKeys: tabKeysRef.current,
    };

    return layoutChanged || metricsChanged;
  }, []);

  const getTabMetric = useCallback(
    (targetHref: string): TabMetric | null => {
      const cached = cachedMetricsRef.current[targetHref];
      if (cached && cached.width > 0) {
        return cached;
      }
      refreshTabMetrics();
      const fresh = cachedMetricsRef.current[targetHref];
      return fresh && fresh.width > 0 ? fresh : null;
    },
    [refreshTabMetrics]
  );

  const clearLockTimer = useCallback(() => {
    if (lockTimerRef.current !== null) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  }, []);

  const clearCanceledNavTimer = useCallback(() => {
    if (canceledNavTimerRef.current !== null) {
      window.clearTimeout(canceledNavTimerRef.current);
      canceledNavTimerRef.current = null;
    }
  }, []);

  const clearPointerNoClickTimer = useCallback(() => {
    if (pointerNoClickTimerRef.current !== null) {
      window.clearTimeout(pointerNoClickTimerRef.current);
      pointerNoClickTimerRef.current = null;
    }
  }, []);

  const cancelActiveAnim = useCallback(() => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    activeGlideRef.current = { active: false, targetHref: null };
  }, []);

  const snapPillTo = useCallback(
    (left: number, width: number) => {
      const pillEl = pillRef.current;
      if (!pillEl || width <= 0) return;
      glideGenRef.current += 1;
      cancelActiveAnim();
      const s = springRef.current;
      const centerX = left + width / 2;
      s.x = centerX;
      s.vx = 0;
      s.w = width;
      s.vw = 0;
      s.targetLeft = left;
      s.targetX = centerX;
      s.targetW = width;
      s.visible = true;
      s.lastTime = 0;
      setPillGliding(false);
      if (Math.abs(s.baseWidth - width) > 0.01) {
        pillEl.style.width = `${width}px`;
        s.baseWidth = width;
      }
      pillEl.style.transform = `translate3d(${left}px, 0, 0) scaleX(1) scaleY(1)`;
      pillEl.style.opacity = "1";
      hasMeasuredRef.current = true;
    },
    [cancelActiveAnim, setPillGliding]
  );

  const hidePill = useCallback(() => {
    const pillEl = pillRef.current;
    glideGenRef.current += 1;
    cancelActiveAnim();
    setPillGliding(false);
    if (pillEl) {
      pillEl.style.opacity = "0";
    }
    hasMeasuredRef.current = false;
    lastRenderedHrefRef.current = null;
    const s = springRef.current;
    s.x = 0;
    s.vx = 0;
    s.w = 0;
    s.vw = 0;
    s.targetLeft = 0;
    s.targetX = 0;
    s.targetW = 0;
    s.visible = false;
    s.lastTime = 0;
  }, [cancelActiveAnim, setPillGliding]);

  const snapToHref = useCallback(
    (targetHref: string | null): boolean => {
      if (!targetHref) {
        hidePill();
        return true;
      }
      const metric = getTabMetric(targetHref);
      if (!metric) return false;
      snapPillTo(metric.left, metric.width);
      lastRenderedHrefRef.current = targetHref;
      return true;
    },
    [getTabMetric, hidePill, snapPillTo]
  );

  const glidePillTo = useCallback(
    (targetHref: string, options?: { deferNav?: boolean }): boolean => {
      const pillEl = pillRef.current;
      const metric = getTabMetric(targetHref);
      if (!pillEl || !metric) {
        clearMobileTabGlide();
        return false;
      }

      const toLeft = metric.left;
      const toWidth = metric.width;
      const toCenterX = metric.centerX;

      if (!hasMeasuredRef.current || prefersReducedMotion()) {
        snapPillTo(toLeft, toWidth);
        lastRenderedHrefRef.current = targetHref;
        clearMobileTabGlide();
        return true;
      }

      const s = springRef.current;
      if (
        activeGlideRef.current.active &&
        activeGlideRef.current.targetHref === targetHref &&
        rafIdRef.current !== null
      ) {
        s.targetLeft = toLeft;
        s.targetX = toCenterX;
        s.targetW = toWidth;
        if (options?.deferNav) {
          markMobileTabGlide(GLIDE_DEFER_MS);
        }
        return true;
      }

      if (
        rafIdRef.current === null &&
        Math.abs(toCenterX - s.x) < 0.5 &&
        Math.abs(toWidth - s.w) < 0.5
      ) {
        snapPillTo(toLeft, toWidth);
        lastRenderedHrefRef.current = targetHref;
        clearMobileTabGlide();
        return true;
      }

      const wasRunning = rafIdRef.current !== null;
      clearLockTimer();
      cancelActiveAnim();
      const gen = glideGenRef.current + 1;
      glideGenRef.current = gen;

      s.targetLeft = toLeft;
      s.targetX = toCenterX;
      s.targetW = toWidth;
      s.visible = true;
      if (!wasRunning) {
        s.lastTime = 0;
      }

      pillEl.style.opacity = "1";
      setPillGliding(true);
      activeGlideRef.current = { active: true, targetHref };
      lastRenderedHrefRef.current = targetHref;

      if (options?.deferNav) {
        markMobileTabGlide(GLIDE_DEFER_MS);
      }

      const finishSettle = () => {
        if (glideGenRef.current !== gen) return;
        clearLockTimer();
        cancelActiveAnim();
        const livePill = pillRef.current;
        s.x = s.targetX;
        s.vx = 0;
        s.w = s.targetW;
        s.vw = 0;
        s.lastTime = 0;
        setPillGliding(false);
        if (livePill) {
          if (Math.abs(s.baseWidth - s.targetW) > 0.01) {
            livePill.style.width = `${s.targetW}px`;
            s.baseWidth = s.targetW;
          }
          livePill.style.transform = `translate3d(${s.targetLeft}px, 0, 0) scaleX(1) scaleY(1)`;
        }
        clearMobileTabGlide();

        const routeHref = latestRouteHrefRef.current;
        if (pendingNavRef.current && pendingNavRef.current.href === routeHref) {
          pendingNavRef.current = null;
          clearCanceledNavTimer();
          clearPointerNoClickTimer();
          setOptimisticHref(null);
        } else if (!pendingNavRef.current && routeHref !== targetHref) {
          setOptimisticHref(null);
          if (!routeHref) {
            hidePill();
          } else {
            glidePillTo(routeHref, { deferNav: false });
          }
        }

        if (pendingResizeRef.current) {
          pendingResizeRef.current = false;
          refreshTabMetrics();
          snapToHref(optimisticHrefRef.current ?? latestRouteHrefRef.current);
        }
      };

      const stepFrame = (now: number) => {
        if (glideGenRef.current !== gen) return;
        const livePill = pillRef.current;
        if (!livePill) {
          finishSettle();
          return;
        }

        const rawDt = s.lastTime > 0 ? (now - s.lastTime) / 1000 : 1 / 60;
        s.lastTime = now;
        let remaining = Math.min(Math.max(rawDt, 0.004), MAX_FRAME_DT);

        while (remaining > 0) {
          const dt = Math.min(remaining, MAX_SUBSTEP_DT);
          const ax = (s.targetX - s.x) * SPRING_STIFFNESS - s.vx * SPRING_DAMPING;
          s.vx += ax * dt;
          s.x += s.vx * dt;

          const aw = (s.targetW - s.w) * SPRING_STIFFNESS - s.vw * SPRING_DAMPING;
          s.vw += aw * dt;
          s.w += s.vw * dt;

          remaining -= dt;
        }

        const settled =
          Math.abs(s.targetX - s.x) < SETTLE_POS_EPSILON &&
          Math.abs(s.vx) < SETTLE_VEL_EPSILON &&
          Math.abs(s.targetW - s.w) < SETTLE_POS_EPSILON &&
          Math.abs(s.vw) < SETTLE_VEL_EPSILON;

        if (settled) {
          finishSettle();
          return;
        }

        const speed = Math.abs(s.vx);
        const slimeStretch =
          1 + MAX_SLIME_STRETCH * (speed / (speed + VELOCITY_HALF_SATURATION));
        const widthScale = s.baseWidth > 0 ? s.w / s.baseWidth : 1;
        const scaleX = widthScale * slimeStretch;
        const scaleY = 1 / Math.sqrt(slimeStretch);
        const translateX = s.x - s.baseWidth / 2;

        livePill.style.transform = `translate3d(${translateX.toFixed(3)}px, 0, 0) scaleX(${scaleX.toFixed(4)}) scaleY(${scaleY.toFixed(4)})`;

        rafIdRef.current = window.requestAnimationFrame(stepFrame);
      };

      rafIdRef.current = window.requestAnimationFrame(stepFrame);
      lockTimerRef.current = window.setTimeout(finishSettle, GLIDE_SAFETY_TIMEOUT_MS);
      return true;
    },
    [
      cancelActiveAnim,
      clearCanceledNavTimer,
      clearLockTimer,
      clearPointerNoClickTimer,
      getTabMetric,
      hidePill,
      refreshTabMetrics,
      setPillGliding,
      snapPillTo,
      snapToHref,
    ]
  );

  const reconcileToRoute = useCallback(() => {
    pendingNavRef.current = null;
    clearCanceledNavTimer();
    clearPointerNoClickTimer();
    clearMobileTabGlide();
    setOptimisticHref(null);
    const routeHref = latestRouteHrefRef.current;
    if (!routeHref) {
      hidePill();
      return;
    }
    if (hasMeasuredRef.current) {
      glidePillTo(routeHref, { deferNav: false });
    } else {
      snapToHref(routeHref);
    }
  }, [clearCanceledNavTimer, clearPointerNoClickTimer, glidePillTo, hidePill, snapToHref]);

  useIsomorphicLayoutEffect(() => {
    const syncGeometry = (forceInitial = false) => {
      const geometryChanged = refreshTabMetrics();

      if (activeGlideRef.current.active) {
        if (geometryChanged) {
          const targetHref = activeGlideRef.current.targetHref;
          const updated = targetHref ? cachedMetricsRef.current[targetHref] : null;
          if (updated) {
            springRef.current.targetLeft = updated.left;
            springRef.current.targetX = updated.centerX;
            springRef.current.targetW = updated.width;
          }
          pendingResizeRef.current = true;
        }
        return;
      }

      if (!hasMeasuredRef.current || forceInitial || geometryChanged) {
        snapToHref(optimisticHrefRef.current ?? latestRouteHrefRef.current);
      }
    };

    syncGeometry(!hasMeasuredRef.current);

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => syncGeometry(false));
      if (trackRef.current) {
        resizeObserver.observe(trackRef.current);
      }
      for (const href of tabKeys.split("|")) {
        const el = tabRefs.current[href];
        if (el) {
          resizeObserver.observe(el);
        }
      }
    }

    const handleViewportResize = () => syncGeometry(false);
    window.addEventListener("resize", handleViewportResize);
    window.addEventListener("orientationchange", handleViewportResize);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", handleViewportResize);
      window.removeEventListener("orientationchange", handleViewportResize);
    };
  }, [refreshTabMetrics, snapToHref, tabKeys]);

  useEffect(() => {
    const pending = pendingNavRef.current;
    if (pending) {
      if (pending.href === routeActiveHref) {
        pendingNavRef.current = null;
        clearCanceledNavTimer();
        clearPointerNoClickTimer();
        setOptimisticHref(null);
        if (
          routeActiveHref &&
          lastRenderedHrefRef.current !== routeActiveHref &&
          !(
            activeGlideRef.current.active &&
            activeGlideRef.current.targetHref === routeActiveHref
          )
        ) {
          if (hasMeasuredRef.current) {
            glidePillTo(routeActiveHref, { deferNav: false });
          } else {
            snapToHref(routeActiveHref);
          }
        }
        return;
      }

      if (
        pending.clicked &&
        typeof performance !== "undefined" &&
        performance.now() - pending.startedAt < 500
      ) {
        clearCanceledNavTimer();
        canceledNavTimerRef.current = window.setTimeout(() => {
          canceledNavTimerRef.current = null;
          if (
            pendingNavRef.current?.href === pending.href &&
            latestRouteHrefRef.current !== pending.href
          ) {
            reconcileToRoute();
          }
        }, SUPERSEDED_RECONCILE_MS);
        return;
      }

      pendingNavRef.current = null;
      clearCanceledNavTimer();
      clearPointerNoClickTimer();
      setOptimisticHref(null);
      if (!routeActiveHref) {
        hidePill();
        return;
      }
      if (hasMeasuredRef.current) {
        glidePillTo(routeActiveHref, { deferNav: false });
      } else {
        snapToHref(routeActiveHref);
      }
      return;
    }

    clearCanceledNavTimer();
    clearPointerNoClickTimer();
    setOptimisticHref(null);

    if (!routeActiveHref) {
      hidePill();
      return;
    }

    if (lastRenderedHrefRef.current !== routeActiveHref) {
      if (hasMeasuredRef.current) {
        glidePillTo(routeActiveHref, { deferNav: false });
      } else {
        snapToHref(routeActiveHref);
      }
    }
  }, [
    clearCanceledNavTimer,
    clearPointerNoClickTimer,
    glidePillTo,
    hidePill,
    reconcileToRoute,
    routeActiveHref,
    snapToHref,
  ]);

  useEffect(() => {
    return () => {
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
      clearLockTimer();
      clearCanceledNavTimer();
      clearPointerNoClickTimer();
      cancelActiveAnim();
      setPillGliding(false);
      clearMobileTabGlide();
    };
  }, [
    cancelActiveAnim,
    clearCanceledNavTimer,
    clearLockTimer,
    clearPointerNoClickTimer,
    setPillGliding,
  ]);

  const handleTabPointerDown = (href: string, e: PointerEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }

    pointerCleanupRef.current?.();
    clearPointerNoClickTimer();

    if (href === latestRouteHrefRef.current) {
      if (pendingNavRef.current || optimisticHrefRef.current) {
        pendingNavRef.current = null;
        clearCanceledNavTimer();
        setOptimisticHref(null);
        clearMobileTabGlide();
        glidePillTo(href, { deferNav: false });
      }
      return;
    }

    pendingNavRef.current = {
      href,
      startedAt: typeof performance !== "undefined" ? performance.now() : Date.now(),
      clicked: false,
    };
    setOptimisticHref(href);
    glidePillTo(href, { deferNav: true });

    const linkEl = e.currentTarget;
    const cleanup = () => {
      window.removeEventListener("pointercancel", handleCancel);
      window.removeEventListener("pointerup", handlePointerUp);
      if (pointerCleanupRef.current === cleanup) {
        pointerCleanupRef.current = null;
      }
    };
    const handleCancel = () => {
      cleanup();
      if (pendingNavRef.current?.href === href && !pendingNavRef.current.clicked) {
        reconcileToRoute();
      }
    };
    const handlePointerUp = (ev: globalThis.PointerEvent) => {
      cleanup();
      if (!linkEl.contains(ev.target as Node)) {
        if (pendingNavRef.current?.href === href && !pendingNavRef.current.clicked) {
          reconcileToRoute();
        }
        return;
      }
      clearPointerNoClickTimer();
      pointerNoClickTimerRef.current = window.setTimeout(() => {
        pointerNoClickTimerRef.current = null;
        if (pendingNavRef.current?.href === href && !pendingNavRef.current.clicked) {
          reconcileToRoute();
        }
      }, POINTER_NO_CLICK_TIMEOUT_MS);
    };

    pointerCleanupRef.current = cleanup;
    window.addEventListener("pointercancel", handleCancel);
    window.addEventListener("pointerup", handlePointerUp);
  };

  const handleTabClick = (href: string, e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    clearPointerNoClickTimer();

    if (e.defaultPrevented) {
      reconcileToRoute();
      return;
    }

    if (href === latestRouteHrefRef.current) {
      pendingNavRef.current = null;
      clearCanceledNavTimer();
      setOptimisticHref(null);
      clearMobileTabGlide();
      if (lastRenderedHrefRef.current !== href) {
        glidePillTo(href, { deferNav: false });
      }
      return;
    }

    pendingNavRef.current = {
      href,
      startedAt: typeof performance !== "undefined" ? performance.now() : Date.now(),
      clicked: true,
    };
    setOptimisticHref(href);
    glidePillTo(href, { deferNav: true });

    clearCanceledNavTimer();
    canceledNavTimerRef.current = window.setTimeout(() => {
      canceledNavTimerRef.current = null;
      if (latestRouteHrefRef.current !== href) {
        reconcileToRoute();
      }
    }, CANCELED_NAV_TIMEOUT_MS);
  };

  return (
    <nav
      ref={navRef}
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 right-3 z-40 max-w-[420px] mx-auto floating-tab-bar rounded-full px-1.5 py-1.5"
    >
      <div
        ref={trackRef}
        className={`floating-tab-bar-track rounded-full overflow-hidden grid ${
          user ? "grid-cols-5" : "grid-cols-4"
        } items-center`}
      >
        <span
          ref={pillRef}
          aria-hidden="true"
          className="floating-tab-bar-pill pointer-events-none absolute left-0 top-0 bottom-0 overflow-hidden rounded-full bg-blue-600/[0.12] border border-blue-200/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_-1px_2px_rgba(37,99,235,0.10)] opacity-0"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-2 top-[1px] h-[48%] rounded-full bg-gradient-to-b from-white/75 via-white/25 to-transparent"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(ellipse_at_50%_100%,rgba(59,130,246,0.16),transparent_68%)]"
          />
        </span>
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.href === activeHref;
          return (
            <Link
              key={tab.href}
              ref={(el) => {
                tabRefs.current[tab.href] = el;
              }}
              href={tab.href}
              prefetch={true}
              aria-current={isActive ? "page" : undefined}
              onPointerDown={(e) => handleTabPointerDown(tab.href, e)}
              onClick={(e) => handleTabClick(tab.href, e)}
              className={`relative z-10 min-h-[44px] rounded-full flex flex-col items-center justify-center gap-0.5 py-1 transition-colors duration-200 motion-reduce:transition-none touch-manipulation select-none ${
                isActive
                  ? "text-blue-700 font-semibold"
                  : "text-slate-700 hover:text-slate-900 font-medium"
              }`}
            >
              <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
              <span className="text-[10px] leading-none">{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function MobileTabBar() {
  const pathname = usePathname();
  if (
    pathname === "/register" ||
    pathname.startsWith("/register/") ||
    pathname === "/reset-password" ||
    pathname.startsWith("/reset-password/")
  ) {
    return null;
  }
  return <MobileTabBarInner />;
}
