import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function TicketsLoading() {
  return (
    <AppShell>
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading tickets">
        <header className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-36" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </header>

        {/* Segmented Status Tabs */}
        <div className="inline-flex self-start items-center p-1 rounded glass-subtle border border-border-subtle gap-1">
          <Skeleton className="h-8 w-28 rounded-sm" />
          <Skeleton className="h-8 w-36 rounded-sm" />
          <Skeleton className="h-8 w-20 rounded-sm" />
        </div>

        {/* Horizontal Ticket-Stub Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {Array.from({ length: 4 }).map((_, idx) => (
            <article
              key={idx}
              className="glass-panel rounded-md overflow-hidden flex flex-col justify-between"
            >
              <div className="p-5 flex items-start justify-between gap-4">
                <div className="flex flex-col gap-2.5 flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-5 w-20 rounded-sm" />
                    <Skeleton className="h-4 w-24" />
                  </div>
                  <Skeleton className="h-6 w-56 max-w-full" />
                  <Skeleton className="h-4 w-64 max-w-full" />
                  <div className="flex items-center gap-3 pt-1">
                    <Skeleton className="h-3.5 w-24" />
                    <Skeleton className="h-3.5 w-20" />
                    <Skeleton className="h-3.5 w-20" />
                  </div>
                </div>
                <Skeleton className="w-[106px] h-[106px] rounded shrink-0" />
              </div>
              <footer className="px-5 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between gap-2">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-4 w-28" />
              </footer>
            </article>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
