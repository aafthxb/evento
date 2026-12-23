import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function ManageLoading() {
  return (
    <AppShell>
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading managed events">
        {/* Header with Filter Dropdown & + New Event Button */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Skeleton className="h-10 w-36 rounded" />
            <Skeleton className="h-10 w-32 rounded" />
          </div>
        </header>

        {/* Stacked Event Management Rows */}
        <div className="flex flex-col gap-3">
          {Array.from({ length: 5 }).map((_, idx) => (
            <article
              key={idx}
              className="glass-panel rounded-md p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex flex-col gap-2 flex-1 min-w-[220px]">
                <Skeleton className="h-5 w-60 max-w-full" />
                <Skeleton className="h-4 w-48 max-w-full" />
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <Skeleton className="h-6 w-24 rounded-sm" />
                <Skeleton className="h-9 w-24 rounded" />
              </div>
            </article>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
