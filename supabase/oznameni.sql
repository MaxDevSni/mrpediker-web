-- Mr. Pediker – oznámení do administrace (nová rezervace z webu + ranní přehled).
-- Spusťte v Supabase: SQL Editor → New query → vložit → Run. Lze spustit opakovaně.
-- Potřebuje: schema.sql, Edge Function „notify“ a v tabulce private.cfg adresu funkce a tajný klíč
-- (vkládají se zvlášť, nejsou v repozitáři).

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- Zařízení, na která se posílají oznámení (každý telefon / prohlížeč zvlášť).
create table if not exists public.push_subs (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  ua text,
  new_booking boolean not null default true,
  morning boolean not null default true,
  morning_time time not null default '07:30',
  morning_off_days boolean not null default false,
  last_morning date,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "admin vse" on public.push_subs;
create policy "admin vse" on public.push_subs for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.push_subs to authenticated;
revoke all on public.push_subs from anon;

-- Soukromá konfigurace (adresa funkce, tajný klíč) – nečitelná z webu ani z adminu.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.cfg (key text primary key, value text not null);

-- Odeslání zpráv přes Edge Function. Chyba oznámení nikdy nezablokuje rezervaci.
create or replace function private.push(msgs jsonb) returns void
language plpgsql security definer set search_path = public, private as $$
declare u text; sec text;
begin
  if msgs is null or jsonb_array_length(msgs) = 0 then return; end if;
  select value into u from private.cfg where key = 'fn_url';
  select value into sec from private.cfg where key = 'notify_secret';
  if u is null or sec is null then return; end if;
  perform net.http_post(
    url := u,
    body := jsonb_build_object('messages', msgs),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', sec),
    timeout_milliseconds := 10000);
end $$;

create or replace function private.pick(arr text[]) returns text
language sql volatile as $$ select arr[1 + floor(random() * array_length(arr, 1))::int] $$;

create or replace function private.cz_day(d date) returns text
language sql immutable as $$
  select (array['ne','po','út','st','čt','pá','so'])[extract(dow from d)::int + 1] || ' ' || extract(day from d)::int || '. ' || extract(month from d)::int || '.'
$$;

create or replace function private.plural(n int, one text, few text, many text) returns text
language sql immutable as $$ select n || ' ' || case when n = 1 then one when n between 2 and 4 then few else many end $$;

-- Nová rezervace z webu → oznámení s motivací.
create or replace function private.on_new_booking() returns trigger
language plpgsql security definer set search_path = public, private as $$
declare nm text; payload jsonb; msgs jsonb;
begin
  if new.source is distinct from 'web' then return new; end if;
  begin
    select split_part(c.name, ' ', 1) || coalesce(' ' || nullif(left(split_part(c.name, ' ', 2), 1), '') || '.', '')
      into nm from public.clients c where c.id = new.client_id;
    payload := jsonb_build_object(
      'title', private.pick(array['Nová rezervace! 💈', 'Máš novou rezervaci! 🎉', 'Další klient je tu! 👣']),
      'body', coalesce(nm, 'Klient') || ' · ' || new.service || E'\n' || private.cz_day(new.date) || ' v ' || to_char(new.time, 'FMHH24:MI') || E'\n' ||
              private.pick(array['Kalendář se plní – jen tak dál!', 'Lidi tě chtějí – to je ta nejlepší reklama.', 'Další krok k měsíčnímu cíli. Paráda!',
                                  'Někdo si vybral právě tebe. Ukaž mu proč.', 'Další spokojené nohy na cestě. 💪']) || ' Potvrď ji v adminu.',
      'tag', 'booking-' || new.id, 'url', './#cal');
    select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'payload', payload))
      into msgs from public.push_subs s where s.new_booking;
    perform private.push(msgs);
  exception when others then
    raise warning 'Oznámení se nepodařilo odeslat: %', sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists mp_new_booking on public.appointments;
create trigger mp_new_booking after insert on public.appointments
  for each row execute function private.on_new_booking();

-- Ranní přehled: kolik termínů dnes čeká, první čas, odhad tržby a motivace.
create or replace function private.morning_payload(d date) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare n int; first_t time; total int; pend int; sh record; body text;
begin
  select count(*), min(a.time), coalesce(sum(a.price), 0) into n, first_t, total
    from public.appointments a where a.date = d and a.status in ('ceka', 'potvrzeno');
  select count(*) into pend from public.appointments a where a.status = 'ceka' and a.date >= d;
  select * into sh from public.shifts where date = d;
  if n > 0 then
    body := 'Dnes tě čeká ' || private.plural(n, 'termín', 'termíny', 'termínů') || ', první v ' || to_char(first_t, 'FMHH24:MI') ||
            '. Odhad tržby ' || replace(to_char(total, 'FM999,999'), ',', ' ') || ' Kč.' || E'\n' ||
            private.pick(array['Každé ošetření je pro někoho lepší den.', 'Dneska z toho uděláme skvělý den!', 'Pohodlné nohy, spokojení lidé – jdeme na to.',
                                'Ty jsi Mr. Pediker. Ukaž jim to.', 'Malé kroky, velký výsledek. Hodně štěstí!']);
  elsif sh.is_on then
    body := 'Dnes zatím žádný termín. Ideální chvíle na příspěvek nebo stories na Instagram 📸 – ať se kalendář plní.';
  else
    body := 'Dnes máš volno. Odpočiň si, zasloužíš si to. 🌿';
  end if;
  if pend > 0 then body := body || E'\n' || 'Na potvrzení čeká: ' || pend || '.'; end if;
  return jsonb_build_object('title', 'Dobré ráno, Míro! ☀️', 'body', body, 'tag', 'morning-' || d, 'url', './#cal',
                            'off', (n = 0 and not coalesce(sh.is_on, false)));
end $$;

create or replace function private.morning_tick() returns void
language plpgsql security definer set search_path = public, private as $$
declare loc timestamp := now() at time zone 'Europe/Prague'; d date := (now() at time zone 'Europe/Prague')::date;
        p jsonb; msgs jsonb;
begin
  p := private.morning_payload(d);
  with due as (
    select s.* from public.push_subs s
    where s.morning and (s.last_morning is null or s.last_morning < d)
      and loc::time >= s.morning_time and loc::time < s.morning_time + interval '3 hours'
      and (s.morning_off_days or not (p->>'off')::boolean)
  ), upd as (
    update public.push_subs s set last_morning = d from due where s.endpoint = due.endpoint returning s.*
  )
  select jsonb_agg(jsonb_build_object('endpoint', upd.endpoint, 'p256dh', upd.p256dh, 'auth', upd.auth, 'payload', p - 'off')) into msgs from upd;
  perform private.push(msgs);
end $$;

-- Zkušební oznámení z nastavení adminu (jen pro přihlášeného).
create or replace function public.push_test() returns int
language plpgsql security definer set search_path = public, private as $$
declare msgs jsonb; p jsonb;
begin
  if auth.role() <> 'authenticated' then raise exception 'Jen pro přihlášené'; end if;
  p := private.morning_payload((now() at time zone 'Europe/Prague')::date) - 'off';
  p := jsonb_set(p, '{title}', '"Zkušební oznámení ✅"');
  p := jsonb_set(p, '{tag}', '"test"');
  select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'payload', p)) into msgs from public.push_subs s;
  perform private.push(msgs);
  return coalesce(jsonb_array_length(msgs), 0);
end $$;
revoke all on function public.push_test() from public, anon;
grant execute on function public.push_test() to authenticated;

-- Plánovač: každých 10 minut zkontroluje, komu má poslat ranní přehled.
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'mp-ranni-prehled';
  perform cron.schedule('mp-ranni-prehled', '*/10 * * * *', 'select private.morning_tick()');
end $$;

notify pgrst, 'reload schema';
