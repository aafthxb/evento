import Link from "next/link";

interface BrandMarkProps {
  compact?: boolean;
  showLocation?: boolean;
  href?: string;
}

export function BrandMark({
  compact = false,
  href = "/",
}: BrandMarkProps) {
  const content = compact ? (
    <img
      src="/icons/icon-192.png"
      alt="Passiffy"
      width={36}
      height={36}
      className="w-9 h-9 rounded-[9px] object-contain shrink-0"
    />
  ) : (
    <img
      src="/icons/passiffy-wordmark.png"
      alt="Passiffy"
      className="h-9 w-auto object-contain block shrink-0"
    />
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
