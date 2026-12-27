"use client";

import { useEffect, useState } from "react";

const SESSION_KEY = "passiffy_splash_shown";
const FADE_IN_MS = 300;
const HOLD_MS = 450;
const FADE_OUT_MS = 350;

type SplashPhase = "idle" | "enter" | "hold" | "exit" | "done";

export function SplashIntro() {
  const [phase, setPhase] = useState<SplashPhase>("idle");

  useEffect(() => {
    if (typeof window === "undefined") return;

    const prefersReducedMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    try {
      if (prefersReducedMotion) {
        window.sessionStorage.setItem(SESSION_KEY, "1");
        return;
      }
      if (window.sessionStorage.getItem(SESSION_KEY)) {
        return;
      }
    } catch {
      return;
    }

    setPhase("enter");

    let innerRafId = 0;
    const outerRafId = window.requestAnimationFrame(() => {
      innerRafId = window.requestAnimationFrame(() => {
        setPhase("hold");
      });
    });

    const persistTimer = window.setTimeout(() => {
      try {
        window.sessionStorage.setItem(SESSION_KEY, "1");
      } catch {
        // Ignore storage errors (e.g. restricted browsing contexts).
      }
    }, 100);

    const exitTimer = window.setTimeout(() => {
      setPhase("exit");
    }, FADE_IN_MS + HOLD_MS);

    const doneTimer = window.setTimeout(() => {
      setPhase("done");
    }, FADE_IN_MS + HOLD_MS + FADE_OUT_MS + 40);

    return () => {
      window.cancelAnimationFrame(outerRafId);
      if (innerRafId) {
        window.cancelAnimationFrame(innerRafId);
      }
      window.clearTimeout(persistTimer);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, []);

  if (phase === "idle" || phase === "done") {
    return null;
  }

  const isVisible = phase === "hold";

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[100] pointer-events-none flex items-center justify-center backdrop-blur-xl transition-opacity ease-out ${
        phase === "exit"
          ? "opacity-0 duration-[350ms]"
          : isVisible
            ? "opacity-100 duration-200"
            : "opacity-0 duration-200"
      }`}
      style={{
        background:
          "radial-gradient(circle at 20% 20%, rgba(219, 234, 254, 0.92) 0%, rgba(240, 247, 255, 0.94) 55%, rgba(255, 255, 255, 0.96) 100%)",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/icons/passiffy-wordmark.png"
        alt=""
        className={`h-10 sm:h-12 w-auto max-w-[70vw] object-contain select-none transition-all duration-300 ease-out will-change-[transform,opacity] ${
          isVisible || phase === "exit"
            ? "opacity-100 scale-100"
            : "opacity-0 scale-95"
        }`}
      />
    </div>
  );
}
