import { AppShell } from "@/components/AppShell";
import { CommunitiesManager } from "@/components/CommunitiesManager";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Communities — ${BRAND.name}`,
};

export default function CommunitiesPage() {
  return (
    <AppShell>
      <CommunitiesManager />
    </AppShell>
  );
}
