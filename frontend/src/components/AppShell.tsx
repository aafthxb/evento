"use client";

import type { ReactNode } from "react";

import { useAuth } from "@/components/AuthProvider";
import { MobileTabBar, MobileTopBar } from "@/components/MobileTabBar";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { Sidebar } from "@/components/Sidebar";

interface AppShellProps {
  children: ReactNode;
  hideMobileTopBar?: boolean;
}

export function AppShell({ children, hideMobileTopBar = false }: AppShellProps) {
  const { user, authLoading } = useAuth();

  return (
    <div className="relative min-h-screen w-full flex flex-col md:flex-row">
      {/* Ambient diffused radial glow blobs behind main content for liquid glass refraction */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden -z-10"
      >
        <div
          className="absolute -top-24 left-[12%] h-[420px] w-[420px] rounded-full blur-3xl opacity-[0.10]"
          style={{ background: "radial-gradient(circle, var(--brand-primary, #1D4ED8) 0%, transparent 70%)" }}
        />
        <div
          className="absolute top-[28%] right-[6%] h-[380px] w-[380px] rounded-full blur-3xl opacity-[0.11]"
          style={{ background: "radial-gradient(circle, #3B82F6 0%, transparent 70%)" }}
        />
        <div
          className="absolute -bottom-24 left-[36%] h-[440px] w-[440px] rounded-full blur-3xl opacity-[0.09]"
          style={{ background: "radial-gradient(circle, var(--brand-primary-hover, #1E40AF) 0%, transparent 70%)" }}
        />
      </div>

      <Sidebar user={user} authLoading={authLoading} />
      {!hideMobileTopBar && <MobileTopBar />}
      <main className="relative flex-1 min-w-0 bg-transparent md:overflow-y-auto [scrollbar-gutter:stable] pb-28 md:pb-8">
        <div
          className={`max-w-6xl mx-auto px-4 sm:px-6 md:px-8 ${
            hideMobileTopBar ? "pt-0 pb-4 md:py-8" : "py-4 md:py-8"
          } md:animate-fade-in-up`}
        >
          {children}
        </div>
      </main>
      <MobileTabBar />
      <PwaInstallPrompt />
    </div>
  );
}
