"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Download, Share, X } from "lucide-react";

import { BRAND } from "@/config/brand";

const DISMISS_KEY = "evento_pwa_prompt_dismissed_at";
const DISMISS_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean(nav.standalone)
  );
}

function isIosSafari(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isWebKit = /WebKit/.test(ua);
  const isNotOther = !/CriOS|FxiOS|OPiOS|EdgiOS/.test(ua);
  return isIos && isWebKit && isNotOther;
}

function wasRecentlyDismissed(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < DISMISS_DURATION_MS;
  } catch {
    return false;
  }
}

export function PwaInstallPrompt() {
  const pathname = usePathname();
  const hiddenRoute =
    pathname === "/register" ||
    pathname.startsWith("/register/") ||
    pathname === "/reset-password" ||
    pathname.startsWith("/reset-password/");

  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosBanner, setShowIosBanner] = useState(false);

  useEffect(() => {
    if (hiddenRoute) return;

    let cancelled = false;
    let idleId: number | null = null;
    let timeoutId: number | null = null;
    let listening = false;

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const run = () => {
      if (cancelled || isStandaloneMode() || wasRecentlyDismissed()) return;

      if (isIosSafari()) {
        setShowIosBanner(true);
      }

      listening = true;
      window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === "function") {
      idleId = win.requestIdleCallback(run, { timeout: 1200 });
    } else {
      timeoutId = window.setTimeout(run, 400);
    }

    return () => {
      cancelled = true;
      if (idleId !== null && typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(idleId);
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      if (listening) {
        window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      }
    };
  }, [hiddenRoute]);

  const dismiss = () => {
    setShowIosBanner(false);
    setDeferredPrompt(null);
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      await deferredPrompt.userChoice;
    } finally {
      setDeferredPrompt(null);
    }
  };

  if (hiddenRoute || (!deferredPrompt && !showIosBanner)) {
    return null;
  }

  return (
    <aside
      aria-label="Install Passiffy app"
      className="fixed bottom-[88px] md:bottom-5 right-4 left-4 md:left-auto md:max-w-sm z-50 glass-panel rounded-md p-3.5 border border-border-strong flex items-start gap-3 shadow-lg"
    >
      <span className="w-9 h-9 rounded-[9px] bg-slate-900 text-white border border-slate-700/60 font-headline font-bold text-sm flex items-center justify-center shrink-0">
        {BRAND.monogram}
      </span>

      <div className="flex-1 min-w-0">
        <div className="font-headline text-headline-sm text-on-surface leading-tight">
          Install Passiffy
        </div>
        {deferredPrompt ? (
          <>
            <p className="font-body text-[12px] text-on-surface-secondary mt-0.5">
              Keep your QR tickets ready offline with one-tap launch.
            </p>
            <button
              type="button"
              onClick={handleInstallClick}
              className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Install App</span>
            </button>
          </>
        ) : (
          <p className="font-body text-[12px] text-on-surface-secondary mt-0.5">
            Tap{" "}
            <Share
              className="inline w-3.5 h-3.5 text-primary align-text-bottom"
              aria-hidden="true"
            />{" "}
            <strong>Share</strong> and choose <strong>Add to Home Screen</strong>{" "}
            for offline QR access.
          </p>
        )}
      </div>

      <button
        type="button"
        aria-label="Dismiss install prompt"
        onClick={dismiss}
        className="w-7 h-7 rounded hover:bg-surface-subtle inline-flex items-center justify-center text-on-surface-muted shrink-0"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </aside>
  );
}
