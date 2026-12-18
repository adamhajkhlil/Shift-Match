# ShiftMatch Step-by-Step Setup & Deployment Guide (No Coding Required)

Follow these steps in order. Everything stays on **100% free tiers ($0/month, no credit card required)**.

## Step 1: Create Your Free Supabase Project
1. Go to [supabase.com](https://supabase.com) and click **Start your project** (sign in with GitHub or email).
2. Click **New project**, pick the **Free** plan, name it `shiftmatch`, choose the closest region (e.g., Europe West / Frankfurt), and save your database password somewhere safe.
3. Wait ~2 minutes for the database to start.

## Step 2: Run the 3 Database Migrations
1. In your Supabase dashboard, click **SQL Editor** on the left sidebar.
2. Click **New query**.
3. Open `supabase/migrations/0001_initial_schema.sql`, copy everything, paste it into the editor, and click **Run**.
4. Repeat for `supabase/migrations/0002_rls_and_security.sql` and click **Run**.
5. Repeat for `supabase/migrations/0003_functions_and_matching.sql` and click **Run**.

## Step 3: Configure Google OAuth (Free)
1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a new project named `ShiftMatch`.
2. Go to **APIs & Services → OAuth consent screen**: choose **External**, fill in App name (`ShiftMatch`), support email, and developer email, then save.
3. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
   - Application type: **Web application**
   - Authorized redirect URI: paste the **Callback URL** shown in Supabase under **Authentication → Providers → Google** (format: `https://<YOUR-PROJECT-REF>.supabase.co/auth/v1/callback`).
4. Copy the **Client ID** and **Client Secret**.
5. Back in Supabase, go to **Authentication → Providers → Google**, toggle **Enable**, paste your Client ID & Client Secret, and click **Save**.
6. Under **Authentication → URL Configuration**, add your Cloudflare Pages URL (after Step 5) to **Site URL** and **Redirect URLs** (`https://your-site.pages.dev/auth/callback`).

## Step 4: Generate VAPID Keys & Deploy Edge Functions
1. On your computer (with Node.js installed), run:
   ```bash
   npm run generate:vapid
   ```
2. Copy the printed keys. Never share or commit `VAPID_PRIVATE_KEY` to GitHub.
3. In Supabase Dashboard → **Edge Functions → Secrets**, add:
   - `OWNER_SETUP_SECRET` = a long random passphrase you invent (at least 16 characters — write it down!)
   - `VAPID_PUBLIC_KEY` = the public key from step 1
   - `VAPID_PRIVATE_KEY` = the private key from step 1
   - `VAPID_SUBJECT` = `mailto:your-email@example.com`
4. Deploy the 3 functions using the Supabase CLI:
   ```bash
   npx supabase login
   npx supabase link --project-ref <YOUR-PROJECT-REF>
   npx supabase functions deploy setup-owner
   npx supabase functions deploy run-matching
   npx supabase functions deploy send-push
   ```

## Step 5: Deploy Free on Cloudflare Pages
1. Push this project folder to a **private GitHub repository** (make sure `.env.local` is NOT committed).
2. Log in to [dash.cloudflare.com](https://dash.cloudflare.com/) (free account, no card required).
3. Go to **Workers & Pages → Create → Pages → Connect to Git** and select your `shiftmatch` repo.
4. Build settings:
   - Framework preset: **Vite**
   - Build command: `npm run build`
   - Build output directory: `dist`
5. Add **Environment variables** (from Supabase → Settings → API):
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase `anon` public key (NEVER the `service_role` key!)
   - `VITE_VAPID_PUBLIC_KEY` = your VAPID public key
   - `VITE_DEFAULT_TIMEZONE` = `Africa/Tunis`
6. Click **Save and Deploy**. Cloudflare gives you a free HTTPS URL: `https://<your-project>.pages.dev`.

## Step 6: Claim Your Owner Account (One-Time Only)
1. Open `https://<your-project>.pages.dev/setup-owner`.
2. Sign in with the Google account you want to be the **Owner**.
3. Enter the `OWNER_SETUP_SECRET` you set in Step 4 and click **Claim Owner Role**.
4. The setup endpoint is now permanently locked. Nobody else can ever claim Owner status.
