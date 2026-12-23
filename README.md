# ShiftMatch — Complete Rotating Schedule Exchange PWA

ShiftMatch is a mobile-first Progressive Web Application (PWA) built for colleagues working rotating weekly schedules (Monday–Sunday, `Africa/Tunis` default timezone). 40-hour employees publish five 9-hour shift spans (8 paid hours plus a 1-hour break) and two days off; 28-hour employees publish four 7-hour shifts with no lunch break and three days off. Employees can set up to three preferred shift times and weekly days off, then discover same-contract **Perfect Matches** and **Good Matches**, chat in real time, and obtain supervisor approval for swaps.

## Zero-Cost Architecture

| Layer | Provider | Plan & 2026 Verified Limits |
| :--- | :--- | :--- |
| Frontend & PWA | React 18 + TypeScript + Vite + Tailwind CSS | Open source ($0) |
| Static Hosting | Cloudflare Pages Free | $0/mo · Unlimited static requests & bandwidth · 500 builds/mo · 20,000 files · 25 MiB max file |
| Database, Auth & Realtime | Supabase Free | $0/mo · 500 MB PostgreSQL · 50,000 Auth MAUs · 5 GB egress · 500,000 Edge Function invocations/mo · 200 peak Realtime connections |
| Authentication | Google OAuth via Supabase Auth | $0 (no paid email provider required) |
| Push Notifications | Standards-based Web Push API (VAPID) + Service Worker | $0 (no third-party paid push service) |

### Important Free-Plan Limitations to Know
1. **Supabase Free inactivity pause**: Projects on the Free plan pause automatically after **1 week of inactivity**. See [`docs/BACKUP_AND_RESTORE.md`](docs/BACKUP_AND_RESTORE.md) for how to resume a paused project in one click.
2. **No automatic backups on Supabase Free**: Periodically export your database using the free instructions in [`docs/BACKUP_AND_RESTORE.md`](docs/BACKUP_AND_RESTORE.md).
3. **iPhone Push Notifications**: Apple requires iOS 16.4+ AND installing ShiftMatch to the Home Screen from Safari before enabling notifications.
4. **External Scheduling Systems**: ShiftMatch records proposed and agreed swaps only; it never automatically alters external company scheduling systems.

## Project Structure

- `src/` — Complete React + TypeScript PWA (auth, schedules, matching, messaging, notifications, management dashboard, Owner setup)
- `public/` — Web App Manifest, Service Worker (`sw.js`), offline fallback, icons, Cloudflare `_redirects`
- `supabase/migrations/` — 3 SQL migration files:
  - `0001_initial_schema.sql` (all 16 normalized PostgreSQL tables + Realtime)
  - `0002_rls_and_security.sql` (strict Row Level Security + privilege-escalation guards)
  - `0003_functions_and_matching.sql` (overnight duration validation, backend matching engine, swap workflow RPCs)
- `supabase/functions/` — `setup-owner`, `run-matching`, and `send-push` Edge Functions
- `scripts/generate-vapid-keys.mjs` — Zero-dependency VAPID keypair generator (`npm run generate:vapid`)
- `tests/` — Automated Node unit tests (`npm run test:unit`) and Playwright E2E suite (`npm run test:e2e`)
- `docs/` — Step-by-step non-developer setup, backup/restore, mobile install, and honest test report

## Quick Start

1. Read [`docs/SETUP_GUIDE.md`](docs/SETUP_GUIDE.md) for click-by-click instructions (no coding required).
2. Run unit tests locally:
   ```bash
   npm run test:unit
   ```
3. Build for production:
   ```bash
   npm install
   npm run build
   ```
