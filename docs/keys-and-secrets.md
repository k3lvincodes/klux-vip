# Kenick VIP — Keys & Secrets Guide

This guide documents which keys need rotation, where each secret or public key belongs, and what to deploy after updating secrets.

---

## 1. Keys to Rotate

1. **Didit API Key (`DIDIT_API_KEY`) — Rotate immediately**
   - The previous key was committed in git history (`vite.config.ts` and `didit-lookup`).
   - Generate a new key in your **Didit Dashboard**.
   - Store the new key in **Supabase Dashboard → Edge Functions → Secrets** as `DIDIT_API_KEY`.
   - Only add `DIDIT_API_KEY` to your local untracked `admin/.env` if you use the `/api/didit` Vite proxy during local development.

2. **Stripe Secret Key (`STRIPE_SECRET_KEY`) — Rotate if live (`sk_live_...`)**
   - Rotate it in **Stripe Dashboard → Developers → API keys**.
   - Store the new key in **Supabase Dashboard → Edge Functions → Secrets** as `STRIPE_SECRET_KEY`.
   - Never place `sk_live_` or `sk_test_` in `app/`, `web-app/`, `admin/`, or `landing-page/`.

3. **Resend API Key (`RESEND_API_KEY`) — Recommended to rotate**
   - The mobile app's `EmailNotificationService` now routes emails through the `email-notifications` Supabase Edge Function instead of calling Resend directly.
   - Rotate the key in **Resend**, update `RESEND_API_KEY` in **Supabase Dashboard → Edge Functions → Secrets**, and remove `RESEND_API_KEY` from Codemagic's `ENV_FILE`.

---

## 2. Where Every Key Belongs

### Supabase Dashboard → Edge Functions → Secrets (Server-Only)

Never commit these or expose them in client apps:

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `DIDIT_API_KEY`
- `DIDIT_CLIENT_ID` *(if using Didit OAuth fallback)*
- `DIDIT_CLIENT_SECRET` *(if using Didit OAuth fallback)*
- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL`
- `PLIVO_AUTH_ID`
- `PLIVO_AUTH_TOKEN`
- `PLIVO_FROM_NUMBER`
- `ALLOWED_ORIGIN` *(set to your production web-app / admin origins instead of `*`)*
- `ADMIN_PHONE`

*(Note: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically by Supabase in Edge Functions.)*

---

### Web Frontends (`web-app`, `admin`, `landing-page` Hosting Env Vars)

Only client-safe or domain-restricted keys belong here:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_GOOGLE_MAPS_API_KEY` — restrict in Google Cloud Console by **HTTP referrer** (your production domains)
- `VITE_STRIPE_PUBLISHABLE_KEY` (`pk_...` only)
- `VITE_WEB_APP_URL` *(required on `landing-page` so "Book now" CTAs do not fall back to `http://localhost:5174`)*
- `VITE_GEMINI_API_KEY` *(on `admin` only — restrict in Google Cloud Console by **HTTP referrer**, **Generative Language API** only, and a daily quota)*

---

### Mobile App (Codemagic `app_secrets` → `ENV_FILE` & local `app/.env`)

- **Keep:**
  - `SUPABASE_URL`
  - `SUPABASE_ANON_KEY`
  - `STRIPE_PUBLISHABLE_KEY`
  - Google Maps API key(s) — restrict in Google Cloud Console to iOS bundle ID `com.kenick.vip.kenickVip` and your Android package + SHA-1
- **Remove:**
  - `RESEND_API_KEY` *(no longer used by the Flutter client)*

---

## 3. Supabase Deployment Checklist

1. **SQL Migration**: Run `backend/migrations/20261214000000_security_and_bug_fixes.sql` (via `supabase db push` or Supabase SQL Editor).
2. **Edge Functions**: Redeploy/update the 9 functions from `backend/functions/` in Supabase Dashboard or via `supabase functions deploy`:
   - `didit-lookup`
   - `payments`
   - `stripe-webhook` *(keep **Verify JWT = OFF** / `--no-verify-jwt`, since Stripe sends webhooks without a Supabase user JWT)*
   - `create-booking`
   - `booking-confirmation`
   - `matchmaker`
   - `notifications`
   - `sms-notifications`
   - `email-notifications`
