import { AppShell } from "@/components/AppShell";
import { AuditLogsSkeleton } from "@/components/PageSkeletons";

export default function LogsLoading() {
  return (
    <AppShell hideMobileTopBar>
      <AuditLogsSkeleton />
    </AppShell>
  );
}
