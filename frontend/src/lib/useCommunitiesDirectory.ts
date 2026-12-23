"use client";

import { useCallback, useEffect, useState } from "react";

import { CACHE_KEYS, communitiesApi, type Community } from "@/lib/api";
import { readMemoryCache } from "@/lib/memoryCache";

export interface UseCommunitiesDirectoryOptions {
  enabled?: boolean;
}

export function useCommunitiesDirectory(
  options: UseCommunitiesDirectoryOptions = {}
) {
  const { enabled = true } = options;
  const [communities, setCommunities] = useState<Community[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (force = false) => {
    const cached = !force
      ? readMemoryCache<Community[]>(CACHE_KEYS.communities("?active_only=false"))
      : null;
    if (cached) {
      setCommunities(cached.data);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const list = await communitiesApi.list({ activeOnly: false }, { force });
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

  return {
    communities,
    loading,
    error,
    setError,
    reload,
  };
}
