-- Mr. Pediker – termíny z adminu do Google Kalendáře (jednosměrně, hned po uložení).
-- Spusťte v Supabase: SQL Editor → New query → vložit → Run. Lze spustit opakovaně.
-- Potřebuje: oznameni.sql (pg_net, private.cfg s notify_secret), Edge Function „gcal“
-- a v private.cfg klíče gcal_url (adresa funkce) a gcal_id (e-mail / ID kalendáře).

create or replace function private.gcal_json(a public.appointments) returns jsonb
language sql stable security definer set search_path = public, private as $$
  select jsonb_build_object('id', a.id, 'date', a.date, 'time', a.time, 'dur', a.dur, 'status', a.status,
    'service', a.service, 'price', a.price, 'note', a.note, 'source', a.source,
    'client_name', c.name, 'client_tel', c.tel)
  from (select 1) x left join public.clients c on c.id = a.client_id
$$;

create or replace function private.gcal_send(items jsonb) returns void
language plpgsql security definer set search_path = public, private as $$
declare u text; cal text; sec text;
begin
  if items is null or jsonb_array_length(items) = 0 then return; end if;
  select value into u from private.cfg where key = 'gcal_url';
  select value into cal from private.cfg where key = 'gcal_id';
  select value into sec from private.cfg where key = 'notify_secret';
  if u is null or cal is null or sec is null then return; end if;
  perform net.http_post(url := u,
    body := jsonb_build_object('calendar', cal, 'items', items),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', sec),
    timeout_milliseconds := 15000);
end $$;

-- Každá změna termínu (nový, přesun, změna stavu, smazání) → Google Kalendář.
create or replace function private.on_appt_gcal() returns trigger
language plpgsql security definer set search_path = public, private as $$
begin
  begin
    if tg_op = 'DELETE' then
      perform private.gcal_send(jsonb_build_array(jsonb_build_object('op', 'DELETE', 'appt', private.gcal_json(old))));
      return old;
    end if;
    if tg_op = 'UPDATE' and (new.date, new.time, new.dur, new.status, new.service, new.price, new.note, new.client_id)
                          is not distinct from (old.date, old.time, old.dur, old.status, old.service, old.price, old.note, old.client_id) then
      return new;
    end if;
    perform private.gcal_send(jsonb_build_array(jsonb_build_object('op', tg_op, 'appt', private.gcal_json(new))));
  exception when others then
    raise warning 'Google Kalendář: %', sqlerrm;
  end;
  return coalesce(new, old);
end $$;

drop trigger if exists mp_gcal on public.appointments;
create trigger mp_gcal after insert or update or delete on public.appointments
  for each row execute function private.on_appt_gcal();

-- Změna jména / telefonu klienta → přepsat jeho budoucí termíny v kalendáři.
create or replace function private.on_client_gcal() returns trigger
language plpgsql security definer set search_path = public, private as $$
declare items jsonb;
begin
  if (new.name, new.tel) is not distinct from (old.name, old.tel) then return new; end if;
  begin
    select jsonb_agg(jsonb_build_object('op', 'UPDATE', 'appt', private.gcal_json(a))) into items
      from public.appointments a where a.client_id = new.id and a.date >= current_date;
    perform private.gcal_send(items);
  exception when others then raise warning 'Google Kalendář: %', sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists mp_gcal_client on public.clients;
create trigger mp_gcal_client after update on public.clients
  for each row execute function private.on_client_gcal();

-- Ruční synchronizace z nastavení adminu (všechny termíny od minulého týdne dál).
create or replace function public.gcal_resync() returns int
language plpgsql security definer set search_path = public, private as $$
declare n int := 0; items jsonb;
begin
  if auth.role() <> 'authenticated' then raise exception 'Jen pro přihlášené'; end if;
  for items in
    select jsonb_agg(jsonb_build_object('op', 'UPDATE', 'appt', private.gcal_json(t.ap)))
    from (select ap, (row_number() over (order by ap.date, ap.time) - 1) / 25 as grp
          from public.appointments ap where ap.date >= current_date - 7) t
    group by t.grp
  loop
    perform private.gcal_send(items);
    n := n + jsonb_array_length(items);
  end loop;
  return n;
end $$;
revoke all on function public.gcal_resync() from public, anon;
grant execute on function public.gcal_resync() to authenticated;

-- Je napojení nastavené? (pro kartu v adminu – bez tajných údajů)
create or replace function public.gcal_status() returns jsonb
language sql stable security definer set search_path = public, private as $$
  select jsonb_build_object('calendar', (select value from private.cfg where key = 'gcal_id'),
                            'ready', exists (select 1 from private.cfg where key = 'gcal_url'))
$$;
revoke all on function public.gcal_status() from public, anon;
grant execute on function public.gcal_status() to authenticated;

notify pgrst, 'reload schema';
