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
} from "@/lib/permissions";

export { canAccessCommunitiesAndRoles, canManageCommunities, canManageRoles };

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const GLIDE_DURATION_MS = 260;
const CANCELED_NAV_TIMEOUT_MS = 3000;
const REST_RADIUS = "22px";
const REST_RADIUS_4 = "22px 22px 22px 22px";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

function readLiveTranslateX(el: HTMLElement, fallbackLeft: number): number {
  if (typeof window === "undefined") return fallbackLeft;
  const transform = window.getComputedStyle(el).transform;
  if (!transform || transform === "none") return fallbackLeft;
  try {
    if (typeof DOMMatrixReadOnly !== "undefined") {
      const matrix = new DOMMatrixReadOnly(transform);
      return Number.isFinite(matrix.m41) ? matrix.m41 : fallbackLeft;
    }
  } catch {
    // Fallback below if matrix parsing is unsupported.
  }
  const match = transform.match(/matrix\(([^)]+)\)/);
  if (match) {
    const parts = match[1].split(",").map((part) => Number(part.trim()));
    if (parts.length >= 6 && Number.isFinite(parts[4])) {
      return parts[4];
    }
  }
  return fallbackLeft;
}

function getMobileRouteTitle(pathname: string): string {
  if (pathname === "/certificates" || pathname.startsWith("/certificates/")) {
    return "Certificates";
  }
  if (pathname === "/admin/communities" || pathname.startsWith("/admin/communities/")) {
    return "Communities";
  }
  if (pathname === "/admin/roles" || pathname.startsWith("/admin/roles/")) {
    return "Roles & Access";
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
          <h1 className="font-headline text-[18px] font-semibold tracking-tight text-slate-900 leading-tight truncate">
            {title}
          </h1>
        </div>
        {(showCommunitiesAction || showRolesAction) && (
          <div className="flex items-center gap-2 shrink-0">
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
    ...(user
      ? [
          {
            href: "/manage",
            label: "Manage",
            icon: CalendarCheck,
            active:
              matchesPath("/manage") ||
              matchesPath("/admin/communities") ||
              matchesPath("/admin/roles"),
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
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLAnchorElement | null>>({});

  const hasMeasuredRef = useRef(false);
  const lastRenderedHrefRef = useRef<string | null>(null);
  const currentGeomRef = useRef<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false,
  });

  const latestRouteHrefRef = useRef<string | null>(routeActiveHref);
  latestRouteHrefRef.current = routeActiveHref;
  const optimisticHrefRef = useRef<string | null>(optimisticHref);
  optimisticHrefRef.current = optimisticHref;

  const activeAnimRef = useRef<Animation | null>(null);
  const glideGenRef = useRef(0);
  const lockUntilRef = useRef(0);
  const lockedTargetHrefRef = useRef<string | null>(null);
  const pendingResizeRef = useRef(false);
  const lockTimerRef = useRef<number | null>(null);
  const canceledNavTimerRef = useRef<number | null>(null);
  const pointerCleanupRef = useRef<(() => void) | null>(null);

  const isLocked = useCallback(() => {
    return typeof performance !== "undefined" && performance.now() < lockUntilRef.current;
  }, []);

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

  const cancelActiveAnim = useCallback(() => {
    const anim = activeAnimRef.current;
    activeAnimRef.current = null;
    if (anim) {
      anim.onfinish = null;
      anim.cancel();
    }
  }, []);

  const releaseLock = useCallback(() => {
    clearLockTimer();
    lockUntilRef.current = 0;
    lockedTargetHrefRef.current = null;
    clearMobileTabGlide();
  }, [clearLockTimer]);

  const snapPillTo = useCallback(
    (left: number, width: number) => {
      const pillEl = pillRef.current;
      if (!pillEl || width <= 0) return;
      glideGenRef.current += 1;
      cancelActiveAnim();
      pillEl.style.willChange = "";
      pillEl.style.width = `${width}px`;
      pillEl.style.transform = `translate3d(${left}px, 0, 0)`;
      pillEl.style.borderRadius = REST_RADIUS;
      pillEl.style.opacity = "1";
      currentGeomRef.current = { left, width, visible: true };
      hasMeasuredRef.current = true;
    },
    [cancelActiveAnim]
  );

  const hidePill = useCallback(() => {
    const pillEl = pillRef.current;
    glideGenRef.current += 1;
    cancelActiveAnim();
    if (pillEl) {
      pillEl.style.willChange = "";
      pillEl.style.opacity = "0";
    }
    hasMeasuredRef.current = false;
    lastRenderedHrefRef.current = null;
    currentGeomRef.current = { left: 0, width: 0, visible: false };
  }, [cancelActiveAnim]);

  const snapToHref = useCallback(
    (targetHref: string | null): boolean => {
      if (!targetHref) {
        hidePill();
        return true;
      }
      const el = tabRefs.current[targetHref];
      if (!el || el.offsetWidth === 0) return false;
      snapPillTo(el.offsetLeft, el.offsetWidth);
      lastRenderedHrefRef.current = targetHref;
      return true;
    },
    [hidePill, snapPillTo]
  );

  const glidePillTo = useCallback(
    (targetHref: string, options?: { lock?: boolean }): boolean => {
      const pillEl = pillRef.current;
      const el = tabRefs.current[targetHref];
      if (!pillEl || !el || el.offsetWidth === 0) return false;

      const toLeft = el.offsetLeft;
      const toWidth = el.offsetWidth;

      if (
        !hasMeasuredRef.current ||
        prefersReducedMotion() ||
        typeof pillEl.animate !== "function"
      ) {
        snapPillTo(toLeft, toWidth);
        lastRenderedHrefRef.current = targetHref;
        releaseLock();
        return true;
      }

      const fromLeft = activeAnimRef.current
        ? readLiveTranslateX(pillEl, currentGeomRef.current.left)
        : currentGeomRef.current.left;
      const fromWidth = currentGeomRef.current.width || toWidth;
      const dx = toLeft - fromLeft;
      const distance = Math.abs(dx);

      if (distance < 1) {
        snapPillTo(toLeft, toWidth);
        lastRenderedHrefRef.current = targetHref;
        if (!options?.lock) {
          releaseLock();
        }
        return true;
      }

      clearLockTimer();
      cancelActiveAnim();
      const gen = glideGenRef.current + 1;
      glideGenRef.current = gen;

      const movingRight = dx > 0;
      const spanFactor = Math.min(distance / Math.max(toWidth, 1), 3);
      const peakScaleX = Number(
        (1.12 + Math.min(0.04, Math.max(0, spanFactor - 1) * 0.02)).toFixed(3)
      );
      const peakScaleY = 0.9;
      const initialScaleX = toWidth > 0 ? fromWidth / toWidth : 1;
      const initialLeft = fromLeft + (fromWidth - toWidth) / 2;
      const midLeft = fromLeft + dx * 0.62;
      const overshootLeft = toLeft + (movingRight ? 2 : -2);

      const midRadius = movingRight
        ? "18px 26px 26px 18px"
        : "26px 18px 18px 26px";
      const settleRadius = movingRight
        ? "24px 20px 20px 24px"
        : "20px 24px 24px 20px";

      pillEl.style.width = `${toWidth}px`;
      pillEl.style.transform = `translate3d(${toLeft}px, 0, 0)`;
      pillEl.style.borderRadius = REST_RADIUS;
      pillEl.style.opacity = "1";
      pillEl.style.willChange = "transform";

      currentGeomRef.current = { left: toLeft, width: toWidth, visible: true };
      lastRenderedHrefRef.current = targetHref;

      if (options?.lock) {
        lockUntilRef.current = performance.now() + GLIDE_DURATION_MS;
        lockedTargetHrefRef.current = targetHref;
        markMobileTabGlide(GLIDE_DURATION_MS);
      }

      const anim = pillEl.animate(
        [
          {
            offset: 0,
            transform: `translate3d(${initialLeft}px, 0, 0) scale(${initialScaleX}, 1)`,
            borderRadius: REST_RADIUS_4,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          },
          {
            offset: 0.38,
            transform: `translate3d(${midLeft}px, 0, 0) scale(${peakScaleX}, ${peakScaleY})`,
            borderRadius: midRadius,
            easing: "cubic-bezier(0.25, 0.46, 0.45, 0.94)",
          },
          {
            offset: 0.76,
            transform: `translate3d(${overshootLeft}px, 0, 0) scale(0.985, 1.02)`,
            borderRadius: settleRadius,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          },
          {
            offset: 1,
            transform: `translate3d(${toLeft}px, 0, 0) scale(1, 1)`,
            borderRadius: REST_RADIUS_4,
          },
        ],
        {
          duration: GLIDE_DURATION_MS,
          fill: "none",
        }
      );

      activeAnimRef.current = anim;

      const handleSettle = () => {
        if (glideGenRef.current !== gen) return;
        clearLockTimer();
        activeAnimRef.current = null;
        if (pillRef.current) {
          pillRef.current.style.willChange = "";
        }
        lockUntilRef.current = 0;
        lockedTargetHrefRef.current = null;

        if (latestRouteHrefRef.current === targetHref) {
          clearCanceledNavTimer();
          setOptimisticHref(null);
        }

        if (pendingResizeRef.current) {
          pendingResizeRef.current = false;
          snapToHref(optimisticHrefRef.current ?? latestRouteHrefRef.current);
        }
      };

      anim.onfinish = handleSettle;
      lockTimerRef.current = window.setTimeout(handleSettle, GLIDE_DURATION_MS + 24);
      return true;
    },
    [
      cancelActiveAnim,
      clearCanceledNavTimer,
      clearLockTimer,
      releaseLock,
      snapPillTo,
      snapToHref,
    ]
  );

  const rollbackToRoute = useCallback(() => {
    clearCanceledNavTimer();
    releaseLock();
    setOptimisticHref(null);
    const routeHref = latestRouteHrefRef.current;
    if (!routeHref) {
      hidePill();
      return;
    }
    if (hasMeasuredRef.current) {
      glidePillTo(routeHref, { lock: false });
    } else {
      snapToHref(routeHref);
    }
  }, [clearCanceledNavTimer, glidePillTo, hidePill, releaseLock, snapToHref]);

  useIsomorphicLayoutEffect(() => {
    const syncGeometry = () => {
      if (isLocked()) {
        pendingResizeRef.current = true;
        return;
      }
      snapToHref(optimisticHrefRef.current ?? latestRouteHrefRef.current);
    };

    syncGeometry();

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(syncGeometry);
      if (navRef.current) {
        resizeObserver.observe(navRef.current);
      }
      for (const href of tabKeys.split("|")) {
        const el = tabRefs.current[href];
        if (el) {
          resizeObserver.observe(el);
        }
      }
    }

    window.addEventListener("resize", syncGeometry);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", syncGeometry);
    };
  }, [isLocked, snapToHref, tabKeys]);

  useEffect(() => {
    if (isLocked()) {
      return;
    }
    clearCanceledNavTimer();
    setOptimisticHref(null);

    if (!routeActiveHref) {
      hidePill();
      return;
    }

    if (lastRenderedHrefRef.current !== routeActiveHref) {
      if (hasMeasuredRef.current) {
        glidePillTo(routeActiveHref, { lock: false });
      } else {
        snapToHref(routeActiveHref);
      }
    }
  }, [clearCanceledNavTimer, glidePillTo, hidePill, isLocked, routeActiveHref, snapToHref]);

  useEffect(() => {
    return () => {
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
      clearLockTimer();
      clearCanceledNavTimer();
      cancelActiveAnim();
      clearMobileTabGlide();
    };
  }, [cancelActiveAnim, clearCanceledNavTimer, clearLockTimer]);

  const handleTabPointerDown = (href: string, e: PointerEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }

    pointerCleanupRef.current?.();
    if (href === latestRouteHrefRef.current && !optimisticHrefRef.current) {
      return;
    }

    setOptimisticHref(href);
    glidePillTo(href, { lock: true });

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
      rollbackToRoute();
    };
    const handlePointerUp = (ev: globalThis.PointerEvent) => {
      cleanup();
      if (!linkEl.contains(ev.target as Node)) {
        rollbackToRoute();
      }
    };

    pointerCleanupRef.current = cleanup;
    window.addEventListener("pointercancel", handleCancel);
    window.addEventListener("pointerup", handlePointerUp);
  };

  const handleTabClick = (href: string, e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    if (e.defaultPrevented) {
      rollbackToRoute();
      return;
    }
    if (href === latestRouteHrefRef.current) {
      clearCanceledNavTimer();
      setOptimisticHref(null);
      return;
    }
    if (lockedTargetHrefRef.current !== href) {
      setOptimisticHref(href);
      glidePillTo(href, { lock: true });
    }
    clearCanceledNavTimer();
    canceledNavTimerRef.current = window.setTimeout(() => {
      canceledNavTimerRef.current = null;
      if (latestRouteHrefRef.current !== href) {
        rollbackToRoute();
      }
    }, CANCELED_NAV_TIMEOUT_MS);
  };

  return (
    <nav
      ref={navRef}
      aria-label="Mobile navigation"
      className={`md:hidden fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 right-3 z-40 max-w-[420px] mx-auto floating-tab-bar rounded-[28px] px-1.5 py-1.5 grid ${
        user ? "grid-cols-5" : "grid-cols-4"
      } items-center`}
    >
      <span
        ref={pillRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-1.5 bottom-1.5 overflow-hidden rounded-[22px] bg-blue-600/[0.12] border border-blue-200/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_2px_10px_rgba(37,99,235,0.12)] opacity-0"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-2 top-[1px] h-[48%] rounded-full bg-gradient-to-b from-white/75 via-white/25 to-transparent"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[radial-gradient(ellipse_at_50%_100%,rgba(59,130,246,0.16),transparent_68%)]"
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
            aria-current={isActive ? "page" : undefined}
            onPointerDown={(e) => handleTabPointerDown(tab.href, e)}
            onClick={(e) => handleTabClick(tab.href, e)}
            className={`relative z-10 min-h-[44px] rounded-[22px] flex flex-col items-center justify-center gap-0.5 py-1 transition-colors duration-200 motion-reduce:transition-none touch-manipulation select-none ${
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
