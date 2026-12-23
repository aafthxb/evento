import { Suspense } from "react";

import { AppShell } from "@/components/AppShell";
import { StudentRegistrationForm } from "@/components/StudentRegistrationForm";
import { Skeleton } from "@/components/ui/Skeleton";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Sign In & Registration — ${BRAND.name}`,
};

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading profile">
            <section className="glass-panel rounded-md p-6 sm:p-7 flex items-center gap-4">
              <Skeleton className="w-20 h-20 rounded-md shrink-0" />
              <div className="flex flex-col gap-2 flex-1 min-w-0">
                <Skeleton className="h-7 w-48 max-w-full" />
                <Skeleton className="h-4 w-60 max-w-full" />
                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                  <Skeleton className="h-5 w-36 rounded-sm" />
                  <Skeleton className="h-5 w-24 rounded-sm" />
                </div>
              </div>
            </section>
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="glass-panel rounded-md p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="w-8 h-8 rounded-md shrink-0" />
                  </div>
                  <Skeleton className="h-8 w-12" />
                  <Skeleton className="h-3.5 w-24" />
                </div>
              ))}
            </section>
            <section className="glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6">
              <div className="flex flex-col gap-1.5 border-b border-border-subtle pb-4">
                <Skeleton className="h-6 w-36" />
                <Skeleton className="h-4 w-96 max-w-full" />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="flex flex-col gap-1.5">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-11 w-full rounded" />
                  </div>
                ))}
                <div className="flex flex-col gap-1.5 md:col-span-2">
                  <Skeleton className="h-4 w-36" />
                  <Skeleton className="h-11 w-full rounded" />
                </div>
              </div>
            </section>
          </div>
        </AppShell>
      }
    >
      <StudentRegistrationForm />
    </Suspense>
  );
}
