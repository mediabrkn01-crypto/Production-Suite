-- Whole-ERP festive look (Christmas / New Year) — one org-wide setting (2026-12-07).
-- When it is on, EVERY portal shows the festive skin for EVERY user (no per-user opt-out).
-- Only an admin can change it: writes go through the `festive` edge function (service role),
-- which checks the caller's ERP access. The browser may only READ the row.
--   mode: off | christmas | newyear | auto  (auto = Christmas 20–30 Dec, New Year 31 Dec – 1 Jan, IST)
create table if not exists public.erp_festive_settings (
  id smallint primary key default 1 check (id = 1),
  mode text not null default 'off' check (mode in ('off', 'christmas', 'newyear', 'auto')),
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into public.erp_festive_settings (id, mode) values (1, 'off') on conflict (id) do nothing;

alter table public.erp_festive_settings enable row level security;
drop policy if exists erp_festive_settings_read on public.erp_festive_settings;
create policy erp_festive_settings_read on public.erp_festive_settings for select to anon, authenticated using (true);
-- no insert / update / delete policies: only the service role (edge function) can write.
revoke insert, update, delete on public.erp_festive_settings from anon, authenticated;

-- live switch for every open page
do $$ begin
  alter publication supabase_realtime add table public.erp_festive_settings;
exception when duplicate_object then null; when undefined_object then null; end $$;
