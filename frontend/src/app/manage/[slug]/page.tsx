import { Suspense } from "react";

import { AppShell } from "@/components/AppShell";
import { EventManagementHub } from "@/components/EventManagementHub";
import { EventManagementHubSkeleton } from "@/components/PageSkeletons";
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
    <AppShell hideMobileTopBar>
      <Suspense fallback={<EventManagementHubSkeleton />}>
        <EventManagementHub slug={slug} />
      </Suspense>
    </AppShell>
  );
}
