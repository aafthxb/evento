import { AppShell } from "@/components/AppShell";
import { RolesManager } from "@/components/RolesManager";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Roles & Access — ${BRAND.name}`,
};

export default function RolesPage() {
  return (
    <AppShell>
      <RolesManager />
    </AppShell>
  );
}
