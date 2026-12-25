"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, CheckCircle2 } from "lucide-react";

import { BrandMark } from "@/components/BrandMark";
import { BRAND } from "@/config/brand";
import { ApiError, authApi } from "@/lib/api";
import { getEmailError, normalizeEmail } from "@/lib/validation";

export function ResetPasswordPanel() {
  const searchParams = useSearchParams();
  const uid = searchParams.get("uid")?.trim() || "";
  const token = searchParams.get("token")?.trim() || "";
  const hasResetParams = Boolean(uid && token);

  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleForgotSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextEmailError = getEmailError(email);
    setEmailError(nextEmailError);
    if (nextEmailError) {
      setError(null);
      setSuccessMessage(null);
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const res = await authApi.forgotPassword(normalizeEmail(email));
      setSuccessMessage(res.detail);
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

  const handleResetSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApi.resetPassword({
        uid,
        token,
        new_password: newPassword,
      });
      setSuccessMessage(res.detail);
      setNewPassword("");
      setConfirmPassword("");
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

  return (
    <section className="w-full max-w-lg mx-auto glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <BrandMark showLocation={false} />
        <h1 className="font-headline text-headline-lg text-on-surface mt-1">
          {hasResetParams ? "Set a new password" : "Reset your password"}
        </h1>
        <p className="font-body text-body-md text-on-surface-muted">
          {hasResetParams
            ? `Choose a new password for your ${BRAND.name} account.`
            : "Enter the email address associated with your account and we'll send you a reset link."}
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded bg-status-live-bg border border-status-live/20 text-status-live font-body text-body-sm flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{successMessage}</span>
        </div>
      )}

      {hasResetParams ? (
        successMessage ? (
          <div className="pt-1">
            <Link
              href="/register?mode=login"
              className="w-full min-h-[44px] py-2.5 px-4 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-colors duration-state-change ease-state-change flex items-center justify-center"
            >
              Return to Sign In →
            </Link>
          </div>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={handleResetSubmit}>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="new-password" className="font-label text-label-md text-on-surface">
                New Password <span className="text-status-danger">*</span>
              </label>
              <input
                id="new-password"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="confirm-password" className="font-label text-label-md text-on-surface">
                Confirm Password <span className="text-status-danger">*</span>
              </label>
              <input
                id="confirm-password"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] py-2.5 px-4 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors duration-state-change ease-state-change"
              >
                {submitting ? "Updating password..." : "Reset Password →"}
              </button>
            </div>
          </form>
        )
      ) : (
        <form className="flex flex-col gap-4" noValidate onSubmit={handleForgotSubmit}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="reset-email" className="font-label text-label-md text-on-surface">
              Email Address <span className="text-status-danger">*</span>
            </label>
            <input
              id="reset-email"
              type="email"
              required
              autoComplete="email"
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? "reset-email-error" : undefined}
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
                id="reset-email-error"
                role="alert"
                className="font-body text-[12px] text-status-danger"
              >
                {emailError}
              </p>
            )}
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] py-2.5 px-4 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors duration-state-change ease-state-change"
            >
              {submitting ? "Sending reset link..." : "Send Reset Link →"}
            </button>
          </div>
        </form>
      )}

      <div className="border-t border-border-footer pt-4 flex items-center justify-center">
        <Link
          href="/register?mode=login"
          className="inline-flex items-center gap-1.5 font-label text-label-md text-primary hover:text-primary-hover transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Sign In</span>
        </Link>
      </div>
    </section>
  );
}
