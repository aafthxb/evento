import Link from "next/link";
import { BRAND } from "@/config/brand";

interface BrandMarkProps {
  compact?: boolean;
  showLocation?: boolean;
  href?: string;
}

export function BrandMark({
  compact = false,
  href = "/",
}: BrandMarkProps) {
  const content = (
    <span className="inline-flex items-center gap-2.5 min-w-0">
      <span
        className="w-9 h-9 rounded-[9px] bg-slate-900 text-white border border-slate-700/60 font-headline font-bold text-[15px] tracking-tight flex items-center justify-center shrink-0 shadow-[0_4px_12px_rgba(15,23,42,0.18)]"
        aria-hidden="true"
      >
        {BRAND.monogram}
      </span>
      {!compact && (
        <span className="flex items-center min-w-0">
          <span className="font-headline text-headline-md text-on-surface leading-none truncate">
            {BRAND.name}
          </span>
        </span>
      )}
    </span>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
      >
        {content}
      </Link>
    );
  }

  return content;
}
