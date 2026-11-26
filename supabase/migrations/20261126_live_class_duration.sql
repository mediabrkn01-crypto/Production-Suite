-- ════════════════════════════════════════════════════════════════════════════
-- Live Classes, part 3: verified CLASS DURATION + Academic Head early-ending alerts.
--
-- Additive only. Builds on the Meet report (20261017_live_class_report.sql) that already reads
-- Google Meet conferenceRecords → participants → participantSessions. Nothing here is ever derived
-- from scheduled times or the ERP Join / End buttons.
--
--   academic_live_classes  + duration columns (per class):
--     expected_minutes             scheduled length of THIS class (30/45/60/90/…)
--     trainer_seconds              assigned trainer's Meet connected time (union of sessions)
--     trainer_coverage_seconds     all ERP trainers in the call (handover / co-teaching), union,
--                                  counted from the scheduled start — what the verdict uses
--     trainer_presence             [{trainer_id,name,assigned,seconds,intervals:[{start,end}]}]
--     duration_status              pending | live | processing | verified | short | unavailable |
--                                  sync_failed | excused
--     duration_shortfall_minutes / duration_difference_minutes / duration_reason
--     duration_alert_status        none | sent | resolved   (one alert per class, ever)
--     duration_excused_by / _reason   Academic Head authorised a shorter session
--   academic_duration_policy (id = 1)  grace_minutes (default 0), reconcile delay, give-up window
--   academic_meet_config.cron_secret  private (no browser policy) — authorises the pg_cron call
--   pg_cron + pg_net (when installed): every 10 min the database asks the academic-meet edge
--     function to reconcile ended classes — no browser needs to be open.
-- Student connected time stays in meet_participants (now with seconds + intervals per person).
-- Safe to re-run.
-- ════════════════════════════════════════════════════════════════════════════

alter table public.academic_live_classes
  add column if not exists expected_minutes             integer,
  add column if not exists trainer_seconds              integer,
  add column if not exists trainer_coverage_seconds     integer,
  add column if not exists trainer_presence             jsonb,
  add column if not exists duration_status              text,
  add column if not exists duration_reason              text,
  add column if not exists duration_shortfall_minutes   integer,
  add column if not exists duration_difference_minutes  integer,
  add column if not exists duration_checked_at          timestamptz,
  add column if not exists duration_verified_at         timestamptz,
  add column if not exists duration_alert_status        text not null default 'none',
  add column if not exists duration_alert_at            timestamptz,
  add column if not exists duration_excused_by          text,
  add column if not exists duration_excused_reason      text;

alter table public.academic_live_classes drop constraint if exists alc_duration_status_chk;
alter table public.academic_live_classes add constraint alc_duration_status_chk check (duration_status is null or duration_status in
  ('pending', 'live', 'processing', 'verified', 'short', 'unavailable', 'sync_failed', 'excused'));
alter table public.academic_live_classes drop constraint if exists alc_duration_alert_chk;
alter table public.academic_live_classes add constraint alc_duration_alert_chk check (duration_alert_status in ('none', 'sent', 'resolved'));
create index if not exists idx_alc_duration on public.academic_live_classes (duration_status, class_date);

create table if not exists public.academic_duration_policy (
  id                       integer primary key default 1 check (id = 1),
  grace_minutes            integer not null default 0 check (grace_minutes between 0 and 30),
  reconcile_delay_minutes  integer not null default 15,
  give_up_hours            integer not null default 48,
  updated_by               text,
  updated_at               timestamptz not null default now()
);
insert into public.academic_duration_policy (id) values (1) on conflict (id) do nothing;
alter table public.academic_duration_policy enable row level security;
drop policy if exists adp_read on public.academic_duration_policy;
create policy adp_read on public.academic_duration_policy for select using (true);
-- writes: academic-meet edge function (Academic Head only)

alter table public.academic_meet_config add column if not exists cron_secret text;
update public.academic_meet_config set cron_secret = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') where id = 1 and cron_secret is null;

-- Background reconciliation (every 10 minutes) — skipped quietly if pg_cron / pg_net aren't enabled
-- (Live Classes still reconciles whenever the Academic team has it open).
create or replace function public.academic_duration_cron() returns void
language plpgsql security definer set search_path = public as $$
declare v_secret text;
begin
  select cron_secret into v_secret from public.academic_meet_config where id = 1;
  if v_secret is null then return; end if;
  perform net.http_post(
    url     := 'https://fevqnpllmarhoqdzpatq.supabase.co/functions/v1/academic-meet',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body    := jsonb_build_object('action', 'duration_cron'),
    timeout_milliseconds := 55000);
end $$;
revoke all on function public.academic_duration_cron() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'academic-duration-reconcile';
    perform cron.schedule('academic-duration-reconcile', '*/10 * * * *', 'select public.academic_duration_cron()');
  else
    raise notice 'pg_cron / pg_net not enabled — enable both (Database → Extensions) and re-run this file for background duration sync.';
  end if;
exception when others then raise notice 'cron schedule skipped: %', sqlerrm;
end $$;
