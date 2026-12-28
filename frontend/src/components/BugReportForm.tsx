"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  AlertCircle,
  Bug,
  CheckCircle2,
  ImagePlus,
  Send,
  ShieldCheck,
  Trash2,
  UserCheck,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { MobileHeader } from "@/components/MobileHeader";
import {
  ApiError,
  bugReportsApi,
  type BugReportCategory,
  type BugReportItem,
} from "@/lib/api";
import { safeExternalUrl } from "@/lib/htmlSanitize";
import {
  ALLOWED_IMAGE_FORMAT_LABEL,
  BUG_REPORT_SCREENSHOT_MAX_LABEL,
  IMAGE_UPLOAD_ACCEPT,
  formatFileSize,
  validateImageFile,
} from "@/lib/uploadPolicy";

const CATEGORY_OPTIONS: readonly {
  value: BugReportCategory;
  label: string;
  hint: string;
}[] = [
  { value: "ui_layout", label: "UI / Layout", hint: "Visual glitches, alignment, or display issues" },
  { value: "tickets_qr", label: "Tickets / QR", hint: "Passes, QR codes, or scanning errors" },
  { value: "payments", label: "Payments", hint: "UPI details, UTR verification, or fees" },
  { value: "permissions", label: "Permissions", hint: "Access errors, roles, or login issues" },
  { value: "other", label: "Other", hint: "Anything else unexpected" },
];

interface FieldErrors {
  title?: string;
  description?: string;
  reporter_email?: string;
  page_url?: string;
  screenshot?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function BugReportForm() {
  const { user, authLoading } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [category, setCategory] = useState<BugReportCategory>("ui_layout");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [reporterEmail, setReporterEmail] = useState("");
  const [pageUrl, setPageUrl] = useState("");
  const [userAgent, setUserAgent] = useState("");
  const [website, setWebsite] = useState(""); // honeypot field
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<BugReportItem | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (document.referrer) {
      setPageUrl((prev) => prev || document.referrer.slice(0, 500));
    }
    if (navigator.userAgent) {
      setUserAgent(navigator.userAgent.slice(0, 500));
    }
  }, []);

  useEffect(() => {
    if (!screenshot) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(screenshot);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [screenshot]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;

    const check = validateImageFile(file, "bug_screenshot");
    if (!check.valid) {
      setFieldErrors((prev) => ({ ...prev, screenshot: check.error }));
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setFieldErrors((prev) => ({ ...prev, screenshot: undefined }));
    setScreenshot(file);
  };

  const clearScreenshot = () => {
    setScreenshot(null);
    setFieldErrors((prev) => ({ ...prev, screenshot: undefined }));
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const validate = (): FieldErrors => {
    const errors: FieldErrors = {};
    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    const trimmedEmail = reporterEmail.trim();
    const trimmedUrl = pageUrl.trim();

    if (trimmedTitle.length < 3) {
      errors.title = "Please enter a short title (at least 3 characters).";
    } else if (trimmedTitle.length > 160) {
      errors.title = "Title must be 160 characters or fewer.";
    }

    if (trimmedDesc.length < 10) {
      errors.description = "Please describe what happened (at least 10 characters).";
    } else if (trimmedDesc.length > 5000) {
      errors.description = "Description must be 5000 characters or fewer.";
    }

    if (!user && trimmedEmail) {
      if (trimmedEmail.length > 254 || !EMAIL_RE.test(trimmedEmail)) {
        errors.reporter_email = "Enter a valid email address or leave this blank.";
      }
    }

    if (trimmedUrl) {
      if (trimmedUrl.length > 500) {
        errors.page_url = "Page URL must be 500 characters or fewer.";
      } else if (!safeExternalUrl(trimmedUrl, { allowRelative: true })) {
        errors.page_url = "Enter a valid http(s) URL or relative path starting with /.";
      }
    }

    if (screenshot) {
      const check = validateImageFile(screenshot, "bug_screenshot");
      if (!check.valid) {
        errors.screenshot = check.error;
      }
    }

    return errors;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      const report = await bugReportsApi.create({
        category,
        title: title.trim(),
        description: description.trim(),
        reporter_email: user ? undefined : reporterEmail.trim(),
        page_url: pageUrl.trim(),
        user_agent: userAgent,
        website,
        screenshot,
      });
      setSubmitted(report);
    } catch (err) {
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : "Could not submit your bug report. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setSubmitted(null);
    setTitle("");
    setDescription("");
    setReporterEmail("");
    setWebsite("");
    setFieldErrors({});
    setSubmitError(null);
    clearScreenshot();
  };

  if (submitted) {
    const categoryLabel =
      CATEGORY_OPTIONS.find((opt) => opt.value === submitted.category)?.label ??
      submitted.category;

    return (
      <div className="flex flex-col gap-6 max-w-3xl mx-auto">
        <MobileHeader title="Report a Bug" backHref="/" backLabel="Explore" />
        <section className="glass-panel rounded-md p-8 border-2 border-slate-900/15 flex flex-col items-center text-center gap-4">
          <span className="w-14 h-14 rounded-full bg-emerald-500/15 text-emerald-700 border border-emerald-500/25 flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1.5">
            <h1 className="font-headline text-headline-lg text-on-surface">
              Bug report received
            </h1>
            <p className="font-body text-body-md text-on-surface-secondary max-w-md">
              Thanks for helping improve Passiffy. Our team has logged your report and will review it soon.
            </p>
          </div>

          <div className="w-full max-w-lg rounded-md bg-white/75 border border-slate-200/80 p-4 text-left flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 text-xs font-label">
              <span className="text-on-surface-muted uppercase tracking-wider">Reference ID</span>
              <span className="font-mono text-primary font-semibold">
                {submitted.id.slice(0, 8).toUpperCase()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs font-label">
              <span className="text-on-surface-muted uppercase tracking-wider">Category</span>
              <span className="px-2 py-0.5 rounded bg-primary-container text-primary font-semibold">
                {categoryLabel}
              </span>
            </div>
            <div className="pt-1 border-t border-slate-200/70">
              <p className="font-label text-label-md font-semibold text-on-surface break-words">
                {submitted.title}
              </p>
              <p className="font-body text-body-sm text-on-surface-secondary mt-1 line-clamp-3 whitespace-pre-wrap break-words">
                {submitted.description}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 mt-2">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 py-2 rounded-md glass-input font-label text-label-md font-semibold text-on-surface hover:border-primary hover:text-primary transition-colors"
            >
              <Bug className="w-4 h-4" aria-hidden="true" />
              <span>Submit Another Report</span>
            </button>
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 py-2 rounded-md bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md font-semibold shadow-sm transition-colors"
            >
              <span>Explore Events</span>
            </Link>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 md:gap-6 max-w-3xl mx-auto">
      <MobileHeader title="Report a Bug" backHref="/" backLabel="Explore" />

      <header className="hidden md:flex flex-col gap-1.5">
        <div className="inline-flex items-center gap-2 text-primary font-label text-label-sm font-semibold uppercase tracking-wider">
          <Bug className="w-4 h-4" aria-hidden="true" />
          <span>Support &amp; Feedback</span>
        </div>
        <h1 className="font-headline text-headline-lg text-on-surface">
          Report a Bug
        </h1>
        <p className="font-body text-body-md text-on-surface-secondary">
          Found something broken or acting strangely? No account is required—share what happened and we will look into it.
        </p>
      </header>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="glass-panel rounded-md p-5 sm:p-6 md:p-7 border border-slate-900/12 shadow-[4px_4px_0_rgba(29,78,216,0.08)] flex flex-col gap-6"
      >
        {/* Reporter Context Banner */}
        {!authLoading && user ? (
          <div className="flex items-center gap-3 rounded-md bg-primary-container/65 border border-primary/20 px-4 py-3">
            <UserCheck className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
            <p className="font-body text-body-sm text-on-surface">
              Submitting as <span className="font-semibold">{user.full_name}</span>{" "}
              <span className="text-on-surface-secondary">({user.email})</span>
            </p>
          </div>
        ) : !authLoading ? (
          <div className="flex items-center gap-3 rounded-md bg-white/70 border border-slate-200/80 px-4 py-3">
            <ShieldCheck className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
            <p className="font-body text-body-sm text-on-surface-secondary">
              Submitting as a <span className="font-semibold text-on-surface">guest</span>. Leaving an email below is optional if you would like a follow-up.
            </p>
          </div>
        ) : null}

        {submitError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md bg-status-danger-bg border border-status-danger/25 px-4 py-3 text-status-danger"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="font-body text-body-sm font-medium">{submitError}</p>
          </div>
        )}

        {/* Hidden honeypot input for basic bot filtering */}
        <div
          aria-hidden="true"
          className="absolute -left-[9999px] top-auto w-px h-px overflow-hidden opacity-0 pointer-events-none"
        >
          <label htmlFor="bug-report-website">Website</label>
          <input
            id="bug-report-website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </div>

        {/* Category Selector */}
        <fieldset className="flex flex-col gap-2.5">
          <legend className="font-label text-label-md font-semibold text-on-surface">
            Category <span className="text-status-danger">*</span>
          </legend>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
            {CATEGORY_OPTIONS.map((opt) => {
              const selected = category === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setCategory(opt.value)}
                  aria-pressed={selected}
                  title={opt.hint}
                  className={`min-h-[42px] px-3 py-2 rounded-md font-label text-label-sm font-semibold border transition-all text-center ${
                    selected
                      ? "bg-primary text-on-primary border-primary shadow-[2px_2px_0_rgba(15,23,42,0.18)]"
                      : "bg-white/75 text-on-surface-secondary border-slate-300/80 hover:border-primary/60 hover:text-primary"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Title */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="bug-report-title"
              className="font-label text-label-md font-semibold text-on-surface"
            >
              Title <span className="text-status-danger">*</span>
            </label>
            <span className="font-body text-[11px] text-on-surface-muted tabular-nums">
              {title.length}/160
            </span>
          </div>
          <input
            id="bug-report-title"
            name="title"
            type="text"
            required
            maxLength={160}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (fieldErrors.title) {
                setFieldErrors((prev) => ({ ...prev, title: undefined }));
              }
            }}
            placeholder="Short summary (e.g., QR code fails to load on Tickets page)"
            className={`w-full h-11 px-3.5 rounded-md glass-input font-body text-body-sm text-on-surface placeholder:text-on-surface-muted ${
              fieldErrors.title ? "border-status-danger focus:ring-status-danger" : ""
            }`}
          />
          {fieldErrors.title && (
            <p className="font-body text-xs text-status-danger">{fieldErrors.title}</p>
          )}
        </div>

        {/* Description */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="bug-report-description"
              className="font-label text-label-md font-semibold text-on-surface"
            >
              What happened / steps to reproduce <span className="text-status-danger">*</span>
            </label>
            <span className="font-body text-[11px] text-on-surface-muted tabular-nums">
              {description.length}/5000
            </span>
          </div>
          <textarea
            id="bug-report-description"
            name="description"
            required
            rows={5}
            maxLength={5000}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              if (fieldErrors.description) {
                setFieldErrors((prev) => ({ ...prev, description: undefined }));
              }
            }}
            placeholder={"1. Go to...\n2. Click on...\n3. See error..."}
            className={`w-full px-3.5 py-2.5 rounded-md glass-input font-body text-body-sm text-on-surface placeholder:text-on-surface-muted resize-y min-h-[120px] ${
              fieldErrors.description ? "border-status-danger focus:ring-status-danger" : ""
            }`}
          />
          {fieldErrors.description && (
            <p className="font-body text-xs text-status-danger">{fieldErrors.description}</p>
          )}
        </div>

        {/* Guest Contact Email */}
        {!user && !authLoading && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="bug-report-email"
              className="font-label text-label-md font-semibold text-on-surface"
            >
              Contact Email{" "}
              <span className="font-normal text-on-surface-muted">(optional)</span>
            </label>
            <input
              id="bug-report-email"
              name="reporter_email"
              type="email"
              maxLength={254}
              value={reporterEmail}
              onChange={(e) => {
                setReporterEmail(e.target.value);
                if (fieldErrors.reporter_email) {
                  setFieldErrors((prev) => ({ ...prev, reporter_email: undefined }));
                }
              }}
              placeholder="you@example.com"
              className={`w-full h-11 px-3.5 rounded-md glass-input font-body text-body-sm text-on-surface placeholder:text-on-surface-muted ${
                fieldErrors.reporter_email ? "border-status-danger focus:ring-status-danger" : ""
              }`}
            />
            {fieldErrors.reporter_email && (
              <p className="font-body text-xs text-status-danger">
                {fieldErrors.reporter_email}
              </p>
            )}
          </div>
        )}

        {/* Page URL */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="bug-report-page-url"
            className="font-label text-label-md font-semibold text-on-surface"
          >
            Page URL{" "}
            <span className="font-normal text-on-surface-muted">(optional)</span>
          </label>
          <input
            id="bug-report-page-url"
            name="page_url"
            type="text"
            maxLength={500}
            value={pageUrl}
            onChange={(e) => {
              setPageUrl(e.target.value);
              if (fieldErrors.page_url) {
                setFieldErrors((prev) => ({ ...prev, page_url: undefined }));
              }
            }}
            placeholder="https://passiffy.example.com/tickets"
            className={`w-full h-10 px-3.5 rounded-md glass-input font-body text-body-sm text-on-surface placeholder:text-on-surface-muted ${
              fieldErrors.page_url ? "border-status-danger focus:ring-status-danger" : ""
            }`}
          />
          {fieldErrors.page_url && (
            <p className="font-body text-xs text-status-danger">{fieldErrors.page_url}</p>
          )}
        </div>

        {/* Optional Screenshot Upload */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="bug-report-screenshot"
              className="font-label text-label-md font-semibold text-on-surface"
            >
              Screenshot{" "}
              <span className="font-normal text-on-surface-muted">(optional)</span>
            </label>
            <span className="font-body text-[11px] text-on-surface-muted">
              {ALLOWED_IMAGE_FORMAT_LABEL} · max {BUG_REPORT_SCREENSHOT_MAX_LABEL}
            </span>
          </div>

          <input
            ref={fileInputRef}
            id="bug-report-screenshot"
            name="screenshot"
            type="file"
            accept={IMAGE_UPLOAD_ACCEPT}
            onChange={handleFileChange}
            className="sr-only"
          />

          {screenshot && previewUrl ? (
            <div className="rounded-md bg-white/75 border border-slate-200 p-3 flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt="Screenshot preview"
                className="w-16 h-16 rounded object-cover border border-slate-200 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="font-label text-label-sm font-semibold text-on-surface truncate">
                  {screenshot.name}
                </p>
                <p className="font-body text-xs text-on-surface-muted">
                  {formatFileSize(screenshot.size)}
                </p>
              </div>
              <button
                type="button"
                onClick={clearScreenshot}
                aria-label="Remove screenshot"
                className="w-9 h-9 rounded-md border border-slate-200 text-on-surface-secondary hover:text-status-danger hover:border-status-danger/40 hover:bg-status-danger-bg flex items-center justify-center transition-colors shrink-0"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full rounded-md border border-dashed border-primary/40 bg-white/55 hover:bg-primary-container/35 px-4 py-5 flex flex-col items-center justify-center gap-1.5 text-center transition-colors"
            >
              <ImagePlus className="w-5 h-5 text-primary" aria-hidden="true" />
              <span className="font-label text-label-sm font-semibold text-on-surface">
                Click to attach a screenshot
              </span>
              <span className="font-body text-xs text-on-surface-muted">
                Helps us spot visual or error messages faster
              </span>
            </button>
          )}
          {fieldErrors.screenshot && (
            <p className="font-body text-xs text-status-danger">{fieldErrors.screenshot}</p>
          )}
        </div>

        {/* Auto-attached Technical Info Note */}
        {userAgent && (
          <div className="rounded-md bg-slate-900/[0.03] border border-slate-200/70 px-3.5 py-2.5">
            <p className="font-label text-[11px] uppercase tracking-wider text-on-surface-muted mb-0.5">
              Browser info (attached automatically)
            </p>
            <p className="font-mono text-[11px] text-on-surface-secondary break-all">
              {userAgent}
            </p>
          </div>
        )}

        {/* Submit Row */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-200/70">
          <Link
            href="/"
            className="inline-flex items-center justify-center min-h-[42px] px-4 py-2 rounded-md glass-input font-label text-label-md text-on-surface-secondary hover:text-on-surface transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-6 py-2 rounded-md bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md font-semibold shadow-[2px_2px_0_rgba(15,23,42,0.18)] transition-colors disabled:opacity-60"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            <span>{submitting ? "Submitting..." : "Submit Bug Report"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
