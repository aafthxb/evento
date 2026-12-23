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
      className={`md:hidden sticky top-0 z-30 -mx-4 sm:-mx-6 pt-[env(safe-area-inset-top)] bg-[#EAF3FF]/75 backdrop-blur-md border-b border-white/60 ${className}`}
    >
      <div className="h-14 px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {backHref && (
            <Link
              href={backHref}
              aria-label={backLabel}
              className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-slate-800 shrink-0 active:scale-95 transition-transform"
            >
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </Link>
          )}
          <div className="min-w-0 flex-1 flex flex-col justify-center">
            <h1 className="font-headline text-[18px] font-semibold tracking-tight text-slate-900 leading-tight truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="text-[11px] text-slate-500 leading-tight truncate">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {rightAction && (
          <div className="w-9 h-9 shrink-0 flex items-center justify-center">
            {rightAction}
          </div>
        )}
      </div>
      {subContent}
    </header>
  );
}
