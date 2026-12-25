import { AppShell } from "@/components/AppShell";
import { TicketsPageSkeleton } from "@/components/PageSkeletons";

export default function TicketsLoading() {
  return (
    <AppShell hideMobileTopBar>
      <TicketsPageSkeleton />
    </AppShell>
  );
}
