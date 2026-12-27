"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import { useAuth } from "@/components/AuthProvider";
import { BrandMark } from "@/components/BrandMark";
import { Skeleton } from "@/components/ui/Skeleton";
import { ApiError, authApi } from "@/lib/api";
import { getEmailError, normalizeEmail } from "@/lib/validation";

export function AuthCardSkeleton() {
  return (
    <main className="min-h-screen w-full flex flex-col items-center justify-center px-4 sm:px-6 py-10">
      <section
        aria-busy="true"
        aria-label="Loading sign in page"
        className="w-full max-w-md mx-auto glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6"
      >
        <div className="flex flex-col items-center gap-2">
          <Skeleton className="h-11 w-40" />
          <Skeleton className="h-7 w-28 max-w-full mt-1" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-11 w-full rounded" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-11 w-full rounded" />
          </div>
          <Skeleton className="h-11 w-full rounded mt-2" />
        </div>
      </section>
    </main>
  );
}

export function StudentRegistrationForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, authLoading, setUser } = useAuth();

  const rawNext = searchParams.get("next")?.trim();
  const nextPath =
    rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")
      ? rawNext
      : "/dashboard";
  const isPasswordResetFlow = Boolean(
    searchParams.get("uid") ||
      searchParams.get("token") ||
      searchParams.get("flow") === "reset-password" ||
      searchParams.get("reset") === "1"
  );

  // Redirect already signed-in users visiting /register directly to /profile.
  useEffect(() => {
    if (!authLoading && user && !isPasswordResetFlow) {
      router.replace("/profile");
    }
  }, [authLoading, user, isPasswordResetFlow, router]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextEmailError = getEmailError(email);
    setEmailError(nextEmailError);
    if (nextEmailError) {
      setError(null);
      return;
    }
    if (!password) {
      setError("Password is required.");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await authApi.login({ email: normalizeEmail(email), password });
      setUser(res.user);
      router.push(nextPath);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to reach the server. Check that the backend API is running.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading || (user && !isPasswordResetFlow)) {
    return <AuthCardSkeleton />;
  }

  return (
    <main className="min-h-screen w-full flex flex-col items-center justify-center px-4 sm:px-6 py-10">
      <section className="w-full max-w-md mx-auto glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6 overflow-hidden">
        {/* Header */}
        <header className="flex flex-col items-center text-center gap-2">
          <div className="flex items-center justify-center">
            <BrandMark showLocation={false} imgClassName="h-11" />
          </div>
          <div className="flex flex-col items-center gap-1.5 animate-fade-in-up">
            <h1 className="font-headline text-headline-lg text-on-surface mt-1">
              Sign in
            </h1>
            <p className="font-body text-body-md text-on-surface-muted">
              Access your QR passes, certificates, and event roles.
            </p>
          </div>
        </header>

        {/* Alerts */}
        {error && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
          >
            {error}
          </div>
        )}

        {/* Sign In Form */}
        <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="email-address" className="font-label text-label-md text-on-surface">
              Email Address <span className="text-status-danger">*</span>
            </label>
            <input
              id="email-address"
              type="email"
              required
              autoComplete="email"
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? "login-email-error" : undefined}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (emailError) setEmailError(null);
              }}
              placeholder="you@example.com"
              className={`h-11 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:ring-1 ${
                emailError
                  ? "border-status-danger focus:border-status-danger focus:ring-status-danger"
                  : "focus:border-primary focus:ring-primary"
              }`}
            />
            {emailError && (
              <p
                id="login-email-error"
                role="alert"
                className="font-body text-[12px] text-status-danger"
              >
                {emailError}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="account-password" className="font-label text-label-md text-on-surface">
                Password <span className="text-status-danger">*</span>
              </label>
              <Link
                href="/reset-password"
                className="font-label text-label-sm text-primary hover:text-primary-hover transition-colors"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <input
                id="account-password"
                type={showPassword ? "text" : "password"}
                required
                minLength={1}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full h-11 pl-3 pr-11 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-500 hover:text-slate-800 focus:outline-none focus:text-primary transition-colors"
              >
                {showPassword ? (
                  <svg
                    className="h-5 w-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2.5 12C4.6 7.8 8 5.5 12 5.5C16 5.5 19.4 7.8 21.5 12C19.4 16.2 16 18.5 12 18.5C8 18.5 4.6 16.2 2.5 12Z" />
                    <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
                  </svg>
                ) : (
                  <svg
                    className="h-5 w-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M9.9 5.75C10.58 5.58 11.28 5.5 12 5.5C16 5.5 19.4 7.8 21.5 12C20.66 13.68 19.58 15.08 18.28 16.15" />
                    <path d="M14.1 18.25C13.42 18.42 12.72 18.5 12 18.5C8 18.5 4.6 16.2 2.5 12C3.34 10.32 4.42 8.92 5.72 7.85" />
                    <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
                    <path d="M3.5 3.5L20.5 20.5" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] py-2.5 px-4 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors duration-state-change ease-state-change"
            >
              {submitting ? "Please wait..." : "Sign In →"}
            </button>
          </div>
        </form>

        <p className="font-body text-body-sm text-on-surface-muted text-center border-t border-border-footer pt-4">
          Need an account? Contact your Department HOD, Principal, or Campus Admin.
        </p>
      </section>
    </main>
  );
}
