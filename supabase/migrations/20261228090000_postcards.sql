-- Memory postcards (A6 colour cards): one ticket per card, made at the booth or on the customer's phone.
-- A postcard needs its own kind of code: quota '1' (print_limit = 1), one card, 19 baht. Such a code cannot print
-- receipts, and receipt codes (2, 5, unlimited) cannot print postcards. An open or waiting card HOLDS one right
-- (redeem_print_passes.reserved_prints), the right is used up when the card is printed, and it is given back when the card expires or is cancelled.
--   open -> queued -> printing -> printed
--   open -> expired (left alone, right returned)          queued/check -> cancelled (staff, right returned)
--   printing -> queued (nothing came out)                 printing -> check (unknown: staff decide, no auto reprint)
--   printed -> queued (staff order a free replacement within 1 hour; the right was used once and is not touched again)
-- Only the postcard edge function calls these functions.
begin;

-- ---- the postcard code (quota kind '1')
alter table public.redeem_print_passes drop constraint redeem_print_passes_print_limit_check;
alter table public.redeem_print_passes add constraint redeem_print_passes_print_limit_check check (print_limit in (1, 2, 5));
alter table public.booth_pass_offers drop constraint booth_pass_offers_quota_kind_check;
alter table public.booth_pass_offers add constraint booth_pass_offers_quota_kind_check check (quota_kind in ('1', '2', '5', 'unlimited'));
alter table public.payment_orders drop constraint payment_orders_quota_kind_check;
alter table public.payment_orders add constraint payment_orders_quota_kind_check check (quota_kind in ('1', '2', '5', 'unlimited'));

-- 19 baht, in every package that already sells receipt prints.
insert into public.booth_pass_offers (package_id, quota_kind, price_minor)
  select distinct package_id, '1', 1900 from public.booth_pass_offers
  on conflict (package_id, quota_kind) do nothing;

-- Booths that ask the old way never see the postcard offer.
create or replace function public.list_kiosk_pass_offers(p_kiosk_id uuid)
returns table (package_id uuid, quota_kind text, price_minor integer, currency char(3), copies smallint)
language sql security definer set search_path = '' as $$
  select package.id, offer.quota_kind, offer.price_minor, package.currency, package.prints_per_set
  from public.kiosks kiosk
  join public.booth_packages package on package.workspace_id = kiosk.workspace_id and package.enabled
  join public.booth_pass_offers offer on offer.package_id = package.id and offer.enabled
  where kiosk.id = p_kiosk_id and kiosk.status = 'active' and offer.quota_kind <> '1'
  order by case offer.quota_kind when '2' then 1 when '5' then 2 else 3 end;
$$;
create function public.postcard_offers(p_kiosk_id uuid)
returns table (package_id uuid, quota_kind text, price_minor integer, currency char(3), copies smallint)
language sql security definer set search_path = '' as $$
  select package.id, offer.quota_kind, offer.price_minor, package.currency, 1::smallint
  from public.kiosks kiosk
  join public.booth_packages package on package.workspace_id = kiosk.workspace_id and package.enabled
  join public.booth_pass_offers offer on offer.package_id = package.id and offer.enabled
  where kiosk.id = p_kiosk_id and kiosk.status = 'active' and offer.quota_kind = '1'
  order by offer.price_minor limit 1;
$$;

-- Same function as 20261021100000, now also makes postcard codes ('1').
CREATE OR REPLACE FUNCTION public.generate_kiosk_print_passes(p_kiosk_id uuid, p_package_id uuid, p_capability_token text, p_count integer, p_expires_days integer, p_quota_kind text)
 RETURNS TABLE(pass_id uuid, code text, code_hint text, expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_workspace_id uuid;
  v_copies smallint;
  v_key bytea;
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea;
  v_code text;
  v_id uuid;
  v_attempt integer;
  v_expires_at timestamptz;
begin
  if p_count is null or p_count not between 1 and 500
     or p_expires_days is null or p_expires_days not between 1 and 365
     or p_quota_kind is null or p_quota_kind not in ('1', '2', '5', 'unlimited') then
    raise exception using errcode = '22023', message = 'invalid_batch_parameters';
  end if;
  select kiosk.workspace_id, package.prints_per_set
    into v_workspace_id, v_copies
  from public.kiosks kiosk
  join public.booth_packages package on package.id = p_package_id
    and package.workspace_id = kiosk.workspace_id and package.enabled
  join app_private.kiosk_admin_credentials credential on credential.kiosk_id = kiosk.id
  join app_private.kiosk_admin_capabilities capability on capability.kiosk_id = kiosk.id
    and capability.pin_revision = credential.revision
  where kiosk.id = p_kiosk_id and kiosk.status <> 'revoked'
    and capability.token_digest = extensions.digest(
      pg_catalog.convert_to(coalesce(p_capability_token, ''), 'UTF8'), 'sha256')
    and capability.revoked_at is null and capability.expires_at > now();
  if v_workspace_id is null then
    raise exception using errcode = 'P0001', message = 'admin_capability_invalid';
  end if;
  select secret into v_key from app_private.redeem_code_key where id;
  v_expires_at := now() + pg_catalog.make_interval(days => p_expires_days);
  for code_index in 1..p_count loop
    v_attempt := 0;
    loop
      v_attempt := v_attempt + 1;
      if v_attempt > 100 then
        raise exception using errcode = 'P0001', message = 'code_space_exhausted';
      end if;
      v_code := app_private.new_print_pass_code();
      if v_code !~ '[0-9]' or v_code !~ '[A-Z]' then continue; end if;
      v_id := gen_random_uuid();
      begin
        insert into public.redeem_print_passes (
          id, workspace_id, kiosk_id, package_id, code_digest, code_hint,
          quota_kind, print_limit, copies_per_print, code_expires_at
        ) values (
          v_id, v_workspace_id, p_kiosk_id, p_package_id,
          extensions.hmac(pg_catalog.convert_to(v_code, 'UTF8'), v_key, 'sha256'),
          left(v_code, 1) || '••••',
          case when p_quota_kind = 'unlimited' then 'unlimited' else 'limited' end,
          case when p_quota_kind = 'unlimited' then null else p_quota_kind::integer end,
          v_copies, v_expires_at
        );
        exit;
      exception when unique_violation then
        -- Keep old codes reserved, even after expiry.
        null;
      end;
    end loop;
    pass_id := v_id;
    code := v_code;
    code_hint := left(v_code, 1) || '••••';
    expires_at := v_expires_at;
    return next;
  end loop;
end;
$function$;

-- Every receipt print of a code starts with a row in redeem_print_jobs: refuse it for postcard codes.
create function app_private.postcard_code_no_receipt() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.redeem_print_passes where id = new.pass_id and print_limit = 1) then
    raise exception using errcode = 'P0001', message = 'postcard_code';
  end if;
  return new;
end;
$$;
revoke all on function app_private.postcard_code_no_receipt() from public, anon, authenticated;
create trigger postcard_code_no_receipt before insert on public.redeem_print_jobs
  for each row execute function app_private.postcard_code_no_receipt();

create table public.postcard_tickets (
  id uuid primary key default gen_random_uuid(),
  kiosk_id uuid not null references public.kiosks(id) on delete cascade,
  pass_id uuid references public.redeem_print_passes(id),     -- null: free event
  ticket_no integer not null,
  channel text not null check (channel in ('phone', 'booth')),
  status text not null default 'open'
    check (status in ('open', 'queued', 'printing', 'printed', 'check', 'expired', 'cancelled')),
  token_digest text not null unique check (token_digest ~ '^[0-9a-f]{64}$'),
  card_id text not null unique check (card_id ~ '^[a-z0-9]{20,40}$'),
  frame text not null check (frame ~ '^[a-z0-9-]{1,40}$'),
  draft jsonb not null default '{}'::jsonb,
  keep boolean not null default false,
  photo_name text, clip_name text, clip_type text, print_name text, print_sha256 text,
  job_id uuid,
  attempts integer not null default 0,
  reprint boolean not null default false,        -- a replacement of a card already counted as printed
  reprints integer not null default 0,
  hold_until timestamptz not null,
  lease_until timestamptz,
  sent_at timestamptz, printed_at timestamptz, keep_until timestamptz, purged_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index postcard_one_open_per_pass_idx on public.postcard_tickets(pass_id) where status = 'open';
create index postcard_queue_idx on public.postcard_tickets(kiosk_id, status, sent_at);
create index postcard_pass_idx on public.postcard_tickets(pass_id);
create index postcard_keep_idx on public.postcard_tickets(keep_until) where purged_at is null;
alter table public.postcard_tickets enable row level security;
alter table public.postcard_tickets force row level security;
revoke all on table public.postcard_tickets from public, anon, authenticated;

-- Private files; the edge function hands out short-lived links.
insert into storage.buckets (id, name, public, file_size_limit)
values ('postcards', 'postcards', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create function app_private.postcard_lock(p_kiosk_id uuid) returns void
language sql set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('postcard:' || p_kiosk_id::text));
$$;

-- Gives back (used = false) or uses up (used = true) the right a ticket holds. Callers change the status in
-- the same transaction, and every status is left only once, so a right can never be counted twice.
create function app_private.postcard_settle(p_pass_id uuid, p_used boolean) returns void
language sql set search_path = '' as $$
  update public.redeem_print_passes set reserved_prints = reserved_prints - 1,
    used_prints = used_prints + case when p_used then 1 else 0 end
  where id = p_pass_id;
$$;

create function app_private.postcard_tidy(p_kiosk_id uuid) returns void
language plpgsql set search_path = '' as $$
declare v_row record;
begin
  for v_row in update public.postcard_tickets
      set status = 'expired', keep_until = now() + interval '1 hour'
      where kiosk_id = p_kiosk_id and status = 'open' and hold_until <= clock_timestamp()
      returning pass_id loop
    perform app_private.postcard_settle(v_row.pass_id, false);
  end loop;
  -- The booth stopped answering while printing: nobody knows whether the card came out.
  update public.postcard_tickets set status = 'check', lease_until = null
    where kiosk_id = p_kiosk_id and status = 'printing' and lease_until <= clock_timestamp();
end;
$$;

create function app_private.postcard_json(t public.postcard_tickets) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'ticketId', t.id, 'no', t.ticket_no, 'channel', t.channel, 'status', t.status, 'frame', t.frame,
    'draft', t.draft, 'keep', t.keep, 'cardId', t.card_id, 'photo', t.photo_name, 'clip', t.clip_name,
    'clipType', t.clip_type, 'holdUntil', t.hold_until, 'printedAt', t.printed_at,
    'ahead', case when t.status = 'queued' then (
      select count(*) from public.postcard_tickets o where o.kiosk_id = t.kiosk_id and o.id <> t.id
        and (o.status = 'printing' or (o.status = 'queued'
          and (not o.reprint, o.channel = 'phone', o.sent_at, o.id) < (not t.reprint, t.channel = 'phone', t.sent_at, t.id)))) else 0 end,
    'boothBusy', exists (select 1 from public.redeem_print_passes p where p.kiosk_id = t.kiosk_id
      and p.session_digest is not null and p.session_until > now()));
$$;

-- Starts a card, or picks up the unfinished one of the same code (the old link stops working).
-- With a code: the live booth session proves the customer. On 'phone' the booth is released at once.
create function public.postcard_open(
  p_kiosk_id uuid, p_pass_id uuid, p_session_token text, p_channel text,
  p_token_digest text, p_card_id text, p_frame text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_pass public.redeem_print_passes%rowtype;
  v_ticket public.postcard_tickets%rowtype;
  v_hold timestamptz := clock_timestamp() + case when p_channel = 'phone' then interval '30 minutes' else interval '10 minutes' end;
  v_resumed boolean := false;
begin
  perform app_private.postcard_lock(p_kiosk_id);
  perform app_private.postcard_tidy(p_kiosk_id);
  if p_pass_id is not null then
    select * into v_pass from public.redeem_print_passes
      where id = p_pass_id and kiosk_id = p_kiosk_id for update;
    if not found or v_pass.state <> 'active' or v_pass.valid_until is null or v_pass.valid_until <= clock_timestamp()
       or v_pass.session_digest is null or v_pass.session_until <= clock_timestamp()
       or v_pass.session_digest <> extensions.digest(
         pg_catalog.convert_to(coalesce(p_session_token, ''), 'UTF8'), 'sha256') then
      return pg_catalog.jsonb_build_object('error', 'session_unavailable');
    end if;
    if v_pass.print_limit is distinct from 1 then return pg_catalog.jsonb_build_object('error', 'receipt_code'); end if;
    select * into v_ticket from public.postcard_tickets where pass_id = p_pass_id and status = 'open' for update;
  elsif (select count(*) from public.postcard_tickets where kiosk_id = p_kiosk_id
      and pass_id is null and created_at > now() - interval '1 hour') >= 120 then
    return pg_catalog.jsonb_build_object('error', 'too_many');
  end if;

  if v_ticket.id is not null then
    v_resumed := true;
    update public.postcard_tickets set token_digest = p_token_digest, channel = p_channel, hold_until = v_hold
      where id = v_ticket.id returning * into v_ticket;
  elsif p_pass_id is not null and v_pass.print_limit is not null
      and v_pass.used_prints + v_pass.reserved_prints >= v_pass.print_limit then
    -- Every right is used or held: show the customer the card that is still waiting, if there is one.
    select * into v_ticket from public.postcard_tickets
      where pass_id = p_pass_id and status in ('queued', 'printing', 'check') order by sent_at limit 1;
    if not found then return pg_catalog.jsonb_build_object('error', 'quota_exhausted'); end if;
    return app_private.postcard_json(v_ticket) || '{"waiting": true}'::jsonb;
  else
    insert into public.postcard_tickets (kiosk_id, pass_id, ticket_no, channel, token_digest, card_id, frame, hold_until)
    values (p_kiosk_id, p_pass_id,
      (select coalesce(max(ticket_no), 100) + 1 from public.postcard_tickets where kiosk_id = p_kiosk_id
        and (created_at at time zone 'Asia/Bangkok')::date = (now() at time zone 'Asia/Bangkok')::date),
      p_channel, p_token_digest, p_card_id, p_frame, v_hold) returning * into v_ticket;
    if p_pass_id is not null then
      update public.redeem_print_passes set reserved_prints = reserved_prints + 1 where id = p_pass_id;
    end if;
  end if;
  if p_channel = 'phone' and p_pass_id is not null then
    perform public.pause_kiosk_print_pass(p_kiosk_id, p_pass_id, p_session_token);
  end if;
  return app_private.postcard_json(v_ticket) || pg_catalog.jsonb_build_object('resumed', v_resumed);
end;
$$;

-- The link holder (phone, or the booth page) reads the card; reading keeps an unfinished card alive.
create function public.postcard_view(p_token_digest text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ticket public.postcard_tickets%rowtype;
begin
  select * into v_ticket from public.postcard_tickets where token_digest = p_token_digest;
  if not found then return pg_catalog.jsonb_build_object('error', 'link_invalid'); end if;
  perform app_private.postcard_lock(v_ticket.kiosk_id);
  perform app_private.postcard_tidy(v_ticket.kiosk_id);
  update public.postcard_tickets set hold_until = greatest(hold_until, clock_timestamp()
      + case when channel = 'phone' then interval '30 minutes' else interval '10 minutes' end)
    where token_digest = p_token_digest and status = 'open';
  select * into v_ticket from public.postcard_tickets where token_digest = p_token_digest;
  if not found then return pg_catalog.jsonb_build_object('error', 'link_invalid'); end if;
  return app_private.postcard_json(v_ticket);
end;
$$;

-- Saves part of an unfinished card. 'drop' = files this change replaced.
create function public.postcard_save(p_token_digest text, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_view jsonb := public.postcard_view(p_token_digest);
  v_old public.postcard_tickets%rowtype;
  v_new public.postcard_tickets%rowtype;
begin
  if v_view ? 'error' then return v_view; end if;
  if v_view ->> 'status' <> 'open' then return v_view || '{"error": "closed"}'::jsonb; end if;
  select * into v_old from public.postcard_tickets where token_digest = p_token_digest for update;
  update public.postcard_tickets set
    draft = draft || coalesce(p_patch -> 'draft', '{}'::jsonb),
    frame = coalesce(p_patch ->> 'frame', frame),
    keep = coalesce((p_patch ->> 'keep')::boolean, keep),
    photo_name = case when p_patch ? 'photo' then p_patch ->> 'photo' else photo_name end,
    clip_name = case when p_patch ? 'clip' then p_patch ->> 'clip' else clip_name end,
    clip_type = case when p_patch ? 'clip' then p_patch ->> 'clipType' else clip_type end
    where id = v_old.id returning * into v_new;
  return app_private.postcard_json(v_new) || pg_catalog.jsonb_build_object('drop', pg_catalog.to_jsonb(array_remove(array[
    case when v_new.photo_name is distinct from v_old.photo_name then v_old.photo_name end,
    case when v_new.clip_name is distinct from v_old.clip_name then v_old.clip_name end], null)));
end;
$$;

-- Send to the printer queue. Sending again changes nothing.
create function public.postcard_send(p_token_digest text, p_print_name text, p_sha256 text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_view jsonb := public.postcard_view(p_token_digest); v_ticket public.postcard_tickets%rowtype;
begin
  if v_view ? 'error' or v_view ->> 'status' <> 'open' then return v_view; end if;
  if v_view ->> 'photo' is null then return v_view || '{"error": "no_photo"}'::jsonb; end if;
  update public.postcard_tickets set status = 'queued', print_name = p_print_name, print_sha256 = p_sha256,
    sent_at = clock_timestamp() where token_digest = p_token_digest and status = 'open' returning * into v_ticket;
  return app_private.postcard_json(v_ticket) || '{"accepted": true}'::jsonb;
end;
$$;

-- The booth takes the next card (or one named card). One card at a time per booth.
create function public.postcard_next(p_kiosk_id uuid, p_ticket_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ticket public.postcard_tickets%rowtype;
begin
  perform app_private.postcard_lock(p_kiosk_id);
  perform app_private.postcard_tidy(p_kiosk_id);
  if exists (select 1 from public.postcard_tickets where kiosk_id = p_kiosk_id and status = 'printing') then
    return '{"job": null, "busy": true}'::jsonb;
  end if;
  update public.postcard_tickets set status = 'printing', job_id = gen_random_uuid(), attempts = attempts + 1,
    lease_until = clock_timestamp() + interval '3 minutes'
  where id = (select id from public.postcard_tickets where kiosk_id = p_kiosk_id and status = 'queued'
      and (p_ticket_id is null or id = p_ticket_id)
    order by (not reprint), (channel = 'phone'), sent_at, id limit 1)
  returning * into v_ticket;
  if v_ticket.id is null then return '{"job": null}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('job', pg_catalog.jsonb_build_object('ticketId', v_ticket.id, 'jobId', v_ticket.job_id,
    'no', v_ticket.ticket_no, 'channel', v_ticket.channel, 'print', v_ticket.print_name, 'sha256', v_ticket.print_sha256));
end;
$$;

-- Booth's report. 'printing' = still working (keeps the lease). Only the job that was handed out may report.
create function public.postcard_report(p_kiosk_id uuid, p_ticket_id uuid, p_job_id uuid, p_result text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ticket public.postcard_tickets%rowtype;
begin
  perform app_private.postcard_lock(p_kiosk_id);
  select * into v_ticket from public.postcard_tickets where id = p_ticket_id and kiosk_id = p_kiosk_id for update;
  if not found or v_ticket.job_id is distinct from p_job_id then return '{"error": "job_not_found"}'::jsonb; end if;
  if v_ticket.status in ('printing', 'check') then
    if p_result = 'printed' then
      update public.postcard_tickets set status = 'printed', printed_at = clock_timestamp(), lease_until = null,
        keep_until = now() + case when keep then interval '1 year' else interval '1 hour' end where id = p_ticket_id;
      if not v_ticket.reprint then perform app_private.postcard_settle(v_ticket.pass_id, true); end if;
    elsif p_result = 'retry' then          -- proven: nothing reached the printer
      update public.postcard_tickets set status = 'queued', job_id = null, lease_until = null where id = p_ticket_id;
    elsif p_result = 'unsure' then
      update public.postcard_tickets set status = 'check', lease_until = null where id = p_ticket_id;
    elsif p_result = 'printing' and v_ticket.status = 'printing' then
      update public.postcard_tickets set lease_until = clock_timestamp() + interval '3 minutes' where id = p_ticket_id;
    end if;
  end if;
  select * into v_ticket from public.postcard_tickets where id = p_ticket_id;
  return app_private.postcard_json(v_ticket);
end;
$$;

-- Staff decision (admin PIN), or the booth page dropping its own unfinished card ('leave').
create function public.postcard_decide(p_kiosk_id uuid, p_ticket_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ticket public.postcard_tickets%rowtype;
begin
  perform app_private.postcard_lock(p_kiosk_id);
  perform app_private.postcard_tidy(p_kiosk_id);
  select * into v_ticket from public.postcard_tickets where id = p_ticket_id and kiosk_id = p_kiosk_id for update;
  if not found then return '{"error": "not_found"}'::jsonb; end if;
  if p_action = 'came_out' and v_ticket.status = 'check' then
    update public.postcard_tickets set status = 'printed', printed_at = clock_timestamp(),
      keep_until = now() + case when keep then interval '1 year' else interval '1 hour' end where id = p_ticket_id;
    if not v_ticket.reprint then perform app_private.postcard_settle(v_ticket.pass_id, true); end if;
  elsif p_action = 'reprint' and v_ticket.status = 'check' then
    update public.postcard_tickets set status = 'queued', job_id = null where id = p_ticket_id;
  elsif p_action = 'reprint' and v_ticket.status = 'printed' then
    -- Counted as printed, but no good card came out. keep_until = null: files stay until the replacement is done.
    if v_ticket.purged_at is not null or v_ticket.print_name is null or v_ticket.keep_until <= now()
       or v_ticket.printed_at <= now() - interval '1 hour' then
      return '{"error": "too_late"}'::jsonb;
    end if;
    update public.postcard_tickets set status = 'queued', job_id = null, reprint = true, reprints = reprints + 1,
      keep_until = null where id = p_ticket_id;
  elsif p_action = 'cancel' and v_ticket.reprint and v_ticket.status in ('queued', 'check') then
    update public.postcard_tickets set status = 'printed', job_id = null, reprints = greatest(reprints - 1, 0),
      keep_until = printed_at + case when keep then interval '1 year' else interval '1 hour' end where id = p_ticket_id;
  elsif (p_action = 'cancel' and v_ticket.status in ('queued', 'check'))
     or (p_action = 'leave' and v_ticket.status = 'open' and v_ticket.channel = 'booth') then
    update public.postcard_tickets set status = 'cancelled', keep_until = now() + interval '1 hour' where id = p_ticket_id;
    perform app_private.postcard_settle(v_ticket.pass_id, false);
  else
    return app_private.postcard_json(v_ticket) || '{"error": "not_possible"}'::jsonb;
  end if;
  select * into v_ticket from public.postcard_tickets where id = p_ticket_id;
  return app_private.postcard_json(v_ticket);
end;
$$;

create function public.postcard_board(p_kiosk_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.postcard_lock(p_kiosk_id);
  perform app_private.postcard_tidy(p_kiosk_id);
  return pg_catalog.jsonb_build_object(
    'tickets', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('ticketId', t.id, 'no', t.ticket_no,
        'channel', t.channel, 'status', t.status, 'sentAt', t.sent_at, 'reprint', t.reprint) order by (not t.reprint), (t.channel = 'phone'), t.sent_at, t.created_at)
      from public.postcard_tickets t where t.kiosk_id = p_kiosk_id and t.status in ('open', 'queued', 'printing', 'check')), '[]'::jsonb),
    'printedToday', (select count(*) from public.postcard_tickets t where t.kiosk_id = p_kiosk_id and t.printed_at is not null
      and (t.printed_at at time zone 'Asia/Bangkok')::date = (now() at time zone 'Asia/Bangkok')::date));
end;
$$;

-- Cards printed in the last hour whose picture is still kept: staff can order a replacement.
create function public.postcard_history(p_kiosk_id uuid) returns jsonb
language sql security definer stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('cards', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('ticketId', c.id,
      'no', c.ticket_no, 'channel', c.channel, 'printedAt', c.printed_at, 'reprints', c.reprints, 'print', c.print_name)
      order by c.printed_at desc), '[]'::jsonb))
  from (select * from public.postcard_tickets t where t.kiosk_id = p_kiosk_id and t.status = 'printed'
    and t.printed_at > now() - interval '1 hour' and t.keep_until > now() and t.purged_at is null
    and t.print_name is not null order by t.printed_at desc limit 100) c;
$$;

-- What the QR on a card opens. Only cards whose owner agreed to keep the files.
create function public.postcard_card(p_card_id text) returns jsonb
language sql security definer stable set search_path = '' as $$
  select coalesce((select pg_catalog.jsonb_build_object('photo', photo_name, 'clip', clip_name, 'clipType', clip_type,
      'date', coalesce(printed_at, sent_at), 'keepUntil', coalesce(keep_until, now() + interval '1 year'))
    from public.postcard_tickets where card_id = p_card_id and keep and purged_at is null
      and status in ('queued', 'printing', 'check', 'printed') and (keep_until is null or keep_until > now())),
    '{"error": "not_found"}'::jsonb);
$$;

-- Files whose time is over: everything 1 hour after printing (or after the card was dropped). Customers who agreed to
-- keep their files lose only the print picture then; photo and clip stay 1 year for the QR on the card.
-- The edge function removes them, then confirms with postcard_purged.
create function public.postcard_due() returns table (id uuid, names text[])
language sql security definer stable set search_path = '' as $$
  select t.id, array_remove(array[t.photo_name, t.clip_name, t.print_name], null)
  from (select * from public.postcard_tickets where purged_at is null and keep_until < now() order by keep_until limit 100) t
  union all
  (select t.id, array[t.print_name] from public.postcard_tickets t where t.status = 'printed' and t.print_name is not null
    and t.printed_at <= now() - interval '1 hour' and t.keep_until >= now() order by t.printed_at limit 100);
$$;
create function public.postcard_purged(p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  update public.postcard_tickets set purged_at = now(), photo_name = null, clip_name = null, print_name = null,
    draft = '{}'::jsonb where id = any(p_ids) and keep_until < now();
  update public.postcard_tickets set print_name = null where id = any(p_ids) and status = 'printed'
    and printed_at <= now() - interval '1 hour';
$$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'app_private') and p.proname like 'postcard\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to service_role', f.sig); end if;
  end loop;
end;
$$;

-- Every 5 minutes, also when the booth is off. The call can only remove files whose time is already over.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'postcard-clean') then perform cron.unschedule('postcard-clean'); end if;
end $$;
select cron.schedule('postcard-clean', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://zualrdvvlcoexqrbedhl.supabase.co/functions/v1/postcard',
    headers := '{"content-type": "application/json", "x-card-op": "clean"}'::jsonb,
    body := '{}'::jsonb);
$job$);

commit;
