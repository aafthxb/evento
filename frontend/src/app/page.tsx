import { AppShell } from "@/components/AppShell";
import { EventDiscoveryFeed } from "@/components/EventDiscoveryFeed";

export default function HomePage() {
  return (
    <AppShell hideMobileTopBar>
      <EventDiscoveryFeed />
    </AppShell>
  );
}
