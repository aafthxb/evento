import { AppShell } from "@/components/AppShell";
import { BugReportForm } from "@/components/BugReportForm";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Report a Bug — ${BRAND.name}`,
};

export default function ReportBugPage() {
  return (
    <AppShell hideMobileTopBar>
      <BugReportForm />
    </AppShell>
  );
}
