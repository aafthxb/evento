import { MobileHeader } from "@/components/MobileHeader";
import { Skeleton } from "@/components/ui/Skeleton";

/* -------------------------------------------------------------------------- */
/*  /manage — Managed Events (3-column responsive card grid)                  */
/* -------------------------------------------------------------------------- */

export function ManagedEventsGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 md:gap-6"
      aria-busy="true"
      aria-label="Loading managed events"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <article
          key={idx}
          className="glass-panel rounded-[20px] md:rounded-md p-4 md:p-5 flex flex-col justify-between gap-3 md:gap-4"
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-24 rounded-full md:rounded-sm" />
              <Skeleton className="h-5 w-20 rounded-full md:rounded-sm shrink-0" />
            </div>
            <Skeleton className="h-5 w-4/5" />
            <Skeleton className="h-4 w-3/5" />
          </div>
          <div className="flex items-center justify-between pt-2.5 md:pt-3 border-t border-white/75 md:border-border-footer">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-20 rounded-xl md:h-4 md:w-20 md:rounded-sm" />
          </div>
        </article>
      ))}
    </div>
  );
}

export function ManagedEventsPageSkeleton() {
  return (
    <div
      className="flex flex-col gap-3.5 md:gap-6"
      aria-busy="true"
      aria-label="Loading managed events"
    >
      <MobileHeader title="Managed Events" />

      <header className="hidden md:flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-10 w-36 rounded" />
          <Skeleton className="h-10 w-32 rounded" />
        </div>
      </header>

      <div className="md:hidden -mx-4 px-4 flex gap-2 overflow-hidden mt-0.5">
        <Skeleton className="h-[42px] w-16 rounded-full shrink-0" />
        <Skeleton className="h-[42px] w-24 rounded-full shrink-0" />
        <Skeleton className="h-[42px] w-28 rounded-full shrink-0" />
        <Skeleton className="h-[42px] w-20 rounded-full shrink-0" />
      </div>

      <ManagedEventsGridSkeleton />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  /manage/[slug] — Event Management Hub                                     */
/* -------------------------------------------------------------------------- */

export function EventManagementHubSkeleton() {
  return (
    <div
      className="flex flex-col gap-3.5 md:gap-6"
      aria-busy="true"
      aria-label="Loading event management hub"
    >
      <MobileHeader
        backHref="/manage"
        backLabel="Back to Managed Events"
        title="Loading event..."
      />

      <header className="hidden md:flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-8 w-36 rounded" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Skeleton className="h-8 w-72 max-w-full" />
          <Skeleton className="h-6 w-24 rounded-sm" />
        </div>
      </header>

      {/* Desktop horizontal tab bar */}
      <div className="hidden md:flex items-center gap-1.5 w-full">
        <Skeleton className="w-8 h-9 rounded-md shrink-0" />
        <div className="flex-1 flex items-center gap-1.5 p-1 rounded glass-subtle border border-border-subtle overflow-hidden">
          {["w-24", "w-16", "w-20", "w-24", "w-28", "w-24", "w-20"].map((w, idx) => (
            <Skeleton key={idx} className={`h-9 ${w} rounded-sm shrink-0`} />
          ))}
        </div>
        <Skeleton className="w-8 h-9 rounded-md shrink-0" />
      </div>

      {/* Overview body */}
      <div className="flex flex-col gap-5 min-h-[420px]">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="glass-panel rounded-md p-4 flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-4 w-40 max-w-full" />
            </div>
          ))}
        </div>
        <section className="glass-panel rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-52 max-w-full" />
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-4 w-64 max-w-full" />
          </div>
          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
            <Skeleton className="h-10 md:h-9 w-full sm:w-36 rounded-xl md:rounded" />
            <Skeleton className="h-10 md:h-9 w-full sm:w-32 rounded-xl md:rounded" />
          </div>
        </section>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  /dashboard — Student & Organizer Dashboard                                */
/* -------------------------------------------------------------------------- */

export function DashboardContentSkeleton() {
  return (
    <div className="flex flex-col gap-5 md:gap-6" aria-busy="true" aria-label="Loading dashboard">
      {/* Stat Cards (2x2 mobile, 4-col desktop) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 md:gap-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="glass-panel rounded-[18px] p-4 min-h-[100px] md:rounded-md md:p-5 md:min-h-0 flex flex-col justify-between gap-2.5 md:gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-3.5 w-20 md:h-4 md:w-28" />
              <Skeleton className="w-7 h-7 rounded-full md:w-9 md:h-9 md:rounded-md shrink-0" />
            </div>
            <Skeleton className="h-7 w-12 md:h-8 md:w-16" />
            <Skeleton className="hidden md:block h-3.5 w-28" />
          </div>
        ))}
      </section>

      {/* Mobile wallet-style Upcoming Pass hero */}
      <section className="md:hidden flex flex-col gap-2.5">
        <div className="flex items-center justify-between px-0.5">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-3.5 w-20" />
        </div>
        <div className="glass-panel rounded-[22px] overflow-hidden">
          <Skeleton className="h-11 w-full rounded-none" />
          <div className="p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5 w-4/5" />
              <Skeleton className="h-3.5 w-3/5" />
              <Skeleton className="h-3.5 w-2/3" />
            </div>
            <div className="border-t border-dashed border-[#CBD5E1] pt-3.5 flex items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <Skeleton className="h-2.5 w-14" />
                <Skeleton className="h-4 w-28" />
              </div>
              <Skeleton className="h-[44px] w-28 rounded-xl shrink-0" />
            </div>
          </div>
        </div>
      </section>

      {/* Lower 2-Column Split */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5 md:gap-4">
        <div className="hidden md:flex lg:col-span-2 glass-panel rounded-md p-5 flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-4 w-16" />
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

        <div className="flex flex-col gap-2.5 md:gap-3 md:glass-panel md:rounded-md md:p-5">
          <div className="flex items-center justify-between px-0.5 md:px-0">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="md:hidden h-3.5 w-14" />
          </div>
          <div className="glass-panel rounded-[20px] divide-y divide-white/70 md:bg-none md:bg-transparent md:border-0 md:shadow-none md:backdrop-blur-none md:rounded-none md:divide-y-0 flex flex-col md:gap-3">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="px-4 py-4 min-h-[60px] md:min-h-0 md:p-3 md:rounded md:glass-input flex items-center justify-between gap-3.5 md:gap-3"
              >
                <div className="flex items-center gap-3 md:gap-2.5">
                  <Skeleton className="w-9 h-9 rounded-full md:w-4 md:h-4 md:rounded-sm shrink-0" />
                  <Skeleton className="h-4 w-28" />
                </div>
                <Skeleton className="h-5 w-9 rounded-full md:rounded-sm shrink-0" />
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

export function DashboardPageSkeleton() {
  return (
    <div className="flex flex-col md:gap-6" aria-busy="true" aria-label="Loading dashboard">
      <MobileHeader leading={<Skeleton className="h-7 w-28 rounded" />} />

      <div className="flex flex-col gap-5 pt-5 pb-6 px-0.5 md:pt-0 md:pb-0 md:px-0 md:gap-6">
        <header className="md:hidden flex flex-col gap-1.5 px-0.5">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-60 max-w-full" />
        </header>

        <header className="hidden md:flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5 min-w-0">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
          <Skeleton className="w-9 h-9 rounded-full shrink-0 mt-0.5" />
        </header>

        <DashboardContentSkeleton />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  / — Explore Events                                                        */
/* -------------------------------------------------------------------------- */

export function ExploreEventsGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <section
      aria-busy="true"
      aria-label="Loading campus events"
      className="mt-1 md:mt-0"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6 items-stretch">
        {Array.from({ length: count }).map((_, idx) => (
          <article
            key={idx}
            className="glass-panel rounded-[22px] md:rounded-md overflow-hidden flex flex-col justify-between h-full"
          >
            <Skeleton className="w-full aspect-video rounded-none" />

            {/* Mobile compact card body */}
            <div className="md:hidden p-4 flex items-center justify-between gap-3">
              <div className="flex flex-col gap-2 min-w-0 flex-1">
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-3.5 w-3/5" />
              </div>
              <Skeleton className="h-10 w-20 rounded-full shrink-0" />
            </div>

            {/* Desktop card body */}
            <div className="hidden md:flex p-4 flex-col gap-2 flex-1">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-5 w-4/5" />
              <Skeleton className="h-4 w-3/5" />
            </div>

            {/* Desktop card footer */}
            <footer className="hidden md:flex px-4 py-3 border-t border-border-footer items-center justify-between gap-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-16" />
            </footer>
          </article>
        ))}
      </div>
    </section>
  );
}

export function ExplorePageSkeleton() {
  return (
    <div className="flex flex-col gap-4 md:gap-6" aria-busy="true" aria-label="Loading events">
      <MobileHeader
        title="Explore Events"
        rightAction={<Skeleton className="w-9 h-9 rounded-full shrink-0" />}
        subContent={
          <div className="pb-3 flex flex-col gap-2.5 px-4">
            <Skeleton className="h-[42px] w-full rounded-full" />
            <div className="flex gap-2 overflow-hidden">
              <Skeleton className="h-10 w-24 rounded-full shrink-0" />
              <Skeleton className="h-10 w-28 rounded-full shrink-0" />
              <Skeleton className="h-10 w-24 rounded-full shrink-0" />
            </div>
            <div className="flex gap-2 overflow-hidden">
              <Skeleton className="h-10 w-16 rounded-full shrink-0" />
              <Skeleton className="h-10 w-20 rounded-full shrink-0" />
              <Skeleton className="h-10 w-24 rounded-full shrink-0" />
            </div>
          </div>
        }
      />

      <header className="hidden md:flex flex-col gap-1.5">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </header>

      <section
        aria-label="Loading event filters"
        className="hidden md:flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-4"
      >
        <div className="inline-flex self-start sm:self-auto items-center p-1 rounded glass-subtle border border-border-subtle gap-1">
          <Skeleton className="h-9 w-24 rounded-sm" />
          <Skeleton className="h-9 w-28 rounded-sm" />
          <Skeleton className="h-9 w-24 rounded-sm" />
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <Skeleton className="h-10 w-full sm:w-60 rounded" />
          <Skeleton className="h-10 w-40 rounded" />
          <Skeleton className="h-10 w-24 rounded" />
        </div>
      </section>

      <ExploreEventsGridSkeleton />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  /tickets — My Tickets                                                     */
/* -------------------------------------------------------------------------- */

export function TicketsGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6"
      aria-busy="true"
      aria-label="Loading tickets"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <article
          key={idx}
          className="glass-panel rounded-[24px] md:rounded-md overflow-hidden flex flex-col justify-between"
        >
          {/* Mobile wallet pass */}
          <div className="md:hidden flex flex-col">
            <Skeleton className="h-11 w-full rounded-none" />
            <div className="p-4 flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-3.5 w-3/5" />
              </div>
              <div className="bg-white/95 rounded-[18px] border border-slate-200/80 p-3.5 flex items-center gap-3.5">
                <Skeleton className="w-[92px] h-[92px] rounded-lg shrink-0" />
                <div className="flex flex-col gap-2 flex-1 min-w-0">
                  <Skeleton className="h-2.5 w-16" />
                  <Skeleton className="h-4 w-32 max-w-full" />
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-5 w-24 rounded-md" />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-10 w-28 rounded-xl shrink-0" />
              </div>
            </div>
          </div>

          {/* Desktop ticket stub */}
          <div className="hidden md:flex flex-col justify-between h-full">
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
                  <Skeleton className="h-3.5 w-16" />
                </div>
              </div>
              <Skeleton className="w-[104px] h-[104px] rounded shrink-0" />
            </div>
            <footer className="px-5 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-4 w-28" />
            </footer>
          </div>
        </article>
      ))}
    </div>
  );
}

export function TicketsPageSkeleton() {
  return (
    <div className="flex flex-col gap-3.5 md:gap-6" aria-busy="true" aria-label="Loading tickets">
      <MobileHeader title="My Tickets" />

      <header className="hidden md:flex flex-col gap-1.5">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </header>

      <div className="inline-flex self-start items-center p-1 rounded glass-subtle border border-border-subtle gap-1 h-[44px]">
        <Skeleton className="h-8 w-28 rounded-sm" />
        <Skeleton className="h-8 w-36 rounded-sm" />
        <Skeleton className="h-8 w-20 rounded-sm" />
      </div>

      <TicketsGridSkeleton />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  /certificates — Certificates (2-column text/action cards, no banner)      */
/* -------------------------------------------------------------------------- */

export function CertificatesGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading certificates">
      <Skeleton className="h-5 w-44" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {Array.from({ length: count }).map((_, idx) => (
          <article
            key={idx}
            className="glass-panel rounded-md overflow-hidden flex flex-col justify-between"
          >
            <div className="p-5 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-5 w-28 rounded-sm" />
                <Skeleton className="h-4 w-24" />
              </div>
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-56 max-w-full" />
            </div>
            <footer className="px-5 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-[38px] w-32 rounded" />
            </footer>
          </article>
        ))}
      </div>
    </div>
  );
}

export function CertificatesPageSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading certificates">
      <header className="flex flex-col gap-1.5">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </header>
      <CertificatesGridSkeleton />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  /communities — Communities Management                                     */
/* -------------------------------------------------------------------------- */

export function CommunitiesTableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="overflow-x-auto overflow-y-hidden md:overflow-visible [scrollbar-gutter:stable]">
      <table className="w-full min-w-[680px] md:min-w-0 md:table-fixed text-left border-collapse">
        <thead>
          <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
            <th className="py-2.5 px-5">Community</th>
            <th className="py-2.5 px-4 md:w-28">Kind</th>
            <th className="py-2.5 px-4 md:w-48">HOD / Coordinator</th>
            <th className="py-2.5 px-4 md:w-20">Leads</th>
            <th className="py-2.5 px-4 md:w-28">Status</th>
            <th className="py-2.5 px-5 md:w-48 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-footer">
          {Array.from({ length: rows }).map((_, idx) => (
            <tr key={idx}>
              <td className="py-3 px-5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Skeleton className="w-8 h-8 rounded shrink-0" />
                  <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                    <Skeleton className="h-4 w-36 max-w-full" />
                    <Skeleton className="h-3 w-24 max-w-full" />
                  </div>
                </div>
              </td>
              <td className="py-3 px-4">
                <Skeleton className="h-4 w-20" />
              </td>
              <td className="py-3 px-4">
                <Skeleton className="h-4 w-32 max-w-full" />
              </td>
              <td className="py-3 px-4">
                <Skeleton className="h-4 w-8" />
              </td>
              <td className="py-3 px-4">
                <Skeleton className="h-5 w-16 rounded-sm" />
              </td>
              <td className="py-3 px-5 text-right whitespace-nowrap">
                <div className="inline-flex items-center gap-2">
                  <Skeleton className="h-8 w-16 rounded" />
                  <Skeleton className="h-8 w-24 rounded" />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CommunitiesManagerSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading communities">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center p-1 rounded glass-subtle border border-border-subtle gap-1">
            <Skeleton className="h-8 w-12 rounded-sm" />
            <Skeleton className="h-8 w-24 rounded-sm" />
            <Skeleton className="h-8 w-16 rounded-sm" />
          </div>
          <Skeleton className="h-10 w-36 rounded" />
        </div>
      </header>

      <section className="glass-panel rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
          <Skeleton className="h-5 w-52" />
          <Skeleton className="h-4 w-28" />
        </div>
        <CommunitiesTableSkeleton />
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  /roles — Roles & Access                                                   */
/* -------------------------------------------------------------------------- */

export function RolesTableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="overflow-x-auto [scrollbar-gutter:stable]">
      <table className="w-full min-w-[680px] md:min-w-0 md:table-fixed text-left border-collapse">
        <thead>
          <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
            <th className="py-2.5 px-5">Role</th>
            <th className="py-2.5 px-4 md:w-20">Rank</th>
            <th className="py-2.5 px-4 md:w-28">Type</th>
            <th className="py-2.5 px-4 md:w-44">Enabled Permissions</th>
            <th className="py-2.5 px-5 md:w-56 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-footer">
          {Array.from({ length: rows }).map((_, idx) => (
            <tr key={idx}>
              <td className="py-3 px-5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Skeleton className="w-8 h-8 rounded shrink-0" />
                  <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                    <Skeleton className="h-4 w-36 max-w-full" />
                    <Skeleton className="h-3 w-24 max-w-full" />
                  </div>
                </div>
              </td>
              <td className="py-3 px-4">
                <Skeleton className="h-4 w-8" />
              </td>
              <td className="py-3 px-4">
                <Skeleton className="h-5 w-16 rounded-sm" />
              </td>
              <td className="py-3 px-4">
                <Skeleton className="h-4 w-28" />
              </td>
              <td className="py-3 px-5 text-right whitespace-nowrap">
                <div className="inline-flex items-center gap-2">
                  <Skeleton className="h-8 w-16 rounded" />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UsersTableSkeleton({
  rows = 5,
  showCheckbox = true,
}: {
  rows?: number;
  showCheckbox?: boolean;
}) {
  return (
    <div className="overflow-x-auto [scrollbar-gutter:stable]">
      <table className="w-full min-w-[680px] text-left border-collapse">
        <thead>
          <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
            {showCheckbox && <th className="py-2.5 pl-5 pr-2 w-10" />}
            <th className={`py-2.5 ${showCheckbox ? "px-3" : "pl-5 pr-3"}`}>User</th>
            <th className="py-2.5 px-4">Roles</th>
            <th className="py-2.5 px-4">Department</th>
            <th className="py-2.5 px-5 text-right w-36">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-footer">
          {Array.from({ length: rows }).map((_, idx) => (
            <tr key={idx}>
              {showCheckbox && (
                <td className="py-3 pl-5 pr-2">
                  <Skeleton className="w-4 h-4 rounded-sm" />
                </td>
              )}
              <td className={`py-3 ${showCheckbox ? "px-3" : "pl-5 pr-3"}`}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <Skeleton className="w-8 h-8 rounded-full shrink-0" />
                  <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                    <Skeleton className="h-4 w-36 max-w-full" />
                    <Skeleton className="h-3 w-48 max-w-full" />
                  </div>
                </div>
              </td>
              <td className="py-3 px-4">
                <div className="flex items-center gap-1.5">
                  <Skeleton className="h-5 w-20 rounded-sm" />
                  <Skeleton className="h-5 w-16 rounded-sm" />
                </div>
              </td>
              <td className="py-3 px-4">
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-4 w-28 max-w-full" />
                  <Skeleton className="h-3 w-16" />
                </div>
              </td>
              <td className="py-3 px-5 text-right whitespace-nowrap">
                <div className="inline-flex items-center gap-1.5">
                  <Skeleton className="h-7 w-16 rounded" />
                  <Skeleton className="h-7 w-7 rounded" />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RolesManagerSkeleton() {
  return (
    <div
      className="flex flex-col gap-6"
      aria-busy="true"
      aria-label="Loading roles and access"
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <Skeleton className="h-10 w-28 rounded" />
      </header>

      <div className="flex flex-col gap-6">
        <section className="glass-panel rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
            <Skeleton className="h-5 w-52" />
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-8 w-28 rounded" />
            </div>
          </div>
          <RolesTableSkeleton />
        </section>

        <section className="glass-panel rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-5 w-28 rounded-sm" />
              <Skeleton className="h-4 w-16" />
            </div>
            <Skeleton className="h-9 w-full sm:w-72 md:w-80 rounded" />
          </div>
          <UsersTableSkeleton />
        </section>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  /logs — Audit Logs                                                        */
/* -------------------------------------------------------------------------- */

export function AuditLogsTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <>
      <div
        className="hidden md:block overflow-x-auto [scrollbar-gutter:stable]"
        aria-busy="true"
        aria-label="Loading table rows"
      >
        <table className="w-full min-w-[820px] table-fixed text-left border-collapse">
          <thead>
            <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
              <th className="py-2.5 px-5 w-44">Timestamp</th>
              <th className="py-2.5 px-4 w-52">Actor</th>
              <th className="py-2.5 px-4 w-44">Action</th>
              <th className="py-2.5 px-4 w-64">Target</th>
              <th className="py-2.5 px-5">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-footer">
            {Array.from({ length: rows }).map((_, idx) => (
              <tr key={idx} className="align-top">
                <td className="py-3 px-5">
                  <Skeleton className="h-4 w-32" />
                </td>
                <td className="py-3 px-4">
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-4 w-28 max-w-full" />
                    <Skeleton className="h-3 w-40 max-w-full" />
                  </div>
                </td>
                <td className="py-3 px-4">
                  <Skeleton className="h-5 w-28 rounded-sm" />
                </td>
                <td className="py-3 px-4">
                  <div className="flex flex-col gap-1.5">
                    <Skeleton className="h-4 w-36 max-w-full" />
                    <Skeleton className="h-3 w-28 max-w-full" />
                  </div>
                </td>
                <td className="py-3 px-5">
                  <div className="flex flex-wrap gap-1.5">
                    <Skeleton className="h-5 w-24 rounded" />
                    <Skeleton className="h-5 w-20 rounded" />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div
        className="md:hidden divide-y divide-border-footer"
        aria-busy="true"
        aria-label="Loading table rows"
      >
        {Array.from({ length: Math.min(rows, 5) }).map((_, idx) => (
          <div key={idx} className="p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-5 w-28 rounded-sm" />
              <Skeleton className="h-3.5 w-24" />
            </div>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3.5 w-1/2" />
            <div className="flex gap-1 pt-0.5">
              <Skeleton className="h-5 w-20 rounded" />
              <Skeleton className="h-5 w-16 rounded" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export function AuditLogsSkeleton() {
  return (
    <div
      className="flex flex-col gap-5 md:gap-6"
      aria-busy="true"
      aria-label="Loading audit logs"
    >
      <MobileHeader
        title="Audit Logs"
        rightAction={
          <div className="flex items-center gap-1.5 shrink-0">
            <Skeleton className="w-9 h-9 rounded-full" />
            <Skeleton className="w-9 h-9 rounded-full" />
          </div>
        }
      />

      <header className="hidden md:flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-10 w-24 rounded" />
          <Skeleton className="h-10 w-28 rounded" />
        </div>
      </header>

      <section className="glass-panel rounded-md p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <Skeleton className="h-10 w-full rounded md:col-span-5" />
          <Skeleton className="h-10 w-full rounded md:col-span-3" />
          <Skeleton className="h-10 w-full rounded md:col-span-3" />
          <Skeleton className="h-10 w-full rounded md:col-span-1" />
        </div>
      </section>

      <section className="glass-panel rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-4 w-20" />
        </div>
        <AuditLogsTableSkeleton />
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  /accounts — Create Account & Bulk CSV Import                              */
/* -------------------------------------------------------------------------- */

export function AccountProvisioningSkeleton() {
  return (
    <div
      className="flex flex-col gap-6 w-full"
      aria-busy="true"
      aria-label="Loading account provisioning"
    >
      <header className="flex flex-col gap-1.5">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </header>

      <div className="inline-flex self-start items-center p-1 rounded glass-subtle border border-border-subtle gap-1 h-[44px]">
        <Skeleton className="h-9 w-32 rounded-sm" />
        <Skeleton className="h-9 w-36 rounded-sm" />
      </div>

      <section className="glass-panel rounded-md p-6 flex flex-col gap-5 w-full">
        {/* Photo upload row */}
        <div className="flex items-center gap-4">
          <Skeleton className="w-14 h-14 rounded-full shrink-0" />
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-9 w-40 rounded" />
            <Skeleton className="h-3 w-36" />
          </div>
        </div>

        {/* 5 form rows (2-column grid matching real layout) */}
        <div className="flex flex-col gap-4">
          {Array.from({ length: 4 }).map((_, rowIdx) => (
            <div key={rowIdx} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-11 w-full rounded" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-11 w-full rounded" />
              </div>
            </div>
          ))}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end pt-1">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-4 w-44 max-w-full" />
              <Skeleton className="h-11 w-full rounded" />
            </div>
            <div className="flex md:justify-end">
              <Skeleton className="h-[44px] w-full sm:w-40 rounded" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
