import { AppShell } from "@/components/AppShell";
import { EventManagementHubSkeleton } from "@/components/PageSkeletons";

export default function ManageEventSlugLoading() {
  return (
    <AppShell hideMobileTopBar>
      <EventManagementHubSkeleton />
    </AppShell>
  );
}
