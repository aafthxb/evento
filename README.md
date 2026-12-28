<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="frontend/public/icons/passiffy-wordmark-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="frontend/public/icons/passiffy-wordmark.png" />
    <img alt="Passiffy" src="frontend/public/icons/passiffy-wordmark.png" width="240" />
  </picture>

  <p><strong>Campus events, QR passes, attendance, certificates, and OD letters — all in one PWA.</strong></p>

  <p>
    Passiffy helps college communities — students, clubs, departments, and faculty — discover events,
    handle registrations and UPI ticketing, check attendees in with fast QR scanning, and wrap up with
    ready-to-share certificates and department-wise OD letters.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Next.js-15-0F172A?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 15" />
    <img src="https://img.shields.io/badge/Django-6.1-092E20?style=flat-square&logo=django&logoColor=white" alt="Django 6.1" />
    <img src="https://img.shields.io/badge/Supabase-Postgres_%26_Storage-3ECF8E?style=flat-square&logo=supabase&logoColor=0F172A" alt="Supabase" />
    <img src="https://img.shields.io/badge/Vercel-Frontend-000000?style=flat-square&logo=vercel&logoColor=white" alt="Vercel" />
    <img src="https://img.shields.io/badge/Render-Backend-46E3B7?style=flat-square&logo=render&logoColor=0F172A" alt="Render" />
    <img src="https://img.shields.io/badge/Resend-Auth_Email-1D4ED8?style=flat-square&logo=resend&logoColor=white" alt="Resend" />
  </p>

  <p>
    <a href="#preview">Preview</a> ·
    <a href="#features">Features</a> ·
    <a href="#tech-stack">Tech Stack</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#project-structure">Project Structure</a> ·
    <a href="#contributing--license">Contributing</a>
  </p>
</div>

> **Built for campus life:** Passiffy is configured out of the box for **WMO Arts and Science College**. Brand name, monogram, tagline, colors, and campus defaults live in [`frontend/src/config/brand.ts`](frontend/src/config/brand.ts) and `.env` (`APP_NAME`, `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_PRIMARY_COLOR`) so adapting it for another campus takes minutes.

---

## Preview

> Drop screenshots into `docs/screenshots/` using the filenames below to light up this gallery automatically.

| Public Event Discovery & Registration | Event Management Hub (`/manage/[slug]`) |
| :---: | :---: |
| ![Public Event Discovery & Registration](docs/screenshots/event-discovery.png) | ![Event Management Hub and Live Editor](docs/screenshots/manage-hub.png) |
| Browse ongoing, upcoming, and past events with SSR social previews | 9-tab organizer workspace with live editing and conditional save bar |

| QR Check-In Scanner | In-App My Tickets & Certificates |
| :---: | :---: |
| ![Single Scan and Dual-Session QR Check-In](docs/screenshots/qr-scanner.png) | ![In-App My Tickets and Certificates](docs/screenshots/my-tickets.png) |
| Single & Dual-Session (AM/PM) scanning with amber duplicate warnings | Offline-ready QR passes and downloadable PDF certificates |

---

## Features

- **Discovery, Registration & Waitlisting**
  - SSR public discovery feed (`/`) grouped into Ongoing/Today, Upcoming, and Past events, with clean shareable `/event/[slug]` pages.
  - Self-service registration with capacity limits, automatic waitlist queueing, and approval controls.
- **Multi-Competition & Round-Robin UPI Ticketing**
  - Configure flat fees or multiple competition ticket tiers (`event_tickets`) with individual capacities and team sizes.
  - Rotate incoming payments across a shared Multi-UPI pool (`event_upi_accounts`) with daily transaction caps, plus UTR and screenshot proof verification (`<= 1 MB` compressed JPEG/PNG/WebP).
- **Single Scan & Dual-Session QR Scanner**
  - Rear-camera `html5-qrcode` check-in with ticket-tier filtering, manual lookup fallback, audio cues (`scan-success`, `scan-duplicate`, `scan-error`), and clear **amber duplicate-scan warnings**.
  - Supports **Single** and **Dual Session (AM/PM)** attendance tracking with fast cooldowns and non-blocking roster refreshes.
- **9-Tab Event Management Hub (`/manage/[slug]`)**
  - One workspace for `Overview`, `Edit Event`, `Guests`, `Insights`, `Payments & Waitlist`, `Team & Collaborators`, `Ticket & Cert Builder`, `QR Scanner`, and `OD Letters & Report`.
  - Live editing with a **top-header status dropdown**, confirmed **Mark Completed** lifecycle action, and a **conditional sticky Save Changes bar** that only appears while editing/saving and flashes `"All changes saved"` for ~2s.
- **In-App My Tickets & Certificates**
  - **My Tickets (`/tickets`)** keeps QR passes accessible offline via `@serwist/next` and IndexedDB caching.
  - **Certificates (`/certificates`)** lets eligible attendees preview and download ReportLab-generated PDFs designed in the visual **Ticket & Cert Builder**.
- **OD Letters & Post-Event Reports**
  - Generate department → program level (`UG`/`PG`) → year-wise **OD Letter** PDFs addressed to each HOD.
  - Guided **Post-Event Report** builder with photo attachments and formatted PDF exports.
- **Ranked, Scoped RBAC & Clean Admin Routes**
  - Numeric rank hierarchy (`Student` `10` → `Community Lead` `20` → `Teacher` `30` → `Teacher-in-Charge` `40` → `HOD` `50` → `Principal` `80` → `Admin` `100`) enforced on both UI and Django Ninja endpoints.
  - Event-scoped collaborators (`editor`, `scanner`, `verifier`, `co_organizer`), plus clean permission-gated routes at `/roles`, `/accounts` (single + CSV bulk import), `/communities`, and `/logs` (with CSV/JSON export).
  - Read-only-first `/profile` with explicit Edit mode and validated avatar uploads (JPEG/PNG/WebP, max 512 KB; general uploads max 1 MB).
- **Email Delivery Policy (Free-Tier Friendly)**
  - `ENABLE_NON_AUTH_EMAILS=false` by default keeps **Resend** restricted strictly to **forgot/reset password** emails so you stay comfortably within Resend's free tier (100 emails/day). SMTP fallback is supported, and `DJANGO_DEBUG=true` logs emails to the local console.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend & PWA** | Next.js 15 (App Router), React 19, TypeScript 5, Tailwind CSS v3, `@serwist/next`, Tiptap, `html5-qrcode`, `qrcode.react` |
| **Backend API** | Django 6.1, Django Ninja, `django-ninja-jwt`, Pydantic v2, ReportLab, `pypdf`, Pillow |
| **Database & Storage** | Supabase PostgreSQL (Session/Transaction pooler + default-deny RLS) & Supabase Storage (public banners/templates, private payment proofs) |
| **Email** | Resend (auth/password-reset emails by default when `ENABLE_NON_AUTH_EMAILS=false`), SMTP fallback |
| **Hosting** | Vercel (Next.js frontend) & Render (Gunicorn `gthread` Django API via `render.yaml`) |

---

## Quick Start

### 1. Copy environment variables

```bash
cp .env.example .env
```

> Locally, leaving `DATABASE_URL` and `SUPABASE_*` blank automatically falls back to SQLite (`backend/db.sqlite3`) and `backend/media/`, while `DJANGO_DEBUG=true` prints emails to your terminal.

### 2. Run the backend

**Windows PowerShell:**

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python manage.py runserver
```

**macOS / Linux:**

```bash
cd backend
source .venv/bin/activate
python manage.py runserver
```

<details>
<summary>First-time backend setup</summary>

```bash
cd backend
python -m venv .venv
# Windows: .\.venv\Scripts\Activate.ps1  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python manage.py migrate
python manage.py seed_initial_data
```

</details>

### 3. Run the frontend

```bash
cd frontend
npm install
npm run dev
```

Visit `http://localhost:3000` (API at `http://127.0.0.1:8000/api`).

### 4. Checks & Tests

```bash
# Frontend
cd frontend
npx tsc --noEmit
node --test tests/*.test.mjs
npm run build

# Backend
cd backend
python manage.py test core
```

---

## Project Structure

```text
passiffy/
├── .env.example                 # Environment variable template (incl. ENABLE_NON_AUTH_EMAILS=false)
├── render.yaml                  # Render deploy config (migrations, RLS, Gunicorn gthread)
├── docs/
│   ├── screenshots/             # Drop preview PNGs here for the README gallery
│   └── College_Event_Management_PRD-v14.docx
├── backend/
│   ├── config/                  # Settings, URLs, permissions, cache middleware, upload policy
│   └── core/
│       ├── models.py            # Profile, Role, Community, Event, EventTicket, Registration, Report, AuditLog
│       ├── routers/             # auth, events, registrations, attendance, reports, roles, accounts, admin_logs
│       ├── services/            # PDF certs/OD/reports, storage, RLS, ticketing, media validation, audit
│       └── management/commands/ # seed_initial_data, enable_supabase_rls, ensure_superuser
└── frontend/
    ├── public/
    │   ├── icons/               # passiffy-wordmark.png, app & PWA icons
    │   └── sounds/              # QR scanner cues (success, duplicate, error)
    ├── tests/                   # Node unit tests (*.test.mjs)
    └── src/
        ├── app/                 # App Router pages (/, /event/[slug], /manage/[slug], /tickets, /certificates, /roles, ...)
        ├── components/          # EventEditor, EventManagementHub, QRScannerPanel, GuestsPanel, TemplateBuilder, ...
        ├── config/brand.ts      # Centralized branding, theme tokens & management hub tabs
        └── lib/                 # Typed API client, image compression, offline QR cache, upload policy
```

<details>
<summary><strong>Security &amp; Production Notes</strong></summary>

- **Backend-only Supabase access:** The Next.js frontend talks exclusively to the Django Ninja API (`NEXT_PUBLIC_API_BASE_URL`) — never directly to private Supabase tables.
- **Default-deny RLS:** `python manage.py enable_supabase_rls` (plus a `post_migrate` hook) enables Row-Level Security on all `public` PostgreSQL tables with no permissive `anon`/`authenticated` policies.
- **Strict image uploads:** Both client and server validate MIME type, extension, magic bytes, and Pillow decoding (`512 KB` avatars, `1 MB` general uploads; JPEG/PNG/WebP only).
- **Production checklist:** Set `DJANGO_DEBUG=false`, configure `DATABASE_URL`/`DIRECT_DATABASE_URL`, `SUPABASE_*`, `JWT_SECRET_KEY`, `RESEND_API_KEY`, and keep `ENABLE_NON_AUTH_EMAILS=false` unless you intend to send bulk/non-auth emails.

</details>

---

## Contributing & License

Pull requests, bug reports, and UX ideas are always welcome! If you're contributing:

1. Fork the repo and create a feature branch.
2. Keep changes focused and run `npx tsc --noEmit`, `node --test tests/*.test.mjs`, and `npm run build` (plus `python manage.py test core` for backend edits).
3. Open a PR with a brief summary and screenshots for UI updates.

This project does not yet include a standalone `LICENSE` file — please reach out to the repository maintainers before redistributing outside your campus.

<div align="center">
  <sub>Made with care for <strong>WMO Arts and Science College</strong> campus communities.</sub>
</div>
