import { AppShell } from "@/components/AppShell";
import { EventDiscoveryFeed } from "@/components/EventDiscoveryFeed";
import {
  serverApiFetch,
  type Community,
  type EventSummary,
} from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [events, communities] = await Promise.all([
    serverApiFetch<EventSummary[]>("/events/"),
    serverApiFetch<Community[]>("/communities/"),
  ]);

  return (
    <AppShell hideMobileTopBar>
      <EventDiscoveryFeed
        initialEvents={events ?? []}
        initialCommunities={communities ?? []}
      />
    </AppShell>
  );
}
