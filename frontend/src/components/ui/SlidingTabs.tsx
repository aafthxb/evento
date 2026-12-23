"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export interface SlidingTabOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SlidingTabsProps<T extends string> {
  options: readonly SlidingTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  role?: "tablist" | "radiogroup" | "group";
  fullWidth?: boolean;
  disabled?: boolean;
  className?: string;
  buttonClassName?: string;
  pillClassName?: string;
  activeTextClassName?: string;
  inactiveTextClassName?: string;
}

export function SlidingTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  role = "tablist",
  fullWidth = false,
  disabled = false,
  className = "",
  buttonClassName = "px-3 py-1.5 min-h-[34px] font-label text-label-sm shrink-0 whitespace-nowrap",
  pillClassName = "bg-surface/85 backdrop-blur-md border border-white/40 shadow-[0_2px_8px_rgba(29,78,216,0.08),inset_0_1px_0_rgba(255,255,255,0.65)] rounded-md",
  activeTextClassName = "text-on-surface font-semibold",
  inactiveTextClassName = "text-on-surface-secondary hover:text-on-surface",
}: SlidingTabsProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Partial<Record<T, HTMLButtonElement | null>>>({});
  const [pillStyle, setPillStyle] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });

  useEffect(() => {
    const updatePill = () => {
      const activeEl = tabRefs.current[value];
      if (!activeEl) return;
      setPillStyle({
        left: activeEl.offsetLeft,
        width: activeEl.offsetWidth,
      });
    };

    updatePill();

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updatePill);
      if (containerRef.current) {
        resizeObserver.observe(containerRef.current);
      }
      const activeEl = tabRefs.current[value];
      if (activeEl) {
        resizeObserver.observe(activeEl);
      }
    }

    window.addEventListener("resize", updatePill);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updatePill);
    };
  }, [value, options.length]);

  const itemRole = role === "tablist" ? "tab" : role === "radiogroup" ? "radio" : undefined;

  return (
    <div
      ref={containerRef}
      role={role}
      aria-label={ariaLabel}
      style={
        fullWidth
          ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }
          : undefined
      }
      className={`relative ${
        fullWidth ? "grid w-full gap-1" : "inline-flex items-center gap-1"
      } p-1 rounded-md glass-subtle ${className}`}
    >
      <span
        aria-hidden="true"
        style={{
          transform: `translateX(${pillStyle.left}px)`,
          width: `${pillStyle.width}px`,
          opacity: pillStyle.width > 0 ? 1 : 0,
        }}
        className={`pointer-events-none absolute left-0 top-1 bottom-1 transition-transform duration-200 ease-out ${pillClassName}`}
      />
      {options.map((option) => {
        const selected = value === option.value;
        const isDisabled = disabled || option.disabled;
        return (
          <button
            key={option.value}
            ref={(el) => {
              tabRefs.current[option.value] = el;
            }}
            type="button"
            role={itemRole}
            aria-selected={role === "tablist" ? selected : undefined}
            aria-checked={role === "radiogroup" ? selected : undefined}
            disabled={isDisabled}
            onClick={() => onChange(option.value)}
            className={`relative z-10 shrink-0 rounded-md transition-colors duration-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60 ${buttonClassName} ${
              selected ? activeTextClassName : inactiveTextClassName
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
