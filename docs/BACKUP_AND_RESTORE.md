# Backup, Restore & Supabase Free-Plan Pausing Guide

## Resuming a Paused Project
Supabase Free projects automatically pause after **1 week of inactivity**. Your data is **not deleted**.
1. Log in to [supabase.com/dashboard](https://supabase.com/dashboard).
2. Select your `shiftmatch` project.
3. Click **Restore project**. Wait 1–2 minutes for the database to come back online.

## Manual Database Backups (Recommended Monthly)
Supabase Free does not include automatic daily backups. You can export your database for free anytime:
1. Install PostgreSQL client tools or use Supabase CLI.
2. Copy your **Session pooler / Direct connection string** from Supabase → **Settings → Database**.
3. Run:
   ```bash
   pg_dump "YOUR_CONNECTION_STRING" --format=custom --file=shiftmatch-backup-$(date +%F).dump
   ```
4. Store the `.dump` file safely on Google Drive or an external drive (never upload it to a public GitHub repo).

## Restoring a Backup
```bash
pg_restore --clean --if-exists --dbname="YOUR_CONNECTION_STRING" shiftmatch-backup-YYYY-MM-DD.dump
```

## Avoiding Accidental Charges
- Stay on the **Free** plan in both Supabase and Cloudflare Pages (neither requires a credit card to start).
- Check Supabase **Usage** monthly: Database (< 500 MB), Egress (< 5 GB), Edge Functions (< 500,000 invocations).
- Do not enable paid add-ons or automatic overage billing.
