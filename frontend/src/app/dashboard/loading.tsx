import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function DashboardLoading() {
  return (
    <AppShell>
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading dashboard">
        <header className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </header>

        {/* 4-Column Stat Card Row */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="glass-panel rounded-md p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="w-9 h-9 rounded-md" />
              </div>
              <Skeleton className="h-8 w-16" />
              <Skeleton className="h-3.5 w-28" />
            </div>
          ))}
        </section>

        {/* Lower 2-Column Split */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 glass-panel rounded-md p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-4 w-14" />
            </div>
            <div className="flex flex-col gap-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded p-3.5 glass-input flex items-center justify-between gap-3"
                >
                  <div className="flex flex-col gap-2 flex-1 min-w-0">
                    <Skeleton className="h-4 w-52 max-w-full" />
                    <Skeleton className="h-3.5 w-40" />
                  </div>
                  <Skeleton className="h-6 w-20 rounded-sm shrink-0" />
                </div>
              ))}
            </div>
          </div>

          <div className="glass-panel rounded-md p-5 flex flex-col gap-3">
            <Skeleton className="h-5 w-44 mb-1" />
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-3 p-3 rounded glass-input"
              >
                <div className="flex items-center gap-2.5">
                  <Skeleton className="w-4 h-4 rounded-sm" />
                  <Skeleton className="h-4 w-28" />
                </div>
                <Skeleton className="h-5 w-8 rounded-sm" />
              </div>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
