import { AppShell } from "@/components/AppShell";
import { ProfileSkeleton } from "@/components/ProfileView";

export default function ProfileLoading() {
  return (
    <AppShell hideMobileTopBar>
      <ProfileSkeleton />
    </AppShell>
  );
}
