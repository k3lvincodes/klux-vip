-- =========================================================================
-- Migration: Notification preferences on profiles + idempotent booking confirmation
-- Note: Email booking confirmations are mandatory (no opt-out toggle).
-- SMS booking confirmations respect profiles.sms_notifications_enabled.
-- =========================================================================

alter table public.profiles
  add column if not exists sms_notifications_enabled boolean not null default true,
  add column if not exists push_ride_status_enabled boolean not null default false,
  add column if not exists push_personalized_enabled boolean not null default true;

alter table public.ride_requests
  add column if not exists confirmation_sent_at timestamptz;

create index if not exists idx_ride_requests_confirmation_sent
  on public.ride_requests(confirmation_sent_at)
  where confirmation_sent_at is null;
