"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

import { useAuth } from "@/components/AuthProvider";
import { MobileTopBar } from "@/components/MobileTabBar";
import { Sidebar } from "@/components/Sidebar";
import {
  STAFF_DESIGNATIONS,
  YEAR_OPTIONS_BY_LEVEL,
  type AccountType,
  type ProgramLevel,
  type StaffDesignation,
} from "@/config/brand";
import { getAccessToken, type Profile } from "@/lib/api";
import { useDataSync, type DataSyncPayload } from "@/lib/dataSync";

interface AppShellProps {
  children: ReactNode;
  hideMobileTopBar?: boolean;
}

function computeAcademicLabel(profile: Profile): string {
  const dept = profile.department_name || "";
  if (
    profile.account_type === "staff" ||
    ["teacher", "hod", "principal", "admin"].includes(profile.base_role)
  ) {
    const desigLabel = STAFF_DESIGNATIONS.find(
      (d) => d.value === profile.designation
    )?.label;
    const roleLabel =
      desigLabel ||
      (profile.base_role
        ? profile.base_role.charAt(0).toUpperCase() +
          profile.base_role.slice(1).replace("_", " ")
        : "Staff");
    return [roleLabel, dept].filter(Boolean).join(" · ");
  }
  const level: ProgramLevel = profile.program_level === "PG" ? "PG" : "UG";
  const yearLabel = profile.year_of_study
    ? YEAR_OPTIONS_BY_LEVEL[level].find((opt) => opt.value === profile.year_of_study)
        ?.label
    : undefined;
  return [profile.program_level, dept, yearLabel].filter(Boolean).join(" · ");
}

export function AppShell({ children, hideMobileTopBar = false }: AppShellProps) {
  const { user, authLoading, setUser, refreshUser } = useAuth();
  const pathname = usePathname();

  useDataSync(
    ["auth", "users", "roles", "communities"],
    (event: DataSyncPayload) => {
      if (!user || !getAccessToken()) return;

      // Same-tick optimistic update for the signed-in user's name/avatar/department label
      if (
        event.userId === user.id &&
        (event.userPatch ||
          event.departmentId !== undefined ||
          event.departmentName !== undefined)
      ) {
        const up = event.userPatch;
        const patched: Profile = {
          ...user,
          full_name: up?.fullName ?? user.full_name,
          avatar_url: up?.avatarUrl !== undefined ? up.avatarUrl : user.avatar_url,
          account_type: (up?.accountType as AccountType | undefined) ?? user.account_type,
          designation:
            up?.designation !== undefined
              ? (up.designation as StaffDesignation | null)
              : user.designation,
          program_level:
            up?.programLevel !== undefined
              ? (up.programLevel as ProgramLevel | null)
              : user.program_level,
          year_of_study:
            up?.yearOfStudy !== undefined ? up.yearOfStudy : user.year_of_study,
          department_id:
            up?.departmentId !== undefined
              ? up.departmentId
              : event.departmentId !== undefined
                ? event.departmentId
                : user.department_id,
          department_name:
            up?.departmentName !== undefined
              ? up.departmentName
              : event.departmentName !== undefined
                ? event.departmentName
                : user.department_name,
          base_role: up?.baseRole ?? user.base_role,
        };
        patched.academic_label =
          up?.academicLabel !== undefined
            ? up.academicLabel
            : computeAcademicLabel(patched);
        setUser(patched);
      } else if (
        event.topic === "communities" &&
        event.communityId &&
        user.department_id === event.communityId
      ) {
        const patched: Profile = {
          ...user,
          department_id: event.deleted ? null : user.department_id,
          department_name: event.deleted
            ? ""
            : (event.communityName ?? user.department_name),
        };
        patched.academic_label = computeAcademicLabel(patched);
        setUser(patched);
      }

      const roleAffectsUser =
        event.topic === "roles" &&
        !(
          event.userId &&
          event.userId !== user.id &&
          !event.userIds?.includes(user.id)
        );
      const communityAffectsUser =
        event.topic === "communities" &&
        (event.communityId === user.department_id ||
          event.action === "delete" ||
          event.action === "update");
      const authOrSelfUserChanged =
        (event.topic === "auth" ||
          (event.topic === "users" &&
            (!event.userId || event.userId === user.id))) &&
        (Boolean(event.fromBroadcast) ||
          (event.source !== "ProfileView" && event.source !== "AppShell"));

      if (roleAffectsUser || communityAffectsUser || authOrSelfUserChanged) {
        void refreshUser();
      }
    },
    { enabled: Boolean(user) }
  );

  return (
    <div className="relative min-h-screen w-full flex flex-col md:flex-row">
      {/* Ambient diffused radial glow blobs behind main content for liquid glass refraction */}
      <div
        aria-hidden="true"
        className="hidden md:block pointer-events-none fixed inset-0 overflow-hidden -z-10"
      >
        <div
          className="absolute -top-24 left-[12%] h-[420px] w-[420px] rounded-full blur-3xl opacity-[0.10]"
          style={{ background: "radial-gradient(circle, var(--brand-primary, #1D4ED8) 0%, transparent 70%)" }}
        />
        <div
          className="absolute top-[28%] right-[6%] h-[380px] w-[380px] rounded-full blur-3xl opacity-[0.11]"
          style={{ background: "radial-gradient(circle, #3B82F6 0%, transparent 70%)" }}
        />
        <div
          className="absolute -bottom-24 left-[36%] h-[440px] w-[440px] rounded-full blur-3xl opacity-[0.09]"
          style={{ background: "radial-gradient(circle, var(--brand-primary-hover, #1E40AF) 0%, transparent 70%)" }}
        />
      </div>

      <Sidebar user={user} authLoading={authLoading} />
      {!hideMobileTopBar && <MobileTopBar />}
      <main className="relative flex-1 min-w-0 bg-transparent md:overflow-y-auto md:[scrollbar-gutter:stable] pb-28 md:pb-8">
        <div
          key={pathname}
          className={`max-w-6xl mx-auto px-4 sm:px-6 md:px-8 ${
            hideMobileTopBar ? "pt-0 pb-4 md:py-8" : "py-4 md:py-8"
          } mobile-page-enter md:animate-fade-in-up`}
        >
          {children}
        </div>
      </main>
    </div>
  );
}
