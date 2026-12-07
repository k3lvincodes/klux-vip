-- =========================================================================
-- Migration: App Settings table for admin-configurable platform settings
-- Includes minimum chauffeur gratuity percentage (default 10%)
-- =========================================================================

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

drop policy if exists "App settings are viewable by everyone" on public.app_settings;
create policy "App settings are viewable by everyone"
  on public.app_settings for select
  using (true);

drop policy if exists "App settings are manageable by admins only" on public.app_settings;
create policy "App settings are manageable by admins only"
  on public.app_settings for all
  using (public.is_admin())
  with check (public.is_admin());

insert into public.app_settings (key, value)
values ('min_tip_percentage', '10'::jsonb)
on conflict (key) do nothing;
