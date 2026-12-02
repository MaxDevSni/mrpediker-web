-- Mr. Pediker – obousměrné propojení s Google Kalendářem.
-- Co si Míra zapíše přímo do Google Kalendáře (lékař, volno, rodina…), to web nenabídne k rezervaci
-- a admin to ukáže v kalendáři. Spusťte po gcal.sql. Lze spustit opakovaně.

-- Obsazené časy z Google Kalendáře (místní čas Praha). Čte jen admin, web jen přes busy_slots (bez názvů).
create table if not exists public.gcal_busy (
  id text primary key,
  s_local timestamp not null,
  e_local timestamp not null,
  all_day boolean not null default false,
  summary text,
  updated_at timestamptz not null default now()
);
alter table public.gcal_busy enable row level security;
drop policy if exists "admin cte" on public.gcal_busy;
create policy "admin cte" on public.gcal_busy for select to authenticated using (true);
grant select on public.gcal_busy to authenticated;
revoke all on public.gcal_busy from anon;

-- Zápis z Edge Function (jen servisní klíč Supabase).
create or replace function public.gcal_set_busy(rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from public.gcal_busy where true;
  insert into public.gcal_busy (id, s_local, e_local, all_day, summary)
  select r.id,
         case when r.all_day then r.starts::timestamp else (r.starts::timestamptz at time zone 'Europe/Prague') end,
         case when r.all_day then r.ends::timestamp else (r.ends::timestamptz at time zone 'Europe/Prague') end,
         r.all_day, r.summary
  from jsonb_to_recordset(coalesce(rows, '[]'::jsonb)) as r(id text, starts text, ends text, all_day boolean, summary text)
  on conflict (id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.gcal_set_busy(jsonb) from public, anon, authenticated;
grant execute on function public.gcal_set_busy(jsonb) to service_role;

-- Obsazené časy po dnech (události přes půlnoc / celodenní se rozdělí).
create or replace function private.gcal_segments(d_from date, d_to date)
returns table (slot_date date, slot_time time, slot_dur integer)
language sql stable security definer set search_path = public as $$
  select d::date, greatest(b.s_local, d)::time,
         ceil(extract(epoch from (least(b.e_local, d + interval '1 day') - greatest(b.s_local, d))) / 60)::int
  from public.gcal_busy b,
       generate_series(date_trunc('day', b.s_local), b.e_local - interval '1 second', interval '1 day') d
  where d::date between d_from and d_to and b.e_local > b.s_local
$$;

-- Web: obsazené časy = termíny + události z Google Kalendáře.
drop function if exists public.busy_slots(date, date);
create or replace function public.busy_slots(d_from date, d_to date)
returns table (slot_date date, slot_time time, slot_dur integer)
language sql security definer set search_path = public, private as $$
  select a.date, a.time, a.dur from public.appointments a
  where a.date between d_from and d_to and a.status not in ('zruseno','neprisel')
  union all
  select * from private.gcal_segments(d_from, d_to)
$$;
revoke all on function public.busy_slots from public;
grant execute on function public.busy_slots to anon, authenticated;

-- Rezervace z webu: kontrola i proti událostem z Google Kalendáře.
create or replace function private.gcal_conflict(p_date date, p_time time, p_dur int, buf int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.gcal_busy b
    where b.s_local < (p_date + p_time) + make_interval(mins => p_dur + buf)
      and (p_date + p_time) < b.e_local + make_interval(mins => buf))
$$;

create or replace function private.gcal_book_check() returns trigger
language plpgsql security definer set search_path = public, private as $$
declare buf int;
begin
  if new.source is distinct from 'web' then return new; end if;
  select coalesce((data->>'buffer')::int, 15) into buf from public.settings where id = 1;
  if private.gcal_conflict(new.date, new.time, new.dur, coalesce(buf, 15)) then
    raise exception 'Termín je už obsazený';
  end if;
  return new;
end $$;
drop trigger if exists mp_gcal_book_check on public.appointments;
create trigger mp_gcal_book_check before insert on public.appointments
  for each row execute function private.gcal_book_check();

-- Načtení z Google Kalendáře: každých 5 minut a na požádání z adminu.
create or replace function private.gcal_pull() returns void
language plpgsql security definer set search_path = public, private as $$
declare u text; cal text; sec text;
begin
  select value into u from private.cfg where key = 'gcal_url';
  select value into cal from private.cfg where key = 'gcal_id';
  select value into sec from private.cfg where key = 'notify_secret';
  if u is null or cal is null or sec is null then return; end if;
  perform net.http_post(url := u,
    body := jsonb_build_object('calendar', cal, 'mode', 'pull'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', sec),
    timeout_milliseconds := 20000);
end $$;

create or replace function public.gcal_pull_now() returns void
language plpgsql security definer set search_path = public, private as $$
begin
  if auth.role() <> 'authenticated' then raise exception 'Jen pro přihlášené'; end if;
  perform private.gcal_pull();
end $$;
revoke all on function public.gcal_pull_now() from public, anon;
grant execute on function public.gcal_pull_now() to authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'mp-gcal-pull';
  perform cron.schedule('mp-gcal-pull', '*/5 * * * *', 'select private.gcal_pull()');
end $$;

notify pgrst, 'reload schema';
