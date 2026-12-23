import { AccountProvisioningPanel } from "@/components/AccountProvisioningPanel";
import { AppShell } from "@/components/AppShell";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Create Account — ${BRAND.name}`,
};

export default function AdminAccountsPage() {
  return (
    <AppShell>
      <AccountProvisioningPanel />
    </AppShell>
  );
}
