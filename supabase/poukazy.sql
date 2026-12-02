-- Mr. Pediker – dárkové poukazy (objednávka z webu, správa v adminu, oznámení Mírovi).
-- Spusťte po oznameni.sql. Lze spustit opakovaně.

create table if not exists public.vouchers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  kind text not null check (kind in ('value', 'service')),
  value integer not null default 0,
  service text,
  recipient text,
  message text,
  buyer_name text not null,
  buyer_tel text not null,
  buyer_email text,
  delivery text not null check (delivery in ('email', 'osobne')),
  status text not null default 'nova' check (status in ('nova', 'zaplaceno', 'predano', 'uplatneno', 'zruseno')),
  valid_until date,
  note text,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  used_at timestamptz
);
create index if not exists vouchers_created_idx on public.vouchers(created_at desc);
alter table public.vouchers enable row level security;
drop policy if exists "admin vse" on public.vouchers;
create policy "admin vse" on public.vouchers for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.vouchers to authenticated;
revoke all on public.vouchers from anon;

-- Kód poukazu: VAN-XXXX (bez zaměnitelných znaků)
create or replace function private.voucher_code() returns text
language plpgsql volatile as $$
declare abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text;
begin
  loop
    c := 'VAN-' || (select string_agg(substr(abc, 1 + floor(random() * length(abc))::int, 1), '') from generate_series(1, 5));
    exit when not exists (select 1 from public.vouchers where code = c);
  end loop;
  return c;
end $$;

-- Objednávka z webu (anonymně). Platbu a předání řeší Míra.
create or replace function public.order_voucher(
  p_kind text, p_value integer, p_service text, p_recipient text, p_message text,
  p_name text, p_tel text, p_email text, p_delivery text)
returns text
language plpgsql security definer set search_path = public, private as $$
declare c text; v int := coalesce(p_value, 0);
begin
  if length(coalesce(trim(p_name), '')) < 3 or length(regexp_replace(coalesce(p_tel, ''), '\D', '', 'g')) < 9 then
    raise exception 'Neplatné jméno nebo telefon';
  end if;
  if p_kind not in ('value', 'service') then raise exception 'Neplatný typ poukazu'; end if;
  if p_kind = 'value' and (v < 300 or v > 20000) then raise exception 'Hodnota poukazu musí být 300–20 000 Kč'; end if;
  if p_kind = 'service' and length(coalesce(trim(p_service), '')) < 3 then raise exception 'Vyberte službu'; end if;
  if p_delivery not in ('email', 'osobne') then raise exception 'Vyberte způsob předání'; end if;
  if p_delivery = 'email' and coalesce(p_email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Pro zaslání e-mailem vyplňte e-mail'; end if;
  -- ochrana proti zahlcení: max. 5 objednávek z jednoho telefonu za den
  if (select count(*) from public.vouchers where right(regexp_replace(buyer_tel, '\D', '', 'g'), 9) = right(regexp_replace(p_tel, '\D', '', 'g'), 9)
        and created_at > now() - interval '1 day') >= 5 then raise exception 'Příliš mnoho objednávek, zavolejte prosím'; end if;
  c := private.voucher_code();
  insert into public.vouchers (code, kind, value, service, recipient, message, buyer_name, buyer_tel, buyer_email, delivery, valid_until)
  values (c, p_kind, case when p_kind = 'value' then v else greatest(v, 0) end, left(nullif(trim(p_service), ''), 120),
          left(nullif(trim(p_recipient), ''), 80), left(nullif(trim(p_message), ''), 300), left(trim(p_name), 120), left(trim(p_tel), 40),
          nullif(left(trim(coalesce(p_email, '')), 160), ''), p_delivery, (now() at time zone 'Europe/Prague')::date + interval '6 months');
  return c;
end $$;
revoke all on function public.order_voucher from public;
grant execute on function public.order_voucher to anon, authenticated;

-- Oznámení Mírovi o nové objednávce (využívá push z oznameni.sql)
create or replace function private.on_new_voucher() returns trigger
language plpgsql security definer set search_path = public, private as $$
declare payload jsonb; msgs jsonb; what text;
begin
  begin
    what := case when new.kind = 'value' then 'poukaz ' || replace(to_char(new.value, 'FM999,999'), ',', ' ') || ' Kč' else 'poukaz: ' || new.service end;
    payload := jsonb_build_object(
      'title', private.pick(array['Nová objednávka poukazu! 🎁', 'Někdo daruje Mr. Pedikera! 🎄', 'Dárkový poukaz objednán! ✨']),
      'body', split_part(new.buyer_name, ' ', 1) || ' · ' || what || ' · ' || case when new.delivery = 'email' then 'e-mailem' else 'vyzvedne osobně' end || E'\n' ||
              private.pick(array['Pod stromečkem bude o radost víc.', 'Tvoje práce je dárek – to je paráda!', 'Další nový klient na cestě.', 'Vánoce se ti vyplácí! 💪']) || ' Domluv platbu v adminu.',
      'tag', 'voucher-' || new.id, 'url', './#inv');
    select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'payload', payload))
      into msgs from public.push_subs s where s.new_booking;
    perform private.push(msgs);
  exception when others then raise warning 'Oznámení poukazu: %', sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists mp_new_voucher on public.vouchers;
create trigger mp_new_voucher after insert on public.vouchers
  for each row execute function private.on_new_voucher();

notify pgrst, 'reload schema';
