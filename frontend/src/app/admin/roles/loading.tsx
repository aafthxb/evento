import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function AdminRolesLoading() {
  return (
    <AppShell>
      <div
        className="flex flex-col gap-6"
        aria-busy="true"
        aria-label="Loading roles and access"
      >
        {/* Header with secondary Communities link & + Add Role button */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-10 w-36 rounded" />
            <Skeleton className="h-10 w-28 rounded" />
          </div>
        </header>

        {/* RBAC Roles Table Card */}
        <section className="glass-panel rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
            <Skeleton className="h-5 w-52" />
            <Skeleton className="h-8 w-28 rounded" />
          </div>
          <div className="p-5 flex flex-col gap-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="flex items-center justify-between gap-4 py-2">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <Skeleton className="w-8 h-8 rounded shrink-0" />
                  <div className="flex flex-col gap-1.5 flex-1">
                    <Skeleton className="h-4 w-40 max-w-full" />
                    <Skeleton className="h-3 w-28 max-w-full" />
                  </div>
                </div>
                <Skeleton className="h-5 w-16 rounded-sm" />
                <Skeleton className="h-8 w-36 rounded" />
              </div>
            ))}
          </div>
        </section>

        {/* Assigned User Roles Table Card */}
        <section className="glass-panel rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-4 w-24" />
          </div>
          <div className="p-5 flex flex-col gap-3">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="flex items-center justify-between gap-4 py-2">
                <div className="flex flex-col gap-1.5 flex-1">
                  <Skeleton className="h-4 w-44 max-w-full" />
                  <Skeleton className="h-3 w-52 max-w-full" />
                </div>
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-8 w-24 rounded" />
              </div>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
