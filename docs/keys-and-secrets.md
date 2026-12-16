# Kenick VIP — Keys & Secrets Guide

This guide documents key rotation status, where each secret or public key belongs, and the Supabase deployment checklist.

---

## 1. Key Rotation Status

- [x] **Didit API Key (`DIDIT_API_KEY`)** — **Rotated (2026-12-16)**
  - Stored in **Supabase Dashboard → Edge Functions → Secrets** as `DIDIT_API_KEY`.
  - No longer hardcoded in `vite.config.ts` or `didit-lookup`.
- [x] **Stripe Secret Key (`STRIPE_SECRET_KEY`)** — **Rotated (2026-12-16)**
  - Stored in **Supabase Dashboard → Edge Functions → Secrets** as `STRIPE_SECRET_KEY`.
  - Removed from `app/.env`, `admin/.env`, `landing-page/.env`, and `web-app/.env`.
- [x] **Resend API Key (`RESEND_API_KEY`)** — **Rotated (2026-12-16)**
  - Stored in **Supabase Dashboard → Edge Functions → Secrets** as `RESEND_API_KEY`.
  - Removed from `app/.env` and Codemagic `ENV_FILE`; mobile verification emails route through the `email-notifications` Edge Function.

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

### Web Frontends (Synced `.env` & `.env.example`)

- **`admin/`**:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
  - `VITE_CLOUDINARY_CLOUD_NAME`
  - `VITE_CLOUDINARY_UPLOAD_PRESET`
  - `VITE_GEMINI_API_KEY` *(restricted in Google Cloud Console by HTTP referrer + Generative Language API + daily quota)*
- **`landing-page/`**:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
  - `VITE_WEB_APP_URL` *(production URL of `web-app` so "Book now" CTAs do not fall back to `http://localhost:5174`)*
- **`web-app/`**:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
  - `VITE_STRIPE_PUBLISHABLE_KEY` (`pk_...` only)
  - `VITE_GOOGLE_MAPS_API_KEY` *(restricted in Google Cloud Console by HTTP referrer)*
  - `VITE_MAPBOX_TOKEN` *(optional)*

---

### Mobile App (`app/.env` & Codemagic `app_secrets` → `ENV_FILE`)

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `STRIPE_PUBLISHABLE_KEY` (`pk_...` only)
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_UPLOAD_PRESET`
- `GOOGLE_MAPS_API_KEY` *(restricted to iOS bundle ID `com.kenick.vip.kenickVip` and Android package + SHA-1)*
- `DIDIT_API_KEY`
- `DIDIT_VERIFICATION_WORKFLOW_ID`
- `GEMINI_API_KEY`

*(Server-only keys such as `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `FROM_EMAIL`, `PLIVO_*`, `DIDIT_WEBHOOK_SECRET`, and `ADMIN_PHONE` have been removed from `app/.env` and `app/.env.example`.)*

---

## 3. Supabase Deployment Checklist

1. **SQL Migrations** (run in order via `supabase db push` or Supabase SQL Editor):
   - `backend/migrations/20261214000000_security_and_bug_fixes.sql`
   - `backend/migrations/20261214000001_fare_rates_per_category.sql`
   - `backend/migrations/20261214000002_bus_quotes_and_affiliates.sql`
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
