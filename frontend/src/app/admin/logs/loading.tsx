import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function AdminLogsLoading() {
  return (
    <AppShell>
      <div
        className="flex flex-col gap-6"
        aria-busy="true"
        aria-label="Loading audit logs"
      >
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
          <Skeleton className="h-10 w-28 rounded" />
        </header>

        <section className="glass-panel rounded-md p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          <Skeleton className="h-10 w-full rounded" />
          <Skeleton className="h-10 w-full rounded" />
          <Skeleton className="h-10 w-full rounded" />
        </section>

        <section className="glass-panel rounded-md overflow-hidden p-5 flex flex-col gap-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="flex items-center justify-between gap-4 py-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-5 w-28 rounded-sm" />
              <Skeleton className="h-4 w-52 flex-1" />
            </div>
          ))}
        </section>
      </div>
    </AppShell>
  );
}
