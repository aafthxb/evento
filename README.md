# Evento — Campus Event Management & Attendance Platform

> **Working Title Notice:** **Evento** is the temporary working title for the **WMO Arts and Science College** (Muttil, Wayanad) campus event management and attendance platform. All brand names, monograms, taglines, campus defaults, and theme tokens are centralized in [`frontend/src/config/brand.ts`](frontend/src/config/brand.ts) and `.env` (`APP_NAME`, `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_BRAND_MONOGRAM`, `NEXT_PUBLIC_PRIMARY_COLOR`) so rebranding requires no code-wide search.

Evento is a mobile-first, desktop-friendly Progressive Web App (PWA) built with **Next.js 15 (App Router)**, **Python Django 6.1 + Django Ninja**, **Supabase PostgreSQL & Storage**, and **Vercel**.

---

## Architecture Overview

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend & PWA** | Next.js 15 (`^15.2.0`), React 19, TypeScript, Tailwind CSS, `@serwist/next` | SSR public event discovery & social link previews, student pass/certificate portal, 7-tab organizer hub, offline QR pass caching |
| **Backend API** | Python Django 6.1, Django Ninja, `django-ninja-jwt`, Pydantic v2 | Stateless REST API (`/api/*`), JWT auth, RBAC & `event_id`-scoped collaborator checks, Django Admin back office |
| **Database & Storage** | Supabase PostgreSQL (pooler + direct) & Supabase Storage | Relational data (`profiles`, `communities`, `events`, `event_tickets`, `registrations`, `event_reports`), public banners/templates & private payment screenshots |
| **PDF & Email** | ReportLab, `pypdf`, Pillow, Resend / SMTP | Certificate stamping, department-wise OD letters, post-event report PDFs, and chunked certificate email delivery |
| **Hosting** | Vercel | Serverless hosting for both the Next.js frontend and Django API |

---

## Implemented Capabilities (Phases 1–5)

### 1. Unified Communities, RBAC & Event Delegation
- **Unified Communities (`department | club`):** Academic departments (e.g., BCA, Commerce, English, Computer Science, Physics) and student clubs (e.g., μLearn, IEDC, NSS) share one `Community` model for event creation, approval routing, leadership handovers, OD letters, and reporting.
- **7-Role RBAC + Custom Roles:** Built-in `Student`, `Community Lead`, `Teacher`, `Community Coordinator`, `HOD`, `Principal`, and `Admin` roles plus custom roles with toggleable permission keys (`roles.manage`, `communities.manage`, `event.approve_community`, `attendance.view_all_past`, etc.).
- **Event-Scoped Collaborators (`event_collaborators`):** Organizers and approvers invite students by email as `editor`, `scanner`, `verifier`, or `co_organizer`. Invites link immediately to existing accounts or remain pending (`user_id = null`) until the user signs up with that email, with strict `event_id` isolation.

### 2. Public Discovery, Admin Panel & 7-Tab Management Hub
- **SSR Public Portal:** No-login discovery feed (`/`) grouped into Ongoing/Today, Upcoming, and Past events with external gallery links (Drive/Photos/YouTube), plus SSR event pages (`/event/[slug]`).
- **Low-Friction Student Onboarding (`/register`):** Collects Name, Phone, Email, optional Photo, Program Level (`UG` / `PG`), Department, and Year of Study (`1st–4th Year` for UG; `1st–2nd Year` for PG); Register Number is optional.
- **Admin Communities Panel (`/admin/communities`):** Create/edit department and club communities and perform one-click leadership handovers (HOD, Coordinator, Community Leads) while preserving historical events.
- **7-Tab Management Hub (`/manage/[slug]`):**
  1. **Overview:** Event summary, approval actions, and quick links.
  2. **Edit Event (`EventEditor`):** Tiptap rich-text description (`RichTextEditor`), banner/logo upload, custom slug, scheduling & auto-closing registration window, campus venue selector, social/media links, capacity/waitlist/attendance toggles, and a sticky bottom `Save Draft` / `Publish Changes` bar.
  3. **Payments & Waitlist (`PaymentsWaitlistPanel`):** Waitlist approval queue, progressive-disclosure `Paid Event` toggle, multi-competition ticket tiers (`event_tickets`), round-robin Multi-UPI pool (`event_upi_accounts` with daily caps), and UTR/screenshot verification queue.
  4. **Team & Collaborators (`CollaboratorsPanel`):** Email-based `event_id`-scoped delegation.
  5. **Ticket & Cert Builder (`TemplateBuilderPanel`):** Split-screen visual editor with preset or custom PNG/JPG/PDF background uploads, draggable dynamic fields, X/Y coordinate & font/color inspector, sample PDF preview, and test certificate email.
  6. **QR Scanner (`QRScannerPanel`):** Rear-camera `html5-qrcode` scanner with ticket-tier filtering and manual Name/Phone/Email/Register No override.
  7. **OD Letters & Report (`ODAndReportsPanel`):** Live department OD letter preview/PDF export and guided post-event report wizard/PDF export.

### 3. Attendance, Certificates, OD Letters, Reports & Offline PWA
- **Single vs. Dual-Session Attendance:** `single` mode marks `attended` on one valid scan; `dual` mode requires both Morning and Afternoon scans (`partial` after one scan, `attended` only after both) and enforces eligibility before certificate download or emailing.
- **Faculty Past-Event Lookup (`PastParticipantsLookup`):** Teachers and higher roles can search and filter verified participant lists across all past events.
- **Certificates & Chunked Emailing (`pdf_certs.py`, `attendance.py`):** ReportLab + `pypdf` + Pillow certificate PDFs with self-service download (`/certificates`) and rate-limited batch email delivery (`1–20` per batch, default `15`).
- **Department-Wise OD Letters (`pdf_documents.py`, `reports.py`):** Groups `attended` students by Department → Program Level (`UG`/`PG`) → Year of Study into print-ready PDFs addressed to each HoD.
- **Post-Event Report Wizard (`EventReport`):** Combines organizer Q&A answers and 2–6 compressed photos with live attendance breakdowns into a formatted PDF report.
- **Offline QR PWA (`@serwist/next` & `offline-qr.ts`):** Service worker (`frontend/src/app/sw.ts`) caches `/tickets`, `/certificates`, and `/registrations/me`, while `frontend/src/lib/offline-qr.ts` persists confirmed QR passes in IndexedDB with `localStorage` fallback alongside `PwaInstallPrompt`.

---

## Project Structure

```text
evento/
├── .env.example
├── README.md
├── design-ref/                         # Local UI/design references (exclude from prod builds)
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
│       ├── tests.py                    # 13 unit & API integration tests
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
        │   ├── manage/[slug]/page.tsx  # 7-tab Event Management Hub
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
        │   ├── MobileTabBar.tsx
        │   ├── ODAndReportsPanel.tsx
        │   ├── PastParticipantsLookup.tsx
        │   ├── PaymentsWaitlistPanel.tsx
        │   ├── PwaInstallPrompt.tsx
        │   ├── QRScannerPanel.tsx
        │   ├── RichTextEditor.tsx
        │   ├── Sidebar.tsx
        │   ├── StudentRegistrationForm.tsx
        │   └── TemplateBuilderPanel.tsx
        ├── config/
        │   └── brand.ts                # Centralized brand identity, colors, copy & hub tabs
        └── lib/
            ├── api.ts                  # Typed API client
            ├── imageCompression.ts     # Client-side screenshot & photo compression
            └── offline-qr.ts           # IndexedDB + localStorage offline QR pass cache
```

---

## Local Setup & Verification

### 1. Environment Configuration
Copy `.env.example` to `.env` at the repository root:

```bash
cp .env.example .env
```

- **Local development fallbacks:** When `DATABASE_URL` is left blank, Django automatically uses `backend/db.sqlite3`. When `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are unset, uploads fall back to local `backend/media` (`MEDIA_ROOT`), and emails default to Django's console backend when `DJANGO_DEBUG=true`.
- **Production:** Configure `DATABASE_URL` (Supabase PgBouncer transaction pooler, port `6543`, `DB_CONN_MAX_AGE=0`), `DIRECT_DATABASE_URL` (port `5432` for migrations), `SUPABASE_*` storage keys/buckets, `JWT_SECRET_KEY`, and `RESEND_API_KEY` (or SMTP credentials).

### 2. Backend Setup & Verification
```bash
cd backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

python manage.py migrate
python manage.py seed_initial_data
python manage.py test core
python manage.py runserver
```

### 3. Frontend Setup & Verification
```bash
cd frontend
npm install

npx tsc --noEmit
npm run build
npm run dev
```

---

## Security & Remaining Pre-Deploy Checks

- **Exclude `design-ref/` from production:** Keep `design-ref/` out of `frontend/public/` and production deployment bundles.
- **Lock down `MEDIA_ROOT` screenshot serving:** `backend/config/urls.py` only serves `MEDIA_URL` locally when `DJANGO_DEBUG=true`. In production, set `DJANGO_DEBUG=false` and route payment screenshots exclusively through the private Supabase Storage bucket (`SUPABASE_PRIVATE_BUCKET`) with authenticated/signed access.
- **Close the 4 PRD Section 29 decisions before campus launch:**
  1. Final college email domain restriction vs. open signup (`ALLOW_OPEN_SIGNUP` / `ALLOWED_SIGNUP_DOMAINS`).
  2. Whether HODs can delegate approval rights permanently or per event to a department teacher.
  3. Exact official letterhead format and signature titles required by WMO Arts and Science College departments.
  4. Final choice of free-tier email sender (Resend vs. dedicated club Gmail/Zoho SMTP).
