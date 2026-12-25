import { AppShell } from "@/components/AppShell";
import { CertificatesPageSkeleton } from "@/components/PageSkeletons";

export default function CertificatesLoading() {
  return (
    <AppShell>
      <CertificatesPageSkeleton />
    </AppShell>
  );
}
