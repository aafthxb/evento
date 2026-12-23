import { AppShell } from "@/components/AppShell";
import { AuditLogsPanel } from "@/components/AuditLogsPanel";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Audit Logs — ${BRAND.name}`,
};

export default function AdminLogsPage() {
  return (
    <AppShell>
      <AuditLogsPanel />
    </AppShell>
  );
}
