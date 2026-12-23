"use client";

import { useEffect, useState, type ReactNode } from "react";

import { MobileTabBar, MobileTopBar } from "@/components/MobileTabBar";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { Sidebar } from "@/components/Sidebar";
import { authApi, getAccessToken, type Profile } from "@/lib/api";

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const [user, setUser] = useState<Profile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    let active = true;
    if (!getAccessToken()) {
      setAuthLoading(false);
      return;
    }
    authApi
      .me()
      .then((profile) => {
        if (active) setUser(profile);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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
      <MobileTopBar />
      <main className="relative flex-1 min-w-0 bg-transparent overflow-y-auto [scrollbar-gutter:stable] pb-24 md:pb-8">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 md:px-8 py-6 md:py-8 animate-fade-in-up">
          {children}
        </div>
      </main>
      <MobileTabBar />
      <PwaInstallPrompt />
    </div>
  );
}
