import { AppShell } from "@/components/AppShell";
import { AccountProvisioningSkeleton } from "@/components/PageSkeletons";

export default function AccountsLoading() {
  return (
    <AppShell>
      <AccountProvisioningSkeleton />
    </AppShell>
  );
}
