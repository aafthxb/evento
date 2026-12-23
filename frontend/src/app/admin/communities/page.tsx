import { AdminCommunitiesPanel } from "@/components/AdminCommunitiesPanel";
import { AppShell } from "@/components/AppShell";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Communities & Roles — ${BRAND.name}`,
};

export default function AdminCommunitiesPage() {
  return (
    <AppShell>
      <AdminCommunitiesPanel />
    </AppShell>
  );
}
