"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Settings2 } from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { eventsApi, getAccessToken } from "@/lib/api";
import { swrFetch } from "@/lib/memoryCache";

interface ManageEventActionProps {
  slug: string;
  variant: "mobile" | "desktop";
}

export function ManageEventAction({ slug, variant }: ManageEventActionProps) {
  const { user, authLoading } = useAuth();
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !getAccessToken()) {
      setAllowed(false);
      return;
    }

    let active = true;
    swrFetch(
      `/events/by-slug/${encodeURIComponent(slug)}::auth`,
      () => eventsApi.getBySlug(slug, true),
      { freshMs: 15_000 }
    )
      .then((detail) => {
        if (!active) return;
        const canAccess = Boolean(
          detail.can_view_manage ||
            detail.can_edit ||
            detail.can_delete ||
            detail.can_approve ||
            detail.can_scan ||
            detail.can_verify ||
            detail.can_manage_collaborators ||
            detail.can_customize_templates ||
            detail.can_manage_certificates ||
            detail.can_generate_od ||
            detail.can_create_report
        );
        setAllowed(canAccess);
      })
      .catch(() => {
        if (active) setAllowed(false);
      });

    return () => {
      active = false;
    };
  }, [slug, user, authLoading]);

  if (!allowed) return null;

  if (variant === "mobile") {
    return (
      <Link
        href={`/manage/${slug}`}
        aria-label="Manage event"
        className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform"
      >
        <Settings2 className="w-[18px] h-[18px]" aria-hidden="true" />
      </Link>
    );
  }

  return (
    <Link
      href={`/manage/${slug}`}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary transition-colors"
    >
      <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
      <span>Manage Event</span>
    </Link>
  );
}
