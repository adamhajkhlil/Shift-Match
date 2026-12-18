# ShiftMatch Verification & Test Report

## Summary of Honest Test Status
This package was built in an offline Linux sandbox (Node.js v18.20.4, Python 3.11.2, no outbound internet access). We distinguish clearly between tests **actually executed and passed** inside the sandbox vs. live-environment tests that **must be run after you connect Supabase, Google OAuth, and Cloudflare Pages**.

## 1. Automated Tests Executed & Passed in Sandbox
- **Matching Engine Unit Tests (`tests/unit/matching.test.mjs`)**: **12 / 12 passed**
  - Scenario 1: Reciprocal hours + exact days off match → `GREAT MATCH`
  - Scenario 2: Reciprocal hours + different days off → `GOOD MATCH`
  - Scenario 3: One-way match → `NO MATCH`
  - Scenario 4: Only one employee gets desired schedule → `NO MATCH`
  - Scenario 5: Offers belong to different weeks → `NO MATCH`
  - Scenario 6: Preference 1 prioritized over Preference 2
  - Scenario 7: Withdrawn offer → `NO MATCH`
  - Scenario 8: Suspended user → `NO MATCH`
  - Scenario 9: Overnight shifts (`22:00–07:00` vs `23:00–08:00`) → `GREAT MATCH`
  - Scenario 10: Only one preferred day off matches → `GOOD MATCH` (not `GREAT MATCH`)
  - Edge case: User cannot match with themselves
  - Edge case: Completed swap excluded from active matching
- **Schedule Validation Unit Tests (`tests/unit/schedule.test.mjs`)**: **8 / 8 passed**
  - Daytime 9-hour span (`13:00–22:00`) = 540 min
  - Morning 9-hour span (`06:00–15:00`) = 540 min
  - Overnight 9-hour span (`22:00–07:00`) crosses midnight accurately = 540 min
  - Invalid 8-hour span rejected
  - Invalid 10-hour span rejected
  - Two distinct days off in Monday–Sunday week accepted
  - Duplicate days off rejected
  - Day off outside selected week rejected
- **VAPID Key Generator Smoke Test (`scripts/generate-vapid-keys.mjs`)**: Executed cleanly using Node built-in `crypto` (no paid dependency).

## 2. Not Performed in Offline Sandbox (Must Be Run After Deployment)
Because the build environment has no outbound internet access, no live Supabase credentials, and no physical Android/iPhone devices, the following were **NOT** executed here:
- `npm install` and `vite build` (TypeScript compilation & bundle build)
- Live Google OAuth sign-in & callback round-trip
- Executing PostgreSQL migrations & RLS penetration tests against a live Supabase instance
- Live Web Push delivery to physical Android Chrome and iPhone Safari (iOS 16.4+) devices
- Playwright E2E suite (`tests/e2e/shiftmatch.spec.ts`) against the live Cloudflare Pages HTTPS URL
