"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Award,
  CalendarCheck,
  Compass,
  LayoutDashboard,
  Menu,
  Ticket,
  User,
  Users,
  X,
} from "lucide-react";

import { BrandMark } from "@/components/BrandMark";

const MOBILE_TABS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/", label: "Events", icon: Compass },
  { href: "/tickets", label: "Tickets", icon: Ticket },
];

const MORE_DRAWER_LINKS = [
  { href: "/manage", label: "Managed Events", icon: CalendarCheck },
  { href: "/certificates", label: "Certificates", icon: Award },
  { href: "/admin/communities", label: "Communities & Roles", icon: Users },
  { href: "/register", label: "Profile & Account", icon: User },
];

export function MobileTopBar() {
  return (
    <header className="md:hidden sticky top-0 z-30 glass-sidebar border-b border-white/40 px-4 py-2.5 flex items-center justify-between">
      <BrandMark showLocation={false} />
      <div className="flex items-center gap-2">
        <Link
          href="/communities"
          className="px-2.5 py-1.5 rounded-full glass-input text-label-sm font-label text-on-surface-secondary hover:text-primary transition-all duration-300 ease-out min-h-[34px] inline-flex items-center"
        >
          Communities
        </Link>
      </div>
    </header>
  );
}

export function MobileTabBar() {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  const isMoreActive = MORE_DRAWER_LINKS.some((item) => isActive(item.href));

  return (
    <>
      {drawerOpen && (
        <div className="md:hidden fixed inset-0 z-40 flex flex-col justify-end">
          <div
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-on-surface/25 backdrop-blur-sm animate-backdrop-fade"
          />
          <div
            role="dialog"
            aria-label="More navigation"
            className="relative z-10 mx-3 mb-20 glass-modal rounded-lg p-3 flex flex-col gap-1 animate-fade-in-up"
          >
            <div className="flex items-center justify-between px-2 py-1.5 border-b border-white/40 mb-1">
              <span className="font-label text-label-sm font-semibold text-on-surface-secondary uppercase tracking-wider">
                Workspace &amp; Tools
              </span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
                className="w-8 h-8 rounded-full glass-input flex items-center justify-center text-on-surface-secondary hover:text-on-surface"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            {MORE_DRAWER_LINKS.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setDrawerOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-md font-label text-label-md transition-all duration-300 ease-out ${
                    active
                      ? "bg-primary-container/85 border border-white/40 text-primary font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]"
                      : "text-on-surface-secondary hover:bg-surface/65 hover:text-on-surface"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 glass-bottom-bar pb-safe"
      >
        <div className="grid grid-cols-4 h-16">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = isActive(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 font-label text-[11px] transition-all duration-300 ease-out ${
                  active ? "text-primary font-semibold" : "text-on-surface-muted"
                }`}
              >
                <span
                  className={`px-3 py-1 rounded-full transition-all duration-300 ease-out ${
                    active
                      ? "bg-primary-container/85 border border-white/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]"
                      : ""
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </span>
                <span>{tab.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            aria-expanded={drawerOpen}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 font-label text-[11px] transition-all duration-300 ease-out ${
              drawerOpen || isMoreActive ? "text-primary font-semibold" : "text-on-surface-muted"
            }`}
          >
            <span
              className={`px-3 py-1 rounded-full transition-all duration-300 ease-out ${
                drawerOpen || isMoreActive
                  ? "bg-primary-container/85 border border-white/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]"
                  : ""
              }`}
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </span>
            <span>More</span>
          </button>
        </div>
      </nav>
    </>
  );
}
