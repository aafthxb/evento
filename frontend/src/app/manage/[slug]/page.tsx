import { Suspense } from "react";

import { AppShell } from "@/components/AppShell";
import { EventManagementHub } from "@/components/EventManagementHub";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Event Management Hub — ${BRAND.name}`,
};

export default async function ManageEventSlugPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <AppShell>
      <Suspense
        fallback={
          <div className="glass-panel rounded-md p-8 text-center text-body-md text-on-surface-muted">
            Loading hub...
          </div>
        }
      >
        <EventManagementHub slug={slug} />
      </Suspense>
    </AppShell>
  );
}
