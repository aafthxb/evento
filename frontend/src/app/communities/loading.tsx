import { AppShell } from "@/components/AppShell";
import { CommunitiesManagerSkeleton } from "@/components/PageSkeletons";

export default function CommunitiesLoading() {
  return (
    <AppShell>
      <CommunitiesManagerSkeleton />
    </AppShell>
  );
}
