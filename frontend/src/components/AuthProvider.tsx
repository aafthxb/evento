"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  ACCESS_TOKEN_KEY,
  AUTH_CLEARED_EVENT,
  authApi,
  getAccessToken,
  type Profile,
} from "@/lib/api";
import {
  AUTH_SNAPSHOT_KEY,
  clearAuthSnapshot,
  readAuthSnapshot,
  snapshotToDisplayProfile,
  writeAuthSnapshot,
  type AuthSessionSnapshot,
} from "@/lib/authSnapshot";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface AuthContextValue {
  user: Profile | null;
  sessionSnapshot: AuthSessionSnapshot | null;
  authLoading: boolean;
  setUser: (profile: Profile | null) => void;
  refreshUser: () => Promise<Profile | null>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Start identically on server and first client render to avoid hydration mismatches.
  // Before first paint, useIsomorphicLayoutEffect hydrates non-sensitive display metadata
  // from localStorage while Django's /api/auth/me remains the source of truth for RBAC.
  const [user, setUserState] = useState<Profile | null>(null);
  const [sessionSnapshot, setSessionSnapshot] = useState<AuthSessionSnapshot | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const authGenRef = useRef(0);

  useIsomorphicLayoutEffect(() => {
    if (!getAccessToken()) {
      clearAuthSnapshot();
      setSessionSnapshot(null);
      setUserState(null);
      setAuthLoading(false);
      return;
    }

    const cached = readAuthSnapshot();
    if (cached) {
      setSessionSnapshot(cached);
      setUserState((prev) => prev ?? snapshotToDisplayProfile(cached));
    }
  }, []);

  useEffect(() => {
    let active = true;

    if (!getAccessToken()) {
      clearAuthSnapshot();
      setSessionSnapshot(null);
      setUserState(null);
      setAuthLoading(false);
      return;
    }

    const gen = authGenRef.current;
    authApi
      .me()
      .then((profile) => {
        if (!active || authGenRef.current !== gen) return;
        const snap = writeAuthSnapshot(profile);
        setSessionSnapshot(snap);
        setUserState(profile);
      })
      .catch(() => {
        if (!active || authGenRef.current !== gen) return;
        clearAuthSnapshot();
        setSessionSnapshot(null);
        setUserState(null);
      })
      .finally(() => {
        if (active && authGenRef.current === gen) {
          setAuthLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const refreshUserRef = useRef<() => Promise<Profile | null>>(async () => null);

  useEffect(() => {
    const clearClientAuth = () => {
      authGenRef.current += 1;
      clearAuthSnapshot();
      setSessionSnapshot(null);
      setUserState(null);
      setAuthLoading(false);
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === ACCESS_TOKEN_KEY && event.newValue !== event.oldValue) {
        if (!event.newValue) {
          clearClientAuth();
        } else {
          void refreshUserRef.current();
        }
        return;
      }
      if (event.key === AUTH_SNAPSHOT_KEY && !event.newValue) {
        clearClientAuth();
      }
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener(AUTH_CLEARED_EVENT, clearClientAuth);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(AUTH_CLEARED_EVENT, clearClientAuth);
    };
  }, []);

  const setUser = useCallback((profile: Profile | null) => {
    authGenRef.current += 1;
    if (profile) {
      const snap = writeAuthSnapshot(profile);
      setSessionSnapshot(snap);
      setUserState(profile);
      setAuthLoading(false);
    } else {
      clearAuthSnapshot();
      setSessionSnapshot(null);
      setUserState(null);
    }
  }, []);

  const refreshUser = useCallback(async (): Promise<Profile | null> => {
    if (!getAccessToken()) {
      authGenRef.current += 1;
      clearAuthSnapshot();
      setSessionSnapshot(null);
      setUserState(null);
      return null;
    }
    const gen = ++authGenRef.current;
    try {
      const profile = await authApi.me();
      if (authGenRef.current === gen) {
        const snap = writeAuthSnapshot(profile);
        setSessionSnapshot(snap);
        setUserState(profile);
      }
      return profile;
    } catch {
      if (authGenRef.current === gen) {
        clearAuthSnapshot();
        setSessionSnapshot(null);
        setUserState(null);
      }
      return null;
    }
  }, []);
  refreshUserRef.current = refreshUser;

  const logout = useCallback(() => {
    authGenRef.current += 1;
    authApi.logout();
    clearAuthSnapshot();
    setSessionSnapshot(null);
    setUserState(null);
    setAuthLoading(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      sessionSnapshot,
      authLoading,
      setUser,
      refreshUser,
      logout,
    }),
    [user, sessionSnapshot, authLoading, setUser, refreshUser, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
