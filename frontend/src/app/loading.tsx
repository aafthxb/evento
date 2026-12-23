import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function ExploreLoading() {
  return (
    <AppShell>
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading events">
        {/* Header Row */}
        <header className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-52" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </header>

        {/* Single Toolbar Row */}
        <section
          aria-label="Loading event filters"
          className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-4"
        >
          <div className="inline-flex self-start sm:self-auto items-center p-1 rounded glass-subtle border border-border-subtle gap-1">
            <Skeleton className="h-9 w-22 rounded-sm" />
            <Skeleton className="h-9 w-24 rounded-sm" />
            <Skeleton className="h-9 w-18 rounded-sm" />
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
            <Skeleton className="h-9 w-full sm:w-60 rounded" />
            <Skeleton className="h-9 w-40 rounded" />
            <Skeleton className="h-9 w-24 rounded" />
          </div>
        </section>

        {/* 3-Column Event Card Grid */}
        <section aria-label="Loading campus events grid">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 items-stretch">
            {Array.from({ length: 6 }).map((_, idx) => (
              <article
                key={idx}
                className="glass-panel rounded-md overflow-hidden flex flex-col justify-between h-full"
              >
                <Skeleton className="w-full aspect-[16/10] rounded-none" />

                <div className="p-4 flex flex-col gap-2 flex-1">
                  <Skeleton className="h-3.5 w-36" />
                  <Skeleton className="h-5 w-4/5" />
                  <Skeleton className="h-4 w-3/5" />
                </div>

                <footer className="px-4 py-3 border-t border-border-footer flex items-center justify-between gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 w-16" />
                </footer>
              </article>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
