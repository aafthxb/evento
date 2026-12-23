"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { User } from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { BrandMark } from "@/components/BrandMark";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  BRAND,
  FALLBACK_DEPARTMENTS,
  PROGRAM_LEVELS,
  YEAR_OPTIONS_BY_LEVEL,
  type ProgramLevel,
} from "@/config/brand";
import {
  ApiError,
  authApi,
  communitiesApi,
  type Community,
} from "@/lib/api";
import { fileToDataUrl, prepareImageForUpload } from "@/lib/imageCompression";
import {
  ALLOWED_IMAGE_FORMAT_LABEL,
  AVATAR_IMAGE_MAX_LABEL,
  IMAGE_UPLOAD_ACCEPT,
} from "@/lib/uploadPolicy";

type AuthMode = "signup" | "login";

interface DepartmentOption {
  id?: string;
  name: string;
  slug: string;
}

export function AuthCardSkeleton() {
  return (
    <main className="min-h-screen w-full flex flex-col items-center justify-center px-4 sm:px-6 py-10">
      <section
        aria-busy="true"
        aria-label="Loading account page"
        className="w-full max-w-lg mx-auto glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6"
      >
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-36" />
          <Skeleton className="h-7 w-56 max-w-full mt-1" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <Skeleton className="h-11 w-full rounded-md" />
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const modeParam = searchParams.get("mode");
  const requestedMode: AuthMode =
    modeParam === "signup" || modeParam === "register" ? "signup" : "login";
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

  const [mode, setMode] = useState<AuthMode>(requestedMode);

  useEffect(() => {
    setMode(requestedMode);
  }, [requestedMode]);

  // Redirect already signed-in users visiting /register directly to /profile.
  useEffect(() => {
    if (!authLoading && user && !isPasswordResetFlow) {
      router.replace("/profile");
    }
  }, [authLoading, user, isPasswordResetFlow, router]);

  const [departments, setDepartments] = useState<DepartmentOption[]>([
    ...FALLBACK_DEPARTMENTS,
  ]);

  // Form fields
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [programLevel, setProgramLevel] = useState<ProgramLevel>("UG");
  const [department, setDepartment] = useState<string>(FALLBACK_DEPARTMENTS[0].name);
  const [yearOfStudy, setYearOfStudy] = useState<number>(1);
  const [registerNo, setRegisterNo] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const yearOptions = useMemo(() => YEAR_OPTIONS_BY_LEVEL[programLevel], [programLevel]);

  // Load department communities from API (graceful fallback if backend isn't running yet)
  useEffect(() => {
    let active = true;
    communitiesApi
      .list({ kind: "department" })
      .then((items: Community[]) => {
        if (!active || items.length === 0) return;
        const mapped = items.map((c) => ({ id: c.id, name: c.name, slug: c.slug }));
        setDepartments(mapped);
        setDepartment((prev) =>
          mapped.some((m) => m.name === prev) ? prev : mapped[0].name
        );
      })
      .catch(() => {
        // Keep FALLBACK_DEPARTMENTS
      });
    return () => {
      active = false;
    };
  }, []);

  const handleProgramLevelChange = (nextLevel: ProgramLevel) => {
    setProgramLevel(nextLevel);
    const maxYear = nextLevel === "PG" ? 2 : 4;
    if (yearOfStudy > maxYear) {
      setYearOfStudy(1);
    }
  };

  const handlePhotoSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    const prepared = await prepareImageForUpload(file, {
      kind: "avatar",
      maxDimension: 512,
      alwaysCompress: true,
      preferredMimeTypes: ["image/webp", "image/jpeg"],
    });
    if ("error" in prepared) {
      setError(prepared.error);
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(prepared.file);
      setPhotoPreview(dataUrl);
    } catch {
      setError("Could not read selected image.");
    }
  };

  const selectedDeptObj = departments.find((d) => d.name === department);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      if (mode === "login") {
        const res = await authApi.login({ email: email.trim(), password });
        setUser(res.user);
        router.push(nextPath);
        router.refresh();
        return;
      }

      if (!registerNo.trim()) {
        setError("Roll Number is required.");
        setSubmitting(false);
        return;
      }

      const res = await authApi.signup({
        full_name: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        password,
        ...(photoPreview ? { avatar_url: photoPreview } : {}),
        program_level: programLevel,
        department_id: selectedDeptObj?.id || null,
        department,
        year_of_study: yearOfStudy,
        register_no: registerNo.trim(),
      });
      setUser(res.user);
      router.push("/dashboard");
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

  const isLogin = mode === "login";

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set("mode", nextMode === "signup" ? "register" : "login");
    window.history.replaceState(null, "", `?${params.toString()}`);
  };

  return (
    <main className="min-h-screen w-full flex flex-col items-center justify-center px-4 sm:px-6 py-10">
      <section
        className={`w-full max-w-lg mx-auto glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6 overflow-hidden transition-[max-height,opacity] duration-300 ease-out ${
          isLogin ? "max-h-[760px]" : "max-h-[1600px]"
        }`}
      >
        {/* Header */}
        <header className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <BrandMark showLocation={false} />
          </div>
          <div key={mode} className="flex flex-col gap-2 animate-fade-in-up">
            <h1 className="font-headline text-headline-lg text-on-surface mt-1">
              {isLogin ? `Sign in to ${BRAND.name}` : BRAND.copy.registerHeading}
            </h1>
            <p className="font-body text-body-md text-on-surface-muted">
              {isLogin
                ? "Access your QR passes, certificates, and event roles."
                : BRAND.copy.registerSubheading}
            </p>
          </div>
        </header>

        {/* Mode Switch */}
        <SlidingTabs
          ariaLabel="Account mode"
          fullWidth
          value={mode}
          onChange={switchMode}
          buttonClassName="min-h-[40px] font-label text-label-md"
          pillClassName="bg-primary-container shadow-sm border border-white/70 rounded-md"
          activeTextClassName="text-primary font-semibold"
          options={[
            { value: "login", label: "Sign In" },
            { value: "signup", label: "Create Account" },
          ]}
        />

        <div key={mode} className="flex flex-col gap-6 animate-fade-in-up">
          {/* Optional Photo Upload Row */}
          {!isLogin && (
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full bg-surface-subtle border border-border-strong flex items-center justify-center shrink-0 overflow-hidden">
                {photoPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photoPreview}
                    alt="Profile preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User className="w-6 h-6 text-on-surface-muted" aria-hidden="true" />
                )}
              </div>
              <div className="flex flex-col items-start gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={IMAGE_UPLOAD_ACCEPT}
                  className="hidden"
                  onChange={handlePhotoSelect}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 min-h-[36px] rounded glass-input text-on-surface hover:border-primary hover:text-primary font-label text-label-sm transition-colors"
                >
                  Upload Photo (Optional)
                </button>
                <span className="font-body text-label-sm text-on-surface-muted">
                  {ALLOWED_IMAGE_FORMAT_LABEL} · max {AVATAR_IMAGE_MAX_LABEL}
                </span>
              </div>
            </div>
          )}

          {/* Alerts */}
          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
            >
              {error}
            </div>
          )}

          {/* Form */}
          <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
            {!isLogin && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="full-name" className="font-label text-label-md text-on-surface">
                  Full Name <span className="text-status-danger">*</span>
                </label>
                <input
                  id="full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </div>
            )}

            {/* Email & Phone */}
            <div className={`grid grid-cols-1 ${!isLogin ? "sm:grid-cols-2" : ""} gap-4`}>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="email-address" className="font-label text-label-md text-on-surface">
                  Email Address <span className="text-status-danger">*</span>
                </label>
                <input
                  id="email-address"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="h-11 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </div>
              {!isLogin && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="phone-number" className="font-label text-label-md text-on-surface">
                    Phone Number <span className="text-status-danger">*</span>
                  </label>
                  <input
                    id="phone-number"
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98470 00000"
                    className="h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              )}
            </div>

            {/* Password */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="account-password" className="font-label text-label-md text-on-surface">
                  Password <span className="text-status-danger">*</span>
                </label>
                {isLogin && (
                  <Link
                    href="/reset-password"
                    className="font-label text-label-sm text-primary hover:text-primary-hover transition-colors"
                  >
                    Forgot password?
                  </Link>
                )}
              </div>
              <input
                id="account-password"
                type="password"
                required
                minLength={isLogin ? 1 : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isLogin ? "Enter your password" : "At least 8 characters"}
                className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>

            {!isLogin && (
              <>
                {/* Program Level Segmented Selector (UG / PG) */}
                <div className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-on-surface">
                    Program Level <span className="text-status-danger">*</span>
                  </span>
                  <SlidingTabs
                    role="radiogroup"
                    ariaLabel="Program Level"
                    fullWidth
                    value={programLevel}
                    onChange={handleProgramLevelChange}
                    className="h-11 bg-slate-200/60 border border-slate-300/60 p-1 !rounded-xl"
                    buttonClassName="h-full font-label text-label-md !rounded-lg"
                    pillClassName="bg-white shadow-sm ring-1 ring-slate-200/80 rounded-lg"
                    activeTextClassName="text-[#1D4ED8] font-semibold"
                    inactiveTextClassName="text-slate-600 hover:text-slate-900"
                    options={PROGRAM_LEVELS.map((level) => ({
                      value: level,
                      label: level,
                    }))}
                  />
                </div>

                {/* Department & Dynamic Year of Study */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="department-select"
                      className="font-label text-label-md text-on-surface"
                    >
                      Department <span className="text-status-danger">*</span>
                    </label>
                    <select
                      id="department-select"
                      required
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    >
                      {departments.map((dept) => (
                        <option key={dept.slug} value={dept.name}>
                          {dept.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="year-select"
                      className="font-label text-label-md text-on-surface"
                    >
                      Year of Study <span className="text-status-danger">*</span>
                    </label>
                    <select
                      id="year-select"
                      required
                      value={yearOfStudy}
                      onChange={(e) => setYearOfStudy(Number(e.target.value))}
                      className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    >
                      {yearOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Roll Number */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="register-no" className="font-label text-label-md text-on-surface">
                    Roll Number <span className="text-primary">*</span>
                  </label>
                  <input
                    id="register-no"
                    type="text"
                    required
                    value={registerNo}
                    onChange={(e) => setRegisterNo(e.target.value.toUpperCase())}
                    placeholder="e.g. 07"
                    className="h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              </>
            )}

            {/* Submit */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] py-2.5 px-4 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors duration-state-change ease-state-change"
              >
                {submitting
                  ? "Please wait..."
                  : isLogin
                    ? "Sign In →"
                    : "Save & Continue →"}
              </button>
            </div>
          </form>

          {/* Footnote */}
          {!isLogin && (
            <p className="font-body text-body-sm text-on-surface-muted text-center border-t border-border-footer pt-4">
              {BRAND.copy.registerFootnote}
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
