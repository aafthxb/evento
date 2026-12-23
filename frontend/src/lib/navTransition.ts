let glideUntil = 0;

export function markMobileTabGlide(durationMs: number): void {
  glideUntil =
    typeof performance !== "undefined" ? performance.now() + durationMs : 0;
}

export function clearMobileTabGlide(): void {
  glideUntil = 0;
}

export function isMobileTabGliding(): boolean {
  return (
    typeof performance !== "undefined" && performance.now() < glideUntil
  );
}

export function deferDuringTabGlide(fn: () => void): () => void {
  if (
    typeof window === "undefined" ||
    !isMobileTabGliding() ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  ) {
    fn();
    return () => {};
  }

  let raf1 = 0;
  let raf2 = 0;
  let cancelled = false;

  raf1 = window.requestAnimationFrame(() => {
    if (cancelled) return;
    raf2 = window.requestAnimationFrame(() => {
      if (cancelled) return;
      fn();
    });
  });

  return () => {
    cancelled = true;
    if (raf1) window.cancelAnimationFrame(raf1);
    if (raf2) window.cancelAnimationFrame(raf2);
  };
}
