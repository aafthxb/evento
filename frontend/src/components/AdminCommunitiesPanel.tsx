"use client";

import { CommunitiesManager } from "@/components/CommunitiesManager";
import { RolesManager } from "@/components/RolesManager";

export interface AdminCommunitiesPanelProps {
  mode?: "communities" | "roles";
}

export function AdminCommunitiesPanel({
  mode = "communities",
}: AdminCommunitiesPanelProps) {
  return mode === "roles" ? <RolesManager /> : <CommunitiesManager />;
}
