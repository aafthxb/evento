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
  <a href="#local-setup">Local Setup</a> ·
  <a href="#rbac">RBAC</a>
</p>

</div>

> **Working Title Notice:** **Evento** is the temporary working title for the **WMO Arts and Science College** (Muttil, Wayanad) campus event management platform. All brand names, monograms, taglines, campus defaults, and theme tokens are centralized in [`frontend/src/config/brand.ts`](frontend/src/config/brand.ts) and `.env` (`APP_NAME`, `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_BRAND_MONOGRAM`, `NEXT_PUBLIC_PRIMARY_COLOR`) for effortless rebranding later.

---

## Overview

Evento unifies public event discovery, student registration, UPI payment verification, QR check-in, certificate generation, and department-wise OD letters into a single PWA built with **Next.js 15 (App Router)**, **Django 6.1 + Django Ninja**, **Supabase PostgreSQL & Storage**, and **Vercel**.

---

## Features

### Key Highlights

| Area | Highlights |
| :--- | :--- |
| **Liquid Glass UI Refresh** | Frosted translucent surfaces applied across `AppShell`, `Sidebar`, modals, and `SlidingTabs` while preserving the royal blue (`#1D4ED8`) and slate palette. |
| **9-Tab Organizer Hub** | Unified `/manage/[slug]` workspace (`Overview`, `Edit Event`, `Guests`, `Insights`, `Payments & Waitlist`, `Team & Collaborators`, `Ticket & Cert Builder`, `QR Scanner`, `OD Letters & Report`) with MakeMyPass-style arrow-button horizontal scrolling. |
| **Guests Panel** | Event-scoped registration table, UPI proof lightbox, single-line `AM`/`PM` check-in toggles, CSV export, and slide-over detail drawer. |
| **Insights Panel** | KPI cards, registration vs. attendance trend chart, department breakdown, payment/verification donut chart (accurate `0` state), date-range selector (`7d`, `30d`, `Semester`, `All Time`), and report export. |
| **Community & Dept RBAC** | Enforced on both the New Event Draft modal and Django Ninja `POST /api/events/` (returning `403 Forbidden` outside authorized scope). |
| **Student & Organizer Core** | SSR public event discovery, offline-ready QR passes (`@serwist/next` + IndexedDB), automated ReportLab certificates, chunked email delivery, and department-wise OD letters. |

### Management Hub & Workflows

- **Public Discovery & Onboarding:** No-login SSR discovery feed (`/`) grouped into Ongoing/Today, Upcoming, and Past events with gallery links; 20-second student signup (`/register`) with optional Register Number.
- **Rich Event Editor:** Tiptap rich-text descriptions, banner/logo uploads, custom slugs, campus venue selector, registration windows, and sticky draft/publish controls.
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
| **Hosting** | Vercel | Serverless hosting for both the Next.js frontend and Django API |

<details>
<summary><strong>Project Structure</strong> (click to expand)</summary>

```text
evento/
├── .env.example
├── README.md
├── design-ref/                         # Local UI/design references (excluded from prod builds)
├── docs/
│   └── College_Event_Management_PRD-v14.docx
├── backend/
│   ├── manage.py
│   ├── requirements.txt
│   ├── api/                            # Vercel Python entrypoint
│   ├── config/
│   │   ├── permissions.py              # RBAC & event_id-scoped permission decorators
│   │   ├── settings.py                 # Django 6.1, Supabase/SQLite, JWT, CORS, Email
│   │   └── urls.py                     # /admin/, /api/, DEBUG-only MEDIA_URL serving
│   └── core/
│       ├── models.py                   # Profile, Role, Community, Event, EventTicket, Registration, EventReport
│       ├── schemas.py                  # Pydantic v2 / Django Ninja request & response schemas
│       ├── tests.py                    # 15 unit & API integration tests
│       ├── management/commands/
│       │   └── seed_initial_data.py    # Seeds 7 built-in roles & starter communities
│       ├── migrations/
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
        │   ├── sw.ts                   # Serwist service worker (offline /tickets & /certificates)
        │   ├── page.tsx                # SSR public event discovery feed
        │   ├── register/page.tsx
        │   ├── communities/page.tsx
        │   ├── tickets/page.tsx
        │   ├── certificates/page.tsx
        │   ├── event/[slug]/page.tsx   # SSR public event detail & registration page
        │   ├── manage/page.tsx         # Organizer dashboard & approval queue
        │   ├── manage/[slug]/page.tsx  # 9-tab Event Management Hub
        │   └── admin/communities/page.tsx
        ├── components/
        │   ├── AdminCommunitiesPanel.tsx
        │   ├── AppShell.tsx
        │   ├── BrandMark.tsx
        │   ├── CollaboratorsPanel.tsx
        │   ├── EventDiscoveryFeed.tsx
        │   ├── EventEditor.tsx
        │   ├── EventManagementHub.tsx
        │   ├── EventRegistrationPanel.tsx
        │   ├── GuestsPanel.tsx
        │   ├── InsightsPanel.tsx
        │   ├── MobileTabBar.tsx
        │   ├── ODAndReportsPanel.tsx
        │   ├── PastParticipantsLookup.tsx
        │   ├── PaymentsWaitlistPanel.tsx
        │   ├── PwaInstallPrompt.tsx
        │   ├── QRScannerPanel.tsx
        │   ├── ResetPasswordPanel.tsx
        │   ├── RichTextEditor.tsx
        │   ├── Sidebar.tsx
        │   ├── StudentRegistrationForm.tsx
        │   ├── TemplateBuilderPanel.tsx
        │   └── ui/                     # Liquid Glass SlidingTabs & shared UI primitives
        ├── config/
        │   └── brand.ts                # Centralized brand identity, colors, copy & hub tabs
        └── lib/
            ├── api.ts                  # Typed API client
            ├── imageCompression.ts     # Client-side screenshot & photo compression
            └── offline-qr.ts           # IndexedDB + localStorage offline QR pass cache
```

</details>

---

## RBAC

- **Unified Communities (`department | club`):** Academic departments (BCA, Commerce, English, Computer Science, Physics) and student clubs (μLearn, IEDC, NSS) share one `Community` model for event creation, approval routing, leadership handovers, OD letters, and reporting.
- **7 Built-in Roles + Custom Roles:** `Student`, `Community Lead`, `Teacher`, `Community Coordinator`, `HOD`, `Principal`, and `Admin`, plus custom roles with toggleable permission keys (`roles.manage`, `communities.manage`, `event.approve_community`, `attendance.view_all_past`, etc.).
- **Scoped Event Creation:** Community/department RBAC is enforced on both the **New Event Draft** modal in the UI and **`POST /api/events/`** on the backend, returning **`403 Forbidden`** when a user attempts to create an event outside their authorized community or department scope.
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

## Local Setup

### 1. Environment Configuration

```bash
cp .env.example .env
```

<details>
<summary><strong>Environment &amp; Production Notes</strong> (click to expand)</summary>

- **Local development fallbacks:** Leaving `DATABASE_URL` blank defaults Django to `backend/db.sqlite3`. Leaving `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` unset falls back to local `backend/media` (`MEDIA_ROOT`), and `DJANGO_DEBUG=true` routes emails to Django's console backend.
- **Production:** Configure `DATABASE_URL` (Supabase PgBouncer transaction pooler, port `6543`, `DB_CONN_MAX_AGE=0`), `DIRECT_DATABASE_URL` (port `5432` for migrations), `SUPABASE_*` storage keys/buckets, `JWT_SECRET_KEY`, and `RESEND_API_KEY` (or SMTP credentials).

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
