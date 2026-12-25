import { AppShell } from "@/components/AppShell";
import { ExplorePageSkeleton } from "@/components/PageSkeletons";

export default function ExploreLoading() {
  return (
    <AppShell hideMobileTopBar>
      <ExplorePageSkeleton />
    </AppShell>
  );
}
