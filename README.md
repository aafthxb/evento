<div align="center">

# Passiffy — Campus Event Management Platform

A mobile-first, desktop-friendly Progressive Web App for campus event discovery, QR ticketing, attendance tracking, automated certificates, and department OD letters.

<p>
  <img src="https://img.shields.io/badge/Next.js-15-1D4ED8?style=flat-square&logo=nextdotjs&logoColor=white&labelColor=0F172A" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/React-19-1D4ED8?style=flat-square&logo=react&logoColor=white&labelColor=0F172A" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-1D4ED8?style=flat-square&logo=typescript&logoColor=white&labelColor=0F172A" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-1D4ED8?style=flat-square&logo=tailwindcss&logoColor=white&labelColor=0F172A" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Django-6.1-1D4ED8?style=flat-square&logo=django&logoColor=white&labelColor=0F172A" alt="Django 6.1" />
  <img src="https://img.shields.io/badge/Django_Ninja-REST_API-1D4ED8?style=flat-square&logo=python&logoColor=white&labelColor=0F172A" alt="Django Ninja" />
  <img src="https://img.shields.io/badge/Supabase-Postgres_%26_Storage-1D4ED8?style=flat-square&logo=supabase&logoColor=white&labelColor=0F172A" alt="Supabase" />
</p>

<p>
  <a href="#overview">Overview</a> ·
  <a href="#features">Features</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#rbac">RBAC</a> ·
  <a href="#performance-caching--deployment">Performance &amp; Deployment</a> ·
  <a href="#local-setup">Local Setup</a>
</p>

</div>

> **Branding Notice:** **Passiffy** is the campus event management platform for **WMO Arts and Science College**. All brand names, monograms, taglines, campus defaults, and theme tokens are centralized in [`frontend/src/config/brand.ts`](frontend/src/config/brand.ts) and `.env` (`APP_NAME`, `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_BRAND_MONOGRAM`, `NEXT_PUBLIC_PRIMARY_COLOR`) for effortless rebranding.

---

## Overview

Passiffy unifies public event discovery, student registration, UPI payment verification, QR check-in, certificate generation, and department-wise OD letters into a single PWA built with **Next.js 15 (App Router)**, **Django 6.1 + Django Ninja**, **Supabase PostgreSQL & Storage**, **Vercel** (frontend), and **Render** (backend).

---

## Features

### Key Highlights

| Area | Highlights |
| :--- | :--- |
| **Liquid Glass & Mobile UI** | Frosted translucent surfaces across `AppShell`, `Sidebar`, modals, and unified `SlidingTabs` (consistent height and padding across Explore Events and My Tickets), layout-matched loading skeletons across all routes (`PageSkeletons.tsx`) to prevent layout shift, tactile mobile liquid-glass button utilities (`.btn-glass-primary`, `.btn-glass-danger`, `.btn-glass-secondary`, `.btn-glass-tint`, `.btn-glass-success`), a responsive `MobileHeader`, and a floating `MobileTabBar` with a GPU-composited sliding pill indicator. |
| **Dedicated Routes & Profile** | `/profile` (split from `/register`) provides a read-only-first profile view with an explicit `Edit` flow, validated avatar upload (JPEG/PNG/WebP, max 512 KB), and the `Admin` badge; `/register` handles Sign In, Create Account, and password reset only. |
| **Clean Management Routes** | Top-level permission-gated routes (with permanent redirects from legacy `/admin/*` URLs): `/roles` (Roles & Access management, user directory, Role & Department filters, Refresh, filtered CSV export), `/accounts` (single + CSV bulk account provisioning), `/communities` (Admin-only Departments & Clubs management), and `/logs` (Audit Logs with full actions filter, time-range filter, and CSV/JSON export). |
| **Dashboard & Notifications** | Pending Approvals and Notifications display request submission timestamps (relative + exact local time with full date/time tooltips). |
| **9-Tab Organizer Hub** | Unified `/manage/[slug]` workspace (`Overview`, `Edit Event`, `Guests`, `Insights`, `Payments & Waitlist`, `Team & Collaborators`, `Ticket & Cert Builder`, `QR Scanner`, `OD Letters & Report`) with horizontal arrow-button tab scrolling. |
| **Guests & Insights Panels** | Event-scoped registration table with **Department** filter (combined with Search, Program, Year, Status, and filtered CSV export), UPI proof lightbox, `AM`/`PM` check-in toggles, KPI cards, registration vs. attendance trends, department breakdown, and `7d`/`30d`/`Semester`/`All Time` filtering. |
| **Ranked, Scoped RBAC** | Numeric `rank`-based hierarchy (`10`–`100`) enforced on both UI controls and Django Ninja endpoints (`403 Forbidden` outside authorized scope), with auto-assigned `student` roles on signup and student drafts entering `Pending Review`. |
| **Image Upload Policy** | Site-wide JPEG/PNG/WebP validation (MIME, extension, magic bytes, Pillow decode) mirrored across frontend and backend: **512 KB** cap for avatars and **1 MB** cap for general/event/payment/template/report uploads, with client-side Canvas compression. |
| **QR Scanner Check-in UX** | Fast back-to-back scanning (`750ms` valid / `1100ms` duplicate or error cooldowns), non-blocking roster refresh, and `createPortal`-based auto-dismissing floating toast notifications (`z-[100]`, clearing `MobileTabBar`). |
| **Event Registration Confirmation** | Floating `createPortal` confirmation toast with a quick link to `/tickets`, alongside the persistent `Registered · View in My Tickets` card state. |
| **Sign-in & Auth Polish** | Centered auth card layout, custom rounded inline SVG password visibility toggle (closed eyelid when hidden, open eye when visible), and native browser password-reveal suppression (`::-ms-reveal` / `::-ms-clear`). |
| **PWA & Mobile** | Solid-background maskable Android icon support (`icon-512-maskable.png`) to avoid the black circular splash background, and mobile/PWA `SplashIntro` guards. |
| **Student & Organizer Core** | SSR public event discovery, offline-ready QR passes (`@serwist/next` + IndexedDB), automated ReportLab certificates, chunked email delivery, and department-wise OD letters. |

### Management Hub & Workflows

- **Public Discovery & Auth:** No-login SSR discovery feed (`/`) grouped into Ongoing/Today, Upcoming, and Past events; `/register` offers a centered Sign In card with a custom rounded inline SVG password visibility toggle (closed eyelid when hidden, open eye when visible) and native `::-ms-reveal` / `::-ms-clear` suppression, alongside password reset (`/reset-password`).
- **Dedicated Profile (`/profile`):** Read-only-first personal details, academic profile, validated avatar upload (`POST /api/auth/me/avatar` or `PATCH /api/auth/me`, JPEG/PNG/WebP ≤ 512 KB), assigned roles, passes/certificates shortcuts, an explicit `Edit` flow, and the `Admin` badge.
- **Management & Admin Routes (clean URLs with permanent `/admin/*` redirects in `next.config.ts`):**
  - `/roles` (formerly `/admin/roles`) — Roles & Access management, user directory, Role & Department filters, Refresh, and filtered CSV export (`Name`, `Email`, `Account Type`, `Department`, `Program / Year`, `Roll Number`, `Phone`).
  - `/accounts` (formerly `/admin/accounts`) — Account provisioning (single + CSV bulk import) for Admin, Principal, and HOD.
  - `/communities` (formerly `/admin/communities`) — Departments & Clubs management (Admin-only).
  - `/logs` (formerly `/admin/logs`) — Audit logs with full actions filter, time-range filter, and CSV/JSON export (`logs.view`, `GET /api/admin/logs`).
- **Pending Approvals & Notifications:** Event approval cards and the notification bell display request submission timestamps (relative + exact local time, with a full date/time tooltip).
- **Guests Tab Filtering & Export:** Event Hub **Guests** tab includes a **Department** filter combined with Search, Program, Year, Status, and filtered CSV export.
- **Rich Event Editor:** Tiptap rich-text descriptions, banner/logo uploads (`POST /api/events/{event_id}/media/upload`, JPEG/PNG/WebP ≤ 1 MB), custom slugs, campus venue selector, registration windows, and `Pending Review` submission/publish controls.
- **Payments & Waitlist:** Waitlist approval queue, multi-competition ticket tiers (`event_tickets`), round-robin Multi-UPI pool (`event_upi_accounts`) with daily caps, and UTR/screenshot verification (`<= 1 MB` compressed image upload).
- **Ticket & Certificate Builder:** Split-screen visual editor with preset or custom JPEG/PNG/WebP backgrounds (max 1 MB), draggable dynamic fields, X/Y coordinate & typography inspector, sample PDF preview, and test email.
- **QR Scanner & Dual-Session Attendance:** Rear-camera `html5-qrcode` scanner with ticket-tier filtering, manual lookup override, fast back-to-back cooldowns (`750ms` valid / `1100ms` duplicate or error), non-blocking roster refresh, `createPortal` floating toast notifications (`z-[100]`, clearing `MobileTabBar`), and `single` or `dual` (Morning + Afternoon) attendance eligibility before certificate issuance.
- **OD Letters & Post-Event Reports:** Department → Program Level (`UG`/`PG`) → Year of Study OD letter PDFs addressed to each HoD, plus a guided post-event report wizard with photo attachments.

---

## Architecture

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend & PWA** | Next.js 15 (`^15.2.0`), React 19, TypeScript, Tailwind CSS, `@serwist/next` | SSR public event discovery & social link previews, student pass/certificate portal, **9-tab organizer hub** (`Overview`, `Edit Event`, `Guests`, `Insights`, `Payments & Waitlist`, `Team & Collaborators`, `Ticket & Cert Builder`, `QR Scanner`, `OD Letters & Report`) with Liquid Glass styling and MakeMyPass-style arrow-button horizontal scrolling, offline QR pass caching |
| **Backend API** | Python Django 6.1, Django Ninja, `django-ninja-jwt`, Pydantic v2 | Stateless REST API (`/api/*`), JWT auth, RBAC & `event_id`-scoped collaborator checks, Django Admin back office |
| **Database & Storage** | Supabase PostgreSQL (pooler + direct) & Supabase Storage | Relational data (`profiles`, `communities`, `events`, `event_tickets`, `registrations`, `event_reports`), public banners/templates & private payment screenshots |
| **PDF & Email** | ReportLab, `pypdf`, Pillow, Resend / SMTP | Certificate stamping, department-wise OD letters, post-event report PDFs, and chunked certificate email delivery |
| **Hosting** | Vercel (Frontend) & Render (Backend) | Next.js App Router SSR/PWA on Vercel; Gunicorn `gthread` Django API on Render |

<details>
<summary><strong>Project Structure</strong> (click to expand)</summary>

```text
passiffy/
├── .env.example
├── README.md
├── render.yaml                         # Render web service (Gunicorn gthread + migrations)
├── design-ref/                         # Local UI/design references (excluded from prod builds)
├── docs/
│   └── College_Event_Management_PRD-v14.docx
├── backend/
│   ├── manage.py
│   ├── requirements.txt
│   ├── api/                            # Vercel Python entrypoint
│   ├── config/
│   │   ├── middleware.py               # ApiCacheControlMiddleware (fail-closed no-store on private APIs)
│   │   ├── permissions.py              # RBAC & event_id-scoped permission decorators
│   │   ├── settings.py                 # Django 6.1, Supabase/SQLite, DB_CONN_MAX_AGE, LocMemCache, JWT, CORS
│   │   ├── upload_policy.py            # Canonical JPEG/PNG/WebP format & byte-cap constants
│   │   └── urls.py                     # /admin/, /api/, DEBUG-only MEDIA_URL serving
│   └── core/
│       ├── models.py                   # Profile, Role (with rank), Community, Event, EventTicket, Registration, EventReport, AuditLog
│       ├── schemas.py                  # Pydantic v2 / Django Ninja request & response schemas
│       ├── tests.py                    # Unit, RBAC, audit log, & image upload policy tests
│       ├── management/commands/
│       │   ├── enable_supabase_rls.py  # Enables default-deny RLS on public Postgres tables
│       │   ├── ensure_superuser.py     # Creates/updates superuser from env vars on deploy
│       │   └── seed_initial_data.py    # Seeds 7 built-in ranked roles, communities, & backfills UserRoles
│       ├── migrations/
│       │   ├── 0001_initial.py
│       │   ├── 0002_role_rank.py       # Adds Role.rank for hierarchical RBAC
│       │   ├── 0003_profile_ci_email_unique.py
│       │   ├── 0004_event_approved_by_auditlog.py
│       │   ├── 0005_alter_profile_avatar_url.py # Profile.avatar_url -> TextField for validated data URIs
│       │   ├── 0006_profile_account_type_designation_staff_id.py
│       │   ├── 0007_notification.py
│       │   ├── 0008_community_uniq_community_name_ci_and_more.py
│       │   ├── 0009_rename_profile_register_no_to_roll_number.py
│       │   ├── 0010_backfill_missing_user_roles.py
│       │   ├── 0011_rename_community_lead_to_club_lead.py
│       │   ├── 0012_seed_admin_account_and_log_permissions.py
│       │   ├── 0013_users_directory_permissions_principal_hod.py
│       │   ├── 0014_enable_principal_hod_role_assignment.py # Enables Principal/HOD scoped role assignment
│       │   └── 0015_enable_principal_hod_accounts_create.py # Enables Principal/HOD account provisioning
│       ├── routers/
│       │   ├── accounts.py             # Account provisioning (single + CSV bulk import)
│       │   ├── admin_logs.py           # Paginated audit logs, filters & CSV/JSON export (/api/admin/logs)
│       │   ├── attendance.py           # QR scan, roster, certificate status/download/batch email
│       │   ├── auth.py                 # Signup, JWT login, profile, avatar upload (/api/auth/me/avatar)
│       │   ├── communities.py          # Community CRUD & leadership assignment
│       │   ├── events.py               # Event CRUD, approval, collaborators, media upload
│       │   ├── notifications.py        # In-app notifications & timestamps
│       │   ├── registrations.py        # Registration, waitlist, ticket tiers, UPI pool, verification
│       │   ├── reports.py              # Department OD letter PDFs & EventReport Q&A/PDF
│       │   └── roles.py                # Role definitions, directory, filters & scoped assignments
│       └── services/
│           ├── audit.py                # AuditLog recording helper
│           ├── bootstrap.py            # Built-in role, community seeders & UserRole backfill
│           ├── cache.py                # Public catalog cache helpers
│           ├── events.py               # Timeline bucketing & event serialization
│           ├── media_validation.py     # Magic-byte, Pillow decode, data-URI & URL validators
│           ├── pdf_certs.py            # ReportLab certificate stamping & chunked email sender
│           ├── pdf_documents.py        # ReportLab Platypus OD letter & EventReport PDF builders
│           ├── rls.py                  # PostgreSQL RLS enforcement helper
│           ├── storage.py              # Supabase Storage REST client, local fallback & DB avatar persistence
│           └── ticketing.py            # QR tokens, round-robin UPI rotation, template defaults
└── frontend/
    ├── next.config.ts                  # @serwist/next PWA config + permanent /admin/* redirects
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── app/
        │   ├── sw.ts                   # Serwist service worker (NetworkOnly private APIs; offline /tickets & /certificates)
        │   ├── page.tsx                # SSR public event discovery feed
        │   ├── register/page.tsx       # Sign In & Create Account
        │   ├── reset-password/page.tsx
        │   ├── profile/page.tsx        # Read-only-first profile, Edit flow, avatar upload & Admin badge
        │   ├── dashboard/page.tsx
        │   ├── communities/page.tsx    # Departments & Clubs management (Admin-only)
        │   ├── accounts/page.tsx       # Account provisioning (single + CSV bulk import)
        │   ├── roles/page.tsx          # Roles & Access management, directory & CSV export
        │   ├── logs/page.tsx           # Audit logs viewer & CSV/JSON export (logs.view)
        │   ├── guests/page.tsx
        │   ├── insights/page.tsx
        │   ├── tickets/page.tsx
        │   ├── certificates/page.tsx
        │   ├── event/[slug]/page.tsx   # SSR public event detail & registration page
        │   ├── manage/page.tsx         # Organizer dashboard & approval queue
        │   └── manage/[slug]/page.tsx  # 9-tab Event Management Hub
        ├── components/
        │   ├── AccountProvisioningPanel.tsx
        │   ├── AdminCommunitiesPanel.tsx
        │   ├── AdminModal.tsx
        │   ├── AppShell.tsx
        │   ├── AuditLogsPanel.tsx
        │   ├── AuthProvider.tsx        # Persistent in-memory auth state
        │   ├── BrandMark.tsx
        │   ├── CollaboratorsPanel.tsx
        │   ├── CommunitiesManager.tsx
        │   ├── DashboardPendingApprovals.tsx
        │   ├── EventDiscoveryFeed.tsx
        │   ├── EventEditor.tsx
        │   ├── EventManagementHub.tsx
        │   ├── EventRegistrationPanel.tsx
        │   ├── GuestsPanel.tsx
        │   ├── InsightsPanel.tsx
        │   ├── MobileHeader.tsx        # Stitch-aligned frosted mobile top header
        │   ├── MobileTabBar.tsx        # Floating mobile bottom bar with sliding pill indicator
        │   ├── NotificationBell.tsx
        │   ├── ODAndReportsPanel.tsx
        │   ├── PageSkeletons.tsx       # Layout-matched loading skeletons across all routes
        │   ├── PaginationBar.tsx
        │   ├── PastParticipantsLookup.tsx
        │   ├── PaymentsWaitlistPanel.tsx
        │   ├── ProfileView.tsx
        │   ├── PwaInstallPrompt.tsx
        │   ├── QRScannerPanel.tsx
        │   ├── ResetPasswordPanel.tsx
        │   ├── RichTextEditor.tsx
        │   ├── RolesManager.tsx
        │   ├── Sidebar.tsx
        │   ├── StudentRegistrationForm.tsx
        │   ├── TemplateBuilderPanel.tsx
        │   ├── UserDetailDrawer.tsx
        │   └── ui/                     # SlidingTabs (useLayoutEffect + ResizeObserver) & shared primitives
        ├── config/
        │   └── brand.ts                # Centralized brand identity, colors, copy & hub tabs
        └── lib/
            ├── api.ts                  # Typed API client with pre-upload policy checks
            ├── authSnapshot.ts         # Non-sensitive display snapshot to avoid auth flash
            ├── imageCompression.ts     # Client-side Canvas resize/compression for uploads
            ├── memoryCache.ts          # Session-scoped in-memory SWR cache (cleared on sign-out)
            ├── offline-qr.ts           # IndexedDB + localStorage offline QR pass cache
            ├── permissions.ts          # Frontend permission helpers (canManageCommunities, canManageRoles)
            └── uploadPolicy.ts         # Mirrored JPEG/PNG/WebP format & size-limit constants
```

</details>

---

## RBAC

- **Unified Communities (`department | club`):** Academic departments (BCA, Commerce, English, Computer Science, Physics) and student clubs (μLearn, IEDC, NSS) share one `Community` model for event creation, approval routing, leadership handovers, OD letters, and reporting.
- **Ranked Role Hierarchy (`Role.rank`):** 7 built-in roles plus custom roles ordered by numeric rank:
  - `10`: Student (`student`)
  - `20`: Community Lead (`community_lead`) — club communities only
  - `30`: Teacher (`teacher`)
  - `40`: Teacher-in-Charge (`community_coordinator`)
  - `50`: HOD (`hod`)
  - `80`: Principal (`principal`) — retains `communities.manage`
  - `100`: Admin (`admin`) — legacy `super_admin` is automatically migrated to `admin` by `seed_initial_data`
- **Auto-Assigned & Backfilled `UserRole` Rows:**
  - `POST /api/auth/signup` automatically assigns a department-scoped `student` `UserRole` (falling back to global scope when no department community matches) inside `transaction.atomic()`.
  - `python manage.py seed_initial_data` idempotently seeds the 7 built-in roles, starter communities, and runs `backfill_user_roles()` to ensure existing `admin`/superuser and `student` accounts have explicit `UserRole` rows.
- **Scoped Event Creation & Approval:** Students can draft events for their own department, which enter **`Pending Review`** for approval by authorized community/department reviewers. Community/department RBAC is enforced on both the **New Event Draft** modal and **`POST /api/events/`** (`403 Forbidden` outside authorized scope).
- **Scoped Role Management, Account Provisioning & Audit Logs:**
  - **Role definitions** (creating, editing, or deleting roles) are strictly **Admin-only**.
  - **Principal** can create accounts (`/accounts`) and assign existing roles up to `principal` rank.
  - **HOD** is strictly department-scoped (enforced on both backend and UI) and can view/create accounts (below `principal`) and assign roles below `hod` within their own department.
  - **Communities** (`/communities`) — Departments & Clubs management is **Admin-only**.
  - **Audit Logs** (`/logs`, `GET /api/admin/logs`) require the `logs.view` permission and support full actions filtering, time-range filtering, and CSV/JSON export.
  - Legacy `/admin/roles`, `/admin/accounts`, `/admin/communities`, and `/admin/logs` URLs permanently redirect to their clean top-level routes via `next.config.ts`.
- **Event-Scoped Collaborators (`event_collaborators`):** Organizers can invite students by email as `editor`, `scanner`, `verifier`, or `co_organizer` with strict `event_id` isolation.
- **Pre-Deploy Security & Supabase RLS Reminders:**
  - Keep `design-ref/` excluded from `frontend/public/` and production bundles.
  - Set `DJANGO_DEBUG=false` in production so `MEDIA_URL` is disabled and payment screenshots are served strictly via the private Supabase Storage bucket (`SUPABASE_PRIVATE_BUCKET`).
  - **Backend-Only Supabase Access:** The Next.js frontend (`frontend/`) does **not** make direct browser Supabase client queries against `profiles` or any private tables; all auth, profile reads, and storage uploads go through the Django / Django Ninja API (`NEXT_PUBLIC_API_BASE_URL`).
  - **Supabase Row-Level Security (RLS):** All `public` tables have `ENABLE ROW LEVEL SECURITY` enabled with **default-deny** for PostgREST (`anon` / `authenticated` roles) — do not add permissive `anon` or `authenticated` policies on `profiles` or private tables. Django connects via the `postgres` role / `SUPABASE_SERVICE_ROLE_KEY`.
  - **Keeping Future Migrations Aligned:** A `post_migrate` hook in `core/apps.py` (plus `python manage.py enable_supabase_rls`) automatically enables RLS on any newly created `public` tables when running against PostgreSQL. You can also run the following idempotent SQL in the Supabase SQL Editor after manual schema changes:

    ```sql
    DO $$
    DECLARE r RECORD;
    BEGIN
      FOR r IN
        SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND NOT c.relrowsecurity
      LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', r.relname);
      END LOOP;
    END $$;
    ```

---

## Image Upload Policy

Canonical constants are defined in [`backend/config/upload_policy.py`](backend/config/upload_policy.py) and mirrored in [`frontend/src/lib/uploadPolicy.ts`](frontend/src/lib/uploadPolicy.ts):

- **Allowed formats:** JPEG (`image/jpeg`), PNG (`image/png`), and WebP (`image/webp`) only (`accept="image/jpeg,image/png,image/webp"`).
- **Max file sizes:**
  - **Profile avatars:** **512 KB** (`512 * 1024` bytes)
  - **General uploads** (event banners/logos, template backgrounds, payment screenshots, post-event report photos): **1 MB** (`1 * 1024 * 1024` bytes)
- **Server-side verification:** `validate_image_upload` checks declared MIME type, file extension, magic bytes (rejecting SVG/HTML/XML/EXE disguises), and full Pillow decode (`verify()` + `load()`). Invalid/corrupt files return `400 Bad Request`; oversized raw or base64-decoded payloads return `413 Payload Too Large`.
- **Avatar persistence:** `POST /api/auth/me/avatar` and `PATCH /api/auth/me` store avatars in Supabase public object storage when configured, or persist a validated `data:image/(jpeg|png|webp);base64,...` URI in `Profile.avatar_url` (`TextField`, migration `0005_alter_profile_avatar_url`) when object storage is not configured.
- **Client-side compression:** `prepareImageForUpload` in `frontend/src/lib/imageCompression.ts` validates format upfront, compresses avatars and receipt/report photos via Canvas before sending, and blocks payloads that cannot fit within the cap.

---

## Performance, Caching & Deployment

- **Frontend State & Caching:**
  - `AuthProvider` maintains persistent in-memory auth state across client navigations.
  - `memoryCache.ts` provides a session-scoped in-memory stale-while-revalidate (SWR) cache that is cleared immediately on sign-out.
  - `SlidingTabs` and `MobileTabBar` use `useLayoutEffect` (initial snap without `x=0` flash), `ResizeObserver`, and GPU-composited `translate3d` transitions for smooth tab switching; `MobileHeader` and the floating `MobileTabBar` deliver a Stitch-aligned responsive mobile experience.
- **Service Worker & PWA (`@serwist/next` in `frontend/src/app/sw.ts`):**
  - Enforces `NetworkOnly` for requests carrying an `Authorization` header and private API prefixes (`/api/auth/`, `/api/roles/`, `/api/registrations/`, `/api/certificates/`, `/api/events/managed`, `/api/communities/directory/`), while keeping `/tickets` and `/certificates` usable offline via IndexedDB pass storage.
  - Uses a solid-background maskable Android icon (`icon-512-maskable.png`) to prevent a black circular splash background and mobile/PWA `SplashIntro` guards.
- **Backend & Render Deployment (`render.yaml`):**
  - `render.yaml` runs `pip install -r requirements.txt && python manage.py migrate --noinput && python manage.py enable_supabase_rls && python manage.py ensure_superuser && python manage.py collectstatic --noinput` on build. Run `python manage.py seed_initial_data` idempotently alongside `migrate` (or post-deploy) whenever initializing a fresh database or backfilling built-in roles, starter communities, and `admin`/`student` `UserRole` rows.
  - Runs Gunicorn with threaded `gthread` workers (`gunicorn config.wsgi:application --workers 1 --threads 4 --worker-class gthread --timeout 120 --keep-alive 5`) to prevent concurrent API requests from blocking each other within Render free-tier memory limits.
  - Configures `DB_CONN_MAX_AGE=60` (with `CONN_HEALTH_CHECKS`) for Supabase Session pooler (`5432`) connection reuse, or `0` when using PgBouncer Transaction pooler (`6543`).
  - `ApiCacheControlMiddleware` applies fail-closed `Cache-Control: private, no-store` headers on authenticated and sensitive routes, while `LocMemCache` provides short-TTL caching on public read-only catalogs.

---

## Local Setup

### 1. Environment Configuration

```bash
cp .env.example .env
```

<details>
<summary><strong>Environment &amp; Production Notes</strong> (click to expand)</summary>

- **Local development fallbacks:** Leaving `DATABASE_URL` blank defaults Django to `backend/db.sqlite3`. Leaving `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` unset falls back to local `backend/media` (`MEDIA_ROOT`), and `DJANGO_DEBUG=true` routes emails to Django's console backend.
- **UI/UX & Loading States:** Layout-matched loading skeletons (`PageSkeletons.tsx`) are used across all routes to prevent layout shift during navigation and data fetching.
- **Database migrations:** Run `python manage.py migrate` after pulling updates to apply schema changes through `0015`, including `0002_role_rank`, `0003_profile_ci_email_unique`, `0004_event_approved_by_auditlog`, `0005_alter_profile_avatar_url`, `0014_enable_principal_hod_role_assignment`, and `0015_enable_principal_hod_accounts_create`.
- **Production:** Configure `DATABASE_URL` (Supabase Session pooler on port `5432` with `DB_CONN_MAX_AGE=60`, or PgBouncer Transaction pooler on port `6543` with `DB_CONN_MAX_AGE=0`), `DIRECT_DATABASE_URL` (port `5432` for migrations), `SUPABASE_*` storage keys/buckets, `JWT_SECRET_KEY`, and `RESEND_API_KEY` (or SMTP credentials).

</details>

### 2. Backend

**Windows PowerShell:**

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python manage.py runserver
```

**macOS / Linux (bash):**

```bash
cd backend
source .venv/bin/activate
python manage.py runserver
```

<details>
<summary><strong>First-time backend setup</strong> (if <code>.venv</code> or database is not initialized yet)</summary>

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_initial_data
```

</details>

### 3. Frontend

```bash
cd frontend
npm run dev
```

*(Run `npm install` first if `node_modules` is not yet installed.)*

---

## Testing

| Suite | Command | Status |
| :--- | :--- | :--- |
| **Django `core` Tests** | `backend\.venv\Scripts\python.exe backend\manage.py test core` | `74+` tests (models, RBAC, audit logs, & upload policy) |
| **TypeScript Type Check** | `cd frontend && npx tsc --noEmit` | Passing (`0` errors) |
| **Next.js Production Build** | `cd frontend && npm run build` | Passing (`0` errors) |

---

<div align="center">
  <sub>Built for <strong>WMO Arts and Science College</strong>.</sub>
</div>
