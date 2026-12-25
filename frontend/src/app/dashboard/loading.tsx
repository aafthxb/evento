import { AppShell } from "@/components/AppShell";
import { DashboardPageSkeleton } from "@/components/PageSkeletons";

export default function DashboardLoading() {
  return (
    <AppShell hideMobileTopBar>
      <DashboardPageSkeleton />
    </AppShell>
  );
}
