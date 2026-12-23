import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";

export interface MobileHeaderProps {
  title: string;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
  rightAction?: ReactNode;
  subContent?: ReactNode;
  className?: string;
}

export function MobileHeader({
  title,
  subtitle,
  backHref,
  backLabel = "Back",
  rightAction,
  subContent,
  className = "",
}: MobileHeaderProps) {
  return (
    <header
      className={`md:hidden sticky top-0 z-30 -mx-4 sm:-mx-6 glass-mobile-header ${className}`}
    >
      <div className="h-[56px] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {backHref && (
            <Link
              href={backHref}
              aria-label={backLabel}
              className="glass-mobile-pill-btn w-10 h-10 rounded-full flex items-center justify-center text-on-surface shrink-0 active:scale-95 transition-transform"
            >
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </Link>
          )}
          <div className="min-w-0 flex-1">
            <h1
              className={`font-headline ${
                backHref ? "text-[18px]" : "text-[20px]"
              } font-semibold text-on-surface tracking-tight leading-tight truncate`}
            >
              {title}
            </h1>
            {subtitle && (
              <p className="text-[11px] font-medium text-on-surface-secondary leading-tight truncate">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {rightAction && (
          <div className="shrink-0 flex items-center">{rightAction}</div>
        )}
      </div>
      {subContent}
    </header>
  );
}
