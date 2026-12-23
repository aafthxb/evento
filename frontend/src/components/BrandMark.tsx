import Link from "next/link";
import { BRAND } from "@/config/brand";

interface BrandMarkProps {
  compact?: boolean;
  showLocation?: boolean;
  href?: string;
}

export function BrandMark({
  compact = false,
  showLocation = true,
  href = "/",
}: BrandMarkProps) {
  const content = (
    <span className="inline-flex items-center gap-2.5 min-w-0">
      <span
        className="w-9 h-9 rounded-[9px] bg-primary text-on-primary font-headline font-bold text-[14px] tracking-tight flex items-center justify-center shrink-0 shadow-[0_4px_12px_rgba(29,78,216,0.28)]"
        aria-hidden="true"
      >
        {BRAND.monogram}
      </span>
      {!compact && (
        <span className="flex flex-col min-w-0">
          <span className="font-headline text-headline-md text-on-surface leading-tight truncate">
            {BRAND.name}
          </span>
          {showLocation && (
            <span className="font-body text-body-sm text-on-surface-muted leading-tight truncate">
              {BRAND.location}
            </span>
          )}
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
