"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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

export interface AuthContextValue {
  user: Profile | null;
  authLoading: boolean;
  setUser: (profile: Profile | null) => void;
  refreshUser: () => Promise<Profile | null>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Keep Profile strictly in React memory (never persisted to localStorage/sessionStorage).
  const [user, setUser] = useState<Profile | null>(null);
  // Start true on both server and client to avoid hydration mismatches on cold load.
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    let active = true;

    if (!getAccessToken()) {
      setUser(null);
      setAuthLoading(false);
      return;
    }

    authApi
      .me()
      .then((profile) => {
        if (active) setUser(profile);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === ACCESS_TOKEN_KEY && !event.newValue) {
        setUser(null);
      }
    };

    const handleAuthCleared = () => {
      setUser(null);
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener(AUTH_CLEARED_EVENT, handleAuthCleared);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(AUTH_CLEARED_EVENT, handleAuthCleared);
    };
  }, []);

  const refreshUser = useCallback(async (): Promise<Profile | null> => {
    if (!getAccessToken()) {
      setUser(null);
      return null;
    }
    try {
      const profile = await authApi.me();
      setUser(profile);
      return profile;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  const logout = useCallback(() => {
    authApi.logout();
    setUser(null);
    setAuthLoading(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authLoading,
      setUser,
      refreshUser,
      logout,
    }),
    [user, authLoading, refreshUser, logout]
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
