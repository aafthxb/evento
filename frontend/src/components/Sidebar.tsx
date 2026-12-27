"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type MouseEvent } from "react";
import {
  Award,
  Bug,
  CalendarCheck,
  ChevronsUpDown,
  Compass,
  LayoutDashboard,
  ScrollText,
  Shield,
  Ticket,
  UserCircle2,
  UserPlus,
  Users,
} from "lucide-react";

import { BrandMark } from "@/components/BrandMark";
import { BRAND } from "@/config/brand";
import type { Profile } from "@/lib/api";
import {
  canCreateAccounts,
  canManageCommunities,
  canViewAuditLogs,
  canViewUserDirectory,
  canViewManagedEvents,
} from "@/lib/permissions";

interface NavItem {
  href: string;
  label: string;
  icon: typeof Compass;
}

const PRIMARY_NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/", label: "Explore Events", icon: Compass },
  { href: "/tickets", label: "My Tickets", icon: Ticket },
  { href: "/certificates", label: "Certificates", icon: Award },
];

const ORGANIZER_NAV: NavItem[] = [
  { href: "/manage", label: "Managed Events", icon: CalendarCheck },
];

const CREATE_ACCOUNT_ADMIN_NAV_ITEM: NavItem = {
  href: "/accounts",
  label: "Create Account",
  icon: UserPlus,
};

const COMMUNITIES_ADMIN_NAV_ITEM: NavItem = {
  href: "/communities",
  label: "Communities",
  icon: Users,
};

const ROLES_ADMIN_NAV_ITEM: NavItem = {
  href: "/roles",
  label: "Roles & Access",
  icon: Shield,
};

const AUDIT_LOGS_ADMIN_NAV_ITEM: NavItem = {
  href: "/logs",
  label: "Logs",
  icon: ScrollText,
};

const REPORT_BUG_NAV_ITEM: NavItem = {
  href: "/report-bug",
  label: "Report a Bug",
  icon: Bug,
};

interface SidebarProps {
  user: Profile | null;
  authLoading?: boolean;
}

export function Sidebar({ user, authLoading = false }: SidebarProps) {
  const pathname = usePathname();
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  const activePath = pendingHref ?? pathname;

  const isActive = (href: string) =>
    href === "/" ? activePath === "/" : activePath === href || activePath.startsWith(`${href}/`);

  const handleNavClick = (href: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    const targetPath = href.split("?")[0];
    if (targetPath !== pathname) {
      setPendingHref(targetPath);
    }
  };

  const initials = user?.full_name
    ? user.full_name
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() || "")
        .join("")
    : BRAND.monogram;

  const userSubtitle = user
    ? user.academic_label || user.base_role.replace("_", " ")
    : BRAND.copy.guestMeta;

  const organizerItems: NavItem[] = [
    ...(user || !authLoading || canViewManagedEvents(user) ? ORGANIZER_NAV : []),
    ...(canCreateAccounts(user) ? [CREATE_ACCOUNT_ADMIN_NAV_ITEM] : []),
    ...(canManageCommunities(user) ? [COMMUNITIES_ADMIN_NAV_ITEM] : []),
    ...(canViewUserDirectory(user) ? [ROLES_ADMIN_NAV_ITEM] : []),
    ...(canViewAuditLogs(user) ? [AUDIT_LOGS_ADMIN_NAV_ITEM] : []),
  ];

  const renderNavItems = (items: NavItem[]) =>
    items.map((item) => {
      const Icon = item.icon;
      const active = isActive(item.href);
      return (
        <Link
          key={item.href}
          href={item.href}
          prefetch={true}
          onClick={handleNavClick(item.href)}
          aria-current={active ? "page" : undefined}
          className={`flex items-center gap-gutter-md px-gutter-md py-2.5 rounded-md font-label text-label-lg transition-all duration-300 ease-out ${
            active
              ? "bg-primary-container/85 backdrop-blur-md border border-white/40 shadow-[0_2px_10px_rgba(29,78,216,0.10),inset_0_1px_0_rgba(255,255,255,0.65)] text-primary font-semibold"
              : "border border-transparent text-on-surface-secondary hover:bg-surface/65 hover:border-white/40 hover:text-on-surface hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.5)]"
          }`}
        >
          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{item.label}</span>
        </Link>
      );
    });

  return (
    <>
      {pendingHref && (
        <div
          aria-hidden="true"
          className="fixed top-0 inset-x-0 z-50 h-[2px] pointer-events-none overflow-hidden bg-primary-container/50"
        >
          <div className="h-full w-1/3 bg-primary animate-nav-progress" />
        </div>
      )}
      <aside className="hidden md:flex w-[240px] h-screen shrink-0 sticky top-0 flex-col justify-between glass-sidebar border-r border-border-sidebar overflow-hidden">
        <div className="flex flex-col">
          {/* Top Brand Block */}
          <div className="px-gutter-lg pt-gutter-xl pb-gutter-lg border-b border-slate-200/50">
            <BrandMark />
          </div>

          {/* Navigation Links */}
          <nav aria-label="Main navigation" className="mt-6 px-gutter-md flex flex-col gap-1">
            {renderNavItems(PRIMARY_NAV)}

            <hr className="my-5 border-t border-border-sidebar" />

            {renderNavItems(organizerItems)}
          </nav>
        </div>

        {/* Bottom Utility Link & Anchored Profile Footer */}
        <div className="mt-auto">
          <div className="px-gutter-md pb-2">
            {renderNavItems([REPORT_BUG_NAV_ITEM])}
          </div>
          <div className="border-t border-border-sidebar p-3">
          {authLoading ? (
            <div
              aria-busy="true"
              aria-label="Loading profile"
              className="w-full flex items-center justify-between gap-2 rounded p-1.5"
            >
              <span className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="w-8 h-8 rounded-full bg-slate-200/70 animate-pulse shrink-0" />
                <span className="flex flex-col gap-1.5 min-w-0 flex-1">
                  <span className="h-3.5 w-24 rounded bg-slate-200/70 animate-pulse" />
                  <span className="h-2.5 w-16 rounded bg-slate-200/60 animate-pulse" />
                </span>
              </span>
            </div>
          ) : (
            <Link
              href={user ? "/profile" : "/register?mode=login"}
              prefetch={true}
              onClick={handleNavClick(user ? "/profile" : "/register")}
              className="w-full flex items-center justify-between gap-2 rounded p-1.5 hover:bg-surface-subtle transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-primary-container border border-border-strong text-primary font-label text-label-sm font-semibold flex items-center justify-center shrink-0 overflow-hidden">
                  {user?.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.avatar_url}
                      alt={user.full_name}
                      className="w-full h-full object-cover"
                    />
                  ) : user ? (
                    initials
                  ) : (
                    <UserCircle2 className="w-4 h-4" aria-hidden="true" />
                  )}
                </span>
                <span className="flex flex-col min-w-0">
                  <span className="font-label text-label-md font-semibold text-on-surface leading-tight truncate">
                    {user ? user.full_name : BRAND.copy.guestLabel}
                  </span>
                  <span className="font-body text-[11px] text-on-surface-muted leading-tight truncate">
                    {userSubtitle}
                  </span>
                </span>
              </span>
              <ChevronsUpDown className="w-4 h-4 text-on-surface-muted shrink-0" aria-hidden="true" />
            </Link>
          )}
          </div>
        </div>
      </aside>
    </>
  );
}
