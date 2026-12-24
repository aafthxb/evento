"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { CACHE_KEYS, communitiesApi, type Community } from "@/lib/api";
import { useDataSync } from "@/lib/dataSync";
import { readMemoryCache, writeMemoryCache } from "@/lib/memoryCache";

export interface UseCommunitiesDirectoryOptions {
  enabled?: boolean;
}

const COMMUNITIES_CACHE_KEY = CACHE_KEYS.communities("?active_only=false");

function sortCommunities(list: Community[]): Community[] {
  return [...list].sort((a, b) => {
    const kindCmp = a.kind.localeCompare(b.kind);
    if (kindCmp !== 0) return kindCmp;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

export function useCommunitiesDirectory(
  options: UseCommunitiesDirectoryOptions = {}
) {
  const { enabled = true } = options;
  const [communities, setCommunities] = useState<Community[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const hasDataRef = useRef(false);

  const upsertCommunity = useCallback((updated: Community) => {
    setCommunities((prev) => {
      const exists = prev.some((c) => c.id === updated.id);
      const next = sortCommunities(
        exists
          ? prev.map((c) => (c.id === updated.id ? updated : c))
          : [...prev, updated]
      );
      hasDataRef.current = true;
      writeMemoryCache(COMMUNITIES_CACHE_KEY, next);
      return next;
    });
  }, []);

  const removeCommunity = useCallback((id: string) => {
    setCommunities((prev) => {
      const next = prev.filter((c) => c.id !== id);
      hasDataRef.current = true;
      writeMemoryCache(COMMUNITIES_CACHE_KEY, next);
      return next;
    });
  }, []);

  const reload = useCallback(async (force = false) => {
    const cached = !force ? readMemoryCache<Community[]>(COMMUNITIES_CACHE_KEY) : null;
    if (cached) {
      hasDataRef.current = true;
      setCommunities(cached.data);
      setLoading(false);
    } else if (!force || !hasDataRef.current) {
      setLoading(true);
    }
    setError(null);
    try {
      const list = await communitiesApi.list({ activeOnly: false }, { force });
      hasDataRef.current = true;
      setCommunities(list);
    } catch {
      setError("Could not load communities. Verify the Django API is running.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void reload(false);
  }, [enabled, reload]);

  useDataSync(
    "communities",
    (event) => {
      if (!enabled) return;
      if (event.source === "CommunitiesManager" && !event.fromBroadcast) return;
      void reload(true);
    },
    { enabled }
  );

  return {
    communities,
    loading,
    error,
    setError,
    reload,
    upsertCommunity,
    removeCommunity,
  };
}
