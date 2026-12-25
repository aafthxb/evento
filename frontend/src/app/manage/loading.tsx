import { AppShell } from "@/components/AppShell";
import { ManagedEventsPageSkeleton } from "@/components/PageSkeletons";

export default function ManageLoading() {
  return (
    <AppShell hideMobileTopBar>
      <ManagedEventsPageSkeleton />
    </AppShell>
  );
}
