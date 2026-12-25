import { AppShell } from "@/components/AppShell";
import { RolesManagerSkeleton } from "@/components/PageSkeletons";

export default function RolesLoading() {
  return (
    <AppShell>
      <RolesManagerSkeleton />
    </AppShell>
  );
}
