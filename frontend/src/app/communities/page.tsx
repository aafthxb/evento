"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Building2, Settings2, Shield, Users } from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { CACHE_KEYS, communitiesApi, type Community, type CommunityKind } from "@/lib/api";
import { readMemoryCache } from "@/lib/memoryCache";
import { canManageCommunities, canManageRoles } from "@/lib/permissions";

export default function CommunitiesPage() {
  const { user } = useAuth();
  const [kind, setKind] = useState<"all" | CommunityKind>("all");
  const [allItems, setAllItems] = useState<Community[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const showCommunitiesAdmin = canManageCommunities(user);
  const showRolesAdmin = canManageRoles(user);

  useEffect(() => {
    let active = true;
    setError(null);

    const cached = readMemoryCache<Community[]>(CACHE_KEYS.communities(""));
    if (cached) {
      setAllItems(cached.data);
      setLoading(false);
    } else {
      setLoading(true);
    }

    communitiesApi
      .list()
      .then((data) => {
        if (active) setAllItems(data);
      })
      .catch(() => {
        if (active) {
          setAllItems((prev) => prev);
          setError("Could not load communities. Start the Django API server and try again.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const items = useMemo(
    () => (kind === "all" ? allItems : allItems.filter((c) => c.kind === kind)),
    [allItems, kind]
  );

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-headline text-headline-lg text-on-surface">
              Communities
            </h1>
            <p className="font-body text-body-md text-on-surface-secondary">
              Unified directory of academic departments and student clubs.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 max-w-full">
            <div className="max-w-full overflow-x-auto no-scrollbar">
              <SlidingTabs
                ariaLabel="Community filter"
                value={kind}
                onChange={setKind}
                buttonClassName="px-3.5 py-1.5 min-h-[36px] font-label text-label-md shrink-0 whitespace-nowrap"
                options={[
                  { value: "all", label: "All" },
                  { value: "department", label: "Departments" },
                  { value: "club", label: "Clubs" },
                ]}
              />
            </div>
            {showCommunitiesAdmin && (
              <Link
                href="/admin/communities"
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded glass-input font-label text-label-sm text-primary hover:border-primary transition-colors"
              >
                <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Manage Communities</span>
              </Link>
            )}
            {showRolesAdmin && (
              <Link
                href="/admin/roles"
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded glass-input font-label text-label-sm text-primary hover:border-primary transition-colors"
              >
                <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Roles &amp; Access</span>
              </Link>
            )}
          </div>
        </header>

        {error && (
          <div className="px-4 py-3 rounded bg-status-warning-bg border border-status-warning/20 text-status-warning font-body text-body-sm">
            {error}
          </div>
        )}

        {loading ? (
          <div className="glass-panel rounded-md p-8 text-center text-body-md text-on-surface-muted">
            Loading communities...
          </div>
        ) : items.length === 0 ? (
          <div className="glass-panel rounded-md p-8 text-center text-body-md text-on-surface-muted">
            No communities found. Run the seed command to populate departments and clubs.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {items.map((comm) => (
              <article key={comm.id} className="glass-panel rounded-md p-5 flex flex-col gap-3">
                <div className="flex items-start justify-between gap-3">
                  <span className="w-10 h-10 rounded bg-primary-container text-primary flex items-center justify-center shrink-0">
                    {comm.kind === "department" ? (
                      <Building2 className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <Users className="w-5 h-5" aria-hidden="true" />
                    )}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full glass-subtle text-primary font-label text-label-sm capitalize">
                    {comm.kind}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <h2 className="font-headline text-headline-sm text-on-surface">{comm.name}</h2>
                  <p className="font-body text-body-sm text-on-surface-secondary">
                    {comm.description || "Campus community"}
                  </p>
                </div>
                {comm.coordinator_name && (
                  <p className="font-body text-label-sm text-on-surface-muted pt-1 border-t border-border-footer">
                    Coordinator: {comm.coordinator_name}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
