"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarCheck,
  Compass,
  Home,
  Settings2,
  Ticket,
  User,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { BRAND } from "@/config/brand";
import type { Profile } from "@/lib/api";

export function canAccessCommunitiesAndRoles(user: Profile | null | undefined): boolean {
  return Boolean(
    user &&
      (user.is_superuser ||
        user.can_manage_roles ||
        user.permissions.includes("communities.manage") ||
        user.permissions.includes("roles.manage"))
  );
}

function getMobileRouteTitle(pathname: string): string {
  if (pathname === "/certificates" || pathname.startsWith("/certificates/")) {
    return "Certificates";
  }
  if (pathname === "/admin/communities" || pathname.startsWith("/admin/communities/")) {
    return "Communities & Roles";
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
  const showAdminAction =
    (pathname === "/communities" || pathname.startsWith("/communities/")) &&
    canAccessCommunitiesAndRoles(user);

  return (
    <header className="md:hidden sticky top-0 z-30 h-[56px] px-4 glass-mobile-header flex items-center justify-between gap-3">
      <h1 className="font-headline text-[20px] font-semibold text-on-surface tracking-tight leading-tight min-w-0 truncate">
        {title}
      </h1>
      {showAdminAction && (
        <Link
          href="/admin/communities"
          aria-label="Manage communities and roles"
          className="glass-mobile-pill-btn w-10 h-10 rounded-full flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform"
        >
          <Settings2 className="w-[18px] h-[18px]" aria-hidden="true" />
        </Link>
      )}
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
            active: matchesPath("/manage") || matchesPath("/admin/communities"),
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

  return (
    <nav
      aria-label="Mobile navigation"
      className={`md:hidden fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 right-3 z-40 max-w-[420px] mx-auto floating-tab-bar rounded-[28px] px-1.5 py-1.5 grid ${
        user ? "grid-cols-5" : "grid-cols-4"
      } items-center`}
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={tab.active ? "page" : undefined}
            className={`min-h-[44px] rounded-[22px] flex flex-col items-center justify-center gap-0.5 py-1 transition-all duration-150 ${
              tab.active
                ? "bg-[#1D4ED8]/12 text-primary border border-[#1D4ED8]/15"
                : "text-on-surface-muted hover:text-on-surface"
            }`}
          >
            <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
            <span
              className={`text-[10px] leading-none ${
                tab.active ? "font-semibold" : "font-medium"
              }`}
            >
              {tab.label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
