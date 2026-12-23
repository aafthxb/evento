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
import {
  canAccessCommunitiesAndRoles,
  canManageCommunities,
  canManageRoles,
} from "@/lib/permissions";

export { canAccessCommunitiesAndRoles, canManageCommunities, canManageRoles };

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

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
    <header className="md:hidden sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-[#EAF3FF]/75 backdrop-blur-md border-b border-white/60">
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
                className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform"
              >
                <Settings2 className="w-[18px] h-[18px]" aria-hidden="true" />
              </Link>
            )}
            {showRolesAction && (
              <Link
                href="/admin/roles"
                aria-label="Manage roles and access"
                className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform"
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

export function MobileTabBar() {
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
  const tabRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const hasMeasuredRef = useRef(false);
  const pointerCleanupRef = useRef<(() => void) | null>(null);

  const [pillStyle, setPillStyle] = useState<{
    left: number;
    width: number;
    visible: boolean;
    animate: boolean;
  }>({
    left: 0,
    width: 0,
    visible: false,
    animate: false,
  });

  useEffect(() => {
    setOptimisticHref(null);
  }, [pathname]);

  useEffect(() => {
    return () => {
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
    };
  }, []);

  const updatePill = useCallback(() => {
    if (!activeHref) {
      hasMeasuredRef.current = false;
      setPillStyle((prev) =>
        !prev.visible && !prev.animate ? prev : { ...prev, visible: false, animate: false }
      );
      return;
    }

    const activeEl = tabRefs.current[activeHref];
    if (!activeEl) return;

    const nextLeft = activeEl.offsetLeft;
    const nextWidth = activeEl.offsetWidth;
    if (nextWidth === 0) return;

    const shouldAnimate = hasMeasuredRef.current;
    hasMeasuredRef.current = true;
    setPillStyle((prev) => {
      if (
        prev.left === nextLeft &&
        prev.width === nextWidth &&
        prev.visible &&
        prev.animate === shouldAnimate
      ) {
        return prev;
      }
      return { left: nextLeft, width: nextWidth, visible: true, animate: shouldAnimate };
    });
  }, [activeHref]);

  useIsomorphicLayoutEffect(() => {
    updatePill();

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updatePill);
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

    window.addEventListener("resize", updatePill);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updatePill);
    };
  }, [updatePill, tabKeys]);

  const handleTabPointerDown = (href: string, e: PointerEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }

    pointerCleanupRef.current?.();
    setOptimisticHref(href === routeActiveHref ? null : href);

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
      setOptimisticHref(null);
    };
    const handlePointerUp = (ev: globalThis.PointerEvent) => {
      cleanup();
      if (!linkEl.contains(ev.target as Node)) {
        setOptimisticHref(null);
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
    setOptimisticHref(href === routeActiveHref ? null : href);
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
        aria-hidden="true"
        style={{
          transform: `translate3d(${pillStyle.left}px, 0, 0)`,
          width: `${pillStyle.width}px`,
          opacity: pillStyle.visible && pillStyle.width > 0 ? 1 : 0,
        }}
        className={`pointer-events-none absolute left-0 top-1.5 bottom-1.5 rounded-[22px] bg-blue-600/[0.12] border border-blue-200/70 will-change-[transform,width] motion-reduce:transition-none ${
          pillStyle.animate
            ? "transition-[transform,width,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
            : ""
        }`}
      />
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
            className={`relative z-10 min-h-[44px] rounded-[22px] flex flex-col items-center justify-center gap-0.5 py-1 transition-colors duration-200 motion-reduce:transition-none ${
              isActive
                ? "text-blue-700 font-semibold"
                : "text-slate-600 hover:text-slate-900 font-medium"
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
