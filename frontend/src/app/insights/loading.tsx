import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function InsightsLoading() {
  return (
    <AppShell>
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading insights">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-8 w-36" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Skeleton className="h-10 w-64 rounded-md" />
            <Skeleton className="h-10 w-44 rounded-md" />
            <Skeleton className="h-10 w-32 rounded-md" />
          </div>
        </header>

        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="glass-panel rounded-lg p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="w-9 h-9 rounded-md" />
              </div>
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-3.5 w-24" />
            </div>
          ))}
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 glass-panel rounded-lg p-5 flex flex-col gap-4">
            <Skeleton className="h-5 w-52" />
            <Skeleton className="h-60 w-full rounded-md" />
          </div>
          <div className="glass-panel rounded-lg p-5 flex flex-col gap-4">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-60 w-full rounded-md" />
          </div>
        </section>
      </div>
    </AppShell>
  );
}
