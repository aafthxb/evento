"use client";

import { useEffect, useState } from "react";

const SESSION_KEY = "passiffy_splash_shown";
const PULSE_MS = 700;
const HOLD_MS = 200;
const FADE_OUT_MS = 350;

type SplashPhase = "playing" | "exit" | "done";

export function SplashIntro() {
  const [phase, setPhase] = useState<SplashPhase>("playing");

  useEffect(() => {
    if (typeof window === "undefined") return;

    const skipByClass = document.documentElement.classList.contains("skip-splash");
    const prefersReducedMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let alreadyShown = false;
    try {
      alreadyShown = Boolean(window.sessionStorage.getItem(SESSION_KEY));
    } catch {
      setPhase("done");
      return;
    }

    if (skipByClass || prefersReducedMotion || alreadyShown) {
      try {
        if (prefersReducedMotion && !alreadyShown) {
          window.sessionStorage.setItem(SESSION_KEY, "1");
        }
      } catch {
        // Ignore storage errors (e.g. restricted browsing contexts).
      }
      setPhase("done");
      return;
    }

    const persistTimer = window.setTimeout(() => {
      try {
        window.sessionStorage.setItem(SESSION_KEY, "1");
      } catch {
        // Ignore storage errors (e.g. restricted browsing contexts).
      }
    }, 100);

    const exitTimer = window.setTimeout(() => {
      setPhase("exit");
    }, PULSE_MS + HOLD_MS);

    const doneTimer = window.setTimeout(() => {
      setPhase("done");
    }, PULSE_MS + HOLD_MS + FADE_OUT_MS + 40);

    return () => {
      window.clearTimeout(persistTimer);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, []);

  if (phase === "done") {
    return null;
  }

  return (
    <div
      data-splash-overlay=""
      aria-hidden="true"
      className={`fixed inset-0 z-[100] pointer-events-none flex items-center justify-center backdrop-blur-xl transition-opacity duration-[350ms] ease-out ${
        phase === "exit" ? "opacity-0" : "opacity-100"
      }`}
      style={{
        background:
          "radial-gradient(circle at 20% 20%, rgba(219, 234, 254, 0.98) 0%, rgba(240, 247, 255, 0.98) 55%, rgba(255, 255, 255, 0.99) 100%)",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/icons/passiffy-wordmark.png"
        alt=""
        className="h-12 sm:h-14 md:h-16 w-auto max-w-[78vw] object-contain select-none splash-logo-pulse will-change-[transform,opacity]"
      />
    </div>
  );
}
