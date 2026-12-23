import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function CertificatesLoading() {
  return (
    <AppShell>
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading certificates">
        <header className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </header>

        {/* 3-Column Landscape Certificate Preview Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {Array.from({ length: 6 }).map((_, idx) => (
            <article
              key={idx}
              className="glass-panel rounded-md overflow-hidden flex flex-col justify-between"
            >
              <Skeleton className="w-full aspect-[16/10] rounded-none" />
              <div className="p-4 flex flex-col gap-2">
                <Skeleton className="h-5 w-4/5" />
                <Skeleton className="h-3.5 w-3/5" />
              </div>
              <footer className="px-4 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between gap-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-9 w-32 rounded" />
              </footer>
            </article>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
