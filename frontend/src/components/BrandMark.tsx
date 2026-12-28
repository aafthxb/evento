import Link from "next/link";

interface BrandMarkProps {
  compact?: boolean;
  showLocation?: boolean;
  href?: string;
  imgClassName?: string;
}

export function BrandMark({
  compact = false,
  href = "/",
  imgClassName,
}: BrandMarkProps) {
  const content = compact ? (
    <img
      src="/icons/icon-192.png"
      alt="Passiffy"
      width={36}
      height={36}
      className={`rounded-[9px] object-contain shrink-0 ${imgClassName ?? "w-9 h-9"}`}
    />
  ) : (
    <img
      src="/icons/passiffy-wordmark.png"
      alt="Passiffy"
      width={3454}
      height={1148}
      className={`w-auto object-contain block shrink-0 ${imgClassName ?? "h-9"}`}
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
