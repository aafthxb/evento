<div align="center">

# Evento — Campus Event Management Platform

A mobile-first, desktop-friendly Progressive Web App for campus event discovery, QR ticketing, attendance tracking, automated certificates, and department OD letters.

<p>
  <img src="https://img.shields.io/badge/Next.js-15-1D4ED8?style=flat-square&logo=nextdotjs&logoColor=white&labelColor=0F172A" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/React-19-1D4ED8?style=flat-square&logo=react&logoColor=white&labelColor=0F172A" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-1D4ED8?style=flat-square&logo=typescript&logoColor=white&labelColor=0F172A" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-1D4ED8?style=flat-square&logo=tailwindcss&logoColor=white&labelColor=0F172A" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Django-6.1-1D4ED8?style=flat-square&logo=django&logoColor=white&labelColor=0F172A" alt="Django 6.1" />
  <img src="https://img.shields.io/badge/Django_Ninja-REST_API-1D4ED8?style=flat-square&logo=python&logoColor=white&labelColor=0F172A" alt="Django Ninja" />
  <img src="https://img.shields.io/badge/Supabase-Postgres_%26_Storage-1D4ED8?style=flat-square&logo=supabase&logoColor=white&labelColor=0F172A" alt="Supabase" />
  <img src="https://img.shields.io/badge/Tests-15%2F15_Passing-15803D?style=flat-square&logo=pytest&logoColor=white&labelColor=0F172A" alt="15/15 Tests Passing" />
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

> **Working Title Notice:** **Evento** is the temporary working title for the **WMO Arts and Science College** (Muttil, Wayanad) campus event management platform. All brand names, monograms, taglines, campus defaults, and theme tokens are centralized in [`frontend/src/config/brand.ts`](frontend/src/config/brand.ts) and `.env` (`APP_NAME`, `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_BRAND_MONOGRAM`, `NEXT_PUBLIC_PRIMARY_COLOR`) for effortless rebranding later.

---

## Overview

Evento unifies public event discovery, student registration, UPI payment verification, QR check-in, certificate generation, and department-wise OD letters into a single PWA built with **Next.js 15 (App Router)**, **Django 6.1 + Django Ninja**, **Supabase PostgreSQL & Storage**, **Vercel** (frontend), and **Render** (backend).

---

## Features

### Key Highlights

| Area | Highlights |
| :--- | :--- |
| **Liquid Glass & Mobile UI** | Frosted translucent surfaces across `AppShell`, `Sidebar`, modals, and `SlidingTabs`, paired with a Stitch-aligned responsive mobile `MobileHeader` and floating `MobileTabBar` with a GPU-composited sliding pill indicator. |
| **Dedicated Routes & Profile** | `/profile` (split from `/register`) provides a read-only-first profile view with an explicit `Edit` flow, avatar upload, and the `Super Admin` badge strictly scoped to `/profile`; `/register` handles Sign In, Create Account, and password reset only. |
| **Split Admin Workspaces** | Separate, permission-gated `/admin/communities` (departments & clubs directory, creation, editing, handovers) and `/admin/roles` (custom RBAC roles, ranks, and scoped assignments) routes. |
| **9-Tab Organizer Hub** | Unified `/manage/[slug]` workspace (`Overview`, `Edit Event`, `Guests`, `Insights`, `Payments & Waitlist`, `Team & Collaborators`, `Ticket & Cert Builder`, `QR Scanner`, `OD Letters & Report`) with horizontal arrow-button tab scrolling. |
| **Guests & Insights Panels** | Event-scoped registration table, UPI proof lightbox, `AM`/`PM` check-in toggles, CSV export, KPI cards, registration vs. attendance trends, department breakdown, and `7d`/`30d`/`Semester`/`All Time` filtering. |
| **Ranked, Scoped RBAC** | Numeric `rank`-based hierarchy (`10`–`100`) enforced on both UI controls and Django Ninja endpoints (`403 Forbidden` outside authorized scope), with student drafts entering `Pending Review`. |
| **Student & Organizer Core** | SSR public event discovery, offline-ready QR passes (`@serwist/next` + IndexedDB), automated ReportLab certificates, chunked email delivery, and department-wise OD letters. |

### Management Hub & Workflows

- **Public Discovery & Auth:** No-login SSR discovery feed (`/`) grouped into Ongoing/Today, Upcoming, and Past events; `/register` is dedicated strictly to Sign In, Create Account, and password reset (`/reset-password`).
- **Dedicated Profile (`/profile`):** Read-only-first personal details, academic profile, avatar upload, assigned roles, passes/certificates shortcuts, an explicit `Edit` flow, and the `Super Admin` badge (shown strictly on `/profile`).
- **Admin Routes (`/admin/communities` & `/admin/roles`):** Separate permission-gated workspaces for managing departments/clubs and leadership handovers (`/admin/communities`) and configuring custom RBAC roles, ranks, and scoped assignments (`/admin/roles`).
- **Rich Event Editor:** Tiptap rich-text descriptions, banner/logo uploads, custom slugs, campus venue selector, registration windows, and `Pending Review` submission/publish controls.
- **Payments & Waitlist:** Waitlist approval queue, multi-competition ticket tiers (`event_tickets`), round-robin Multi-UPI pool (`event_upi_accounts`) with daily caps, and UTR/screenshot verification.
- **Ticket & Certificate Builder:** Split-screen visual editor with preset or custom PNG/JPG/PDF backgrounds, draggable dynamic fields, X/Y coordinate & typography inspector, sample PDF preview, and test email.
- **QR Scanner & Dual-Session Attendance:** Rear-camera `html5-qrcode` scanner with ticket-tier filtering, manual lookup override, and `single` or `dual` (Morning + Afternoon) attendance eligibility before certificate issuance.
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
evento/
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
│   │   └── urls.py                     # /admin/, /api/, DEBUG-only MEDIA_URL serving
│   └── core/
│       ├── models.py                   # Profile, Role (with rank), Community, Event, EventTicket, Registration, EventReport
│       ├── schemas.py                  # Pydantic v2 / Django Ninja request & response schemas
│       ├── tests.py                    # 15 unit & API integration tests
│       ├── management/commands/
│       │   └── seed_initial_data.py    # Seeds 7 built-in ranked roles & starter communities
│       ├── migrations/
│       │   ├── 0001_initial.py
│       │   └── 0002_role_rank.py       # Adds Role.rank for hierarchical RBAC
│       ├── routers/
│       │   ├── attendance.py           # QR scan, roster, certificate status/download/batch email
│       │   ├── auth.py                 # Signup, JWT login, profile
│       │   ├── communities.py          # Community CRUD & leadership assignment
│       │   ├── events.py               # Event CRUD, approval, collaborators, media uploads
│       │   ├── registrations.py        # Registration, waitlist, ticket tiers, UPI pool, verification
│       │   └── reports.py              # Department OD letter PDFs & EventReport Q&A/PDF
│       └── services/
│           ├── bootstrap.py            # Built-in role & starter community seeders
│           ├── events.py               # Timeline bucketing & event serialization
│           ├── pdf_certs.py            # ReportLab certificate stamping & chunked email sender
│           ├── pdf_documents.py        # ReportLab Platypus OD letter & EventReport PDF builders
│           ├── storage.py              # Supabase Storage REST client + local MEDIA_ROOT fallback
│           └── ticketing.py            # QR tokens, round-robin UPI rotation, template defaults
└── frontend/
    ├── next.config.ts                  # @serwist/next PWA configuration
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── app/
        │   ├── sw.ts                   # Serwist service worker (NetworkOnly private APIs; offline /tickets & /certificates)
        │   ├── page.tsx                # SSR public event discovery feed
        │   ├── register/page.tsx       # Sign In & Create Account
        │   ├── reset-password/page.tsx
        │   ├── profile/page.tsx        # Read-only-first profile, Edit flow, avatar upload & Super Admin badge
        │   ├── communities/page.tsx
        │   ├── tickets/page.tsx
        │   ├── certificates/page.tsx
        │   ├── event/[slug]/page.tsx   # SSR public event detail & registration page
        │   ├── manage/page.tsx         # Organizer dashboard & approval queue
        │   ├── manage/[slug]/page.tsx  # 9-tab Event Management Hub
        │   ├── admin/communities/page.tsx  # Permission-gated communities & clubs directory
        │   └── admin/roles/page.tsx        # Permission-gated RBAC roles, ranks & assignments
        ├── components/
        │   ├── AdminCommunitiesPanel.tsx
        │   ├── AppShell.tsx
        │   ├── AuthProvider.tsx        # Persistent in-memory auth state
        │   ├── BrandMark.tsx
        │   ├── CollaboratorsPanel.tsx
        │   ├── CommunitiesManager.tsx
        │   ├── EventDiscoveryFeed.tsx
        │   ├── EventEditor.tsx
        │   ├── EventManagementHub.tsx
        │   ├── EventRegistrationPanel.tsx
        │   ├── GuestsPanel.tsx
        │   ├── InsightsPanel.tsx
        │   ├── MobileHeader.tsx        # Stitch-aligned frosted mobile top header
        │   ├── MobileTabBar.tsx        # Floating mobile bottom bar with sliding pill indicator
        │   ├── ODAndReportsPanel.tsx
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
        │   └── ui/                     # SlidingTabs (useLayoutEffect + ResizeObserver) & shared primitives
        ├── config/
        │   └── brand.ts                # Centralized brand identity, colors, copy & hub tabs
        └── lib/
            ├── api.ts                  # Typed API client
            ├── imageCompression.ts     # Client-side screenshot & photo compression
            ├── memoryCache.ts          # Session-scoped in-memory SWR cache (cleared on sign-out)
            ├── offline-qr.ts           # IndexedDB + localStorage offline QR pass cache
            └── permissions.ts          # Frontend permission helpers (canManageCommunities, canManageRoles)
```

</details>

---

## RBAC

- **Unified Communities (`department | club`):** Academic departments (BCA, Commerce, English, Computer Science, Physics) and student clubs (μLearn, IEDC, NSS) share one `Community` model for event creation, approval routing, leadership handovers, OD letters, and reporting.
- **Ranked Role Hierarchy (`Role.rank`):** 7 built-in roles plus custom roles ordered by numeric rank:
  - `10`: Student
  - `20`: Student Community Lead
  - `30`: Teacher
  - `40`: Teacher-in-Charge
  - `50`: HOD
  - `80`: Principal
  - `100`: Super Admin
- **Scoped Event Creation & Approval:** Students can draft events for their own department, which enter **`Pending Review`** for approval by authorized community/department reviewers. Community/department RBAC is enforced on both the **New Event Draft** modal and **`POST /api/events/`** (`403 Forbidden` outside authorized scope).
- **Rank-Bounded Role Management (`/admin/roles` & `/admin/communities`):**
  - Role management is gated by `is_superuser` or `roles.manage` (`canManageRoles`). HODs and Principals can manage roles and assignments **strictly below their own rank** within their authorized scope.
  - Community management (`/admin/communities`) is separately gated by `is_superuser` or `communities.manage` (`canManageCommunities`).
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

## Performance, Caching & Deployment

- **Frontend State & Caching:**
  - `AuthProvider` maintains persistent in-memory auth state across client navigations.
  - `memoryCache.ts` provides a session-scoped in-memory stale-while-revalidate (SWR) cache that is cleared immediately on sign-out.
  - `SlidingTabs` and `MobileTabBar` use `useLayoutEffect` (initial snap without `x=0` flash), `ResizeObserver`, and GPU-composited `translate3d` transitions for smooth tab switching; `MobileHeader` and the floating `MobileTabBar` deliver a Stitch-aligned responsive mobile experience.
- **Service Worker (`@serwist/next` in `frontend/src/app/sw.ts`):**
  - Enforces `NetworkOnly` for requests carrying an `Authorization` header and private API prefixes (`/api/auth/`, `/api/roles/`, `/api/registrations/`, `/api/certificates/`, `/api/events/managed`, `/api/communities/directory/`), while keeping `/tickets` and `/certificates` usable offline via IndexedDB pass storage.
- **Backend & Render Deployment (`render.yaml`):**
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
- **Database migrations:** Run `python manage.py migrate` after pulling updates to apply schema changes including `0002_role_rank` (`Role.rank` for hierarchical RBAC).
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
| **Django `core` Tests** | `backend\.venv\Scripts\python.exe backend\manage.py test core` | `15/15` passing |
| **TypeScript Type Check** | `cd frontend && npx tsc --noEmit` | Passing (`0` errors) |

---

<div align="center">
  <sub>Built for <strong>WMO Arts and Science College</strong>, Muttil, Wayanad.</sub>
</div>
