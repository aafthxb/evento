import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";

export interface MobileHeaderProps {
  title?: string;
  leading?: ReactNode;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
  rightAction?: ReactNode;
  subContent?: ReactNode;
  className?: string;
}

export function MobileHeader({
  title,
  leading,
  subtitle,
  backHref,
  backLabel = "Back",
  rightAction,
  subContent,
  className = "",
}: MobileHeaderProps) {
  return (
    <header
      className={`md:hidden sticky top-0 z-30 -mx-4 sm:-mx-6 pt-[env(safe-area-inset-top)] glass-mobile-header ${className}`}
    >
      <div className="h-14 px-4 sm:px-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {backHref && (
            <Link
              href={backHref}
              aria-label={backLabel}
              className="w-8 h-8 -ml-1.5 rounded-full flex items-center justify-center text-slate-700 hover:text-slate-900 active:bg-slate-900/5 shrink-0 transition-colors touch-manipulation"
            >
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </Link>
          )}
          {leading && <div className="min-w-0 flex items-center shrink-0">{leading}</div>}
          {(title || subtitle) && (
            <div className="min-w-0 flex-1 flex flex-col justify-center">
              {title && (
                <h1 className="font-headline text-[16px] font-semibold tracking-[-0.01em] text-slate-900 leading-none truncate">
                  {title}
                </h1>
              )}
              {subtitle && (
                <p className="text-[11px] font-medium text-slate-500 leading-tight mt-0.5 truncate">
                  {subtitle}
                </p>
              )}
            </div>
          )}
        </div>
        {rightAction && (
          <div className="max-w-[42vw] shrink-0 flex items-center justify-end whitespace-nowrap">
            {rightAction}
          </div>
        )}
      </div>
      {subContent}
    </header>
  );
}
