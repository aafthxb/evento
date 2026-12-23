import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";

export default function AdminAccountsLoading() {
  return (
    <AppShell>
      <div
        className="flex flex-col gap-6"
        aria-busy="true"
        aria-label="Loading account provisioning"
      >
        <header className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-52" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </header>
        <Skeleton className="h-11 w-72 max-w-full rounded-md" />
        <section className="glass-panel rounded-md p-6 flex flex-col gap-4">
          <Skeleton className="h-11 w-full rounded" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Skeleton className="h-11 w-full rounded" />
            <Skeleton className="h-11 w-full rounded" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Skeleton className="h-11 w-full rounded" />
            <Skeleton className="h-11 w-full rounded" />
          </div>
          <Skeleton className="h-11 w-44 rounded mt-2" />
        </section>
      </div>
    </AppShell>
  );
}
