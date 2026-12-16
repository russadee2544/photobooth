-- Phone prints: on a sticker frame the customer can carry the picture to their phone (QR, 30 minutes),
-- add stickers and their own words there, and send it back to the same kiosk, which prints it (one free
-- print) when it is idle. Only the phone-print edge function touches this table.
begin;

create table public.phone_prints (
  id uuid primary key default gen_random_uuid(),
  token_digest text not null unique check (token_digest ~ '^[0-9a-f]{64}$'),
  kiosk_id uuid not null references public.kiosks(id) on delete cascade,
  template_id text check (char_length(template_id) <= 120),
  status text not null default 'open' check (status in ('open', 'queued', 'printing', 'printed', 'failed')),
  base_name text,
  decor jsonb not null default '{}'::jsonb,
  print_name text,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  submitted_at timestamptz,
  claimed_at timestamptz,
  printed_at timestamptz,
  created_at timestamptz not null default now()
);
create index phone_prints_queue_idx on public.phone_prints(kiosk_id, status, submitted_at);
create index phone_prints_expires_idx on public.phone_prints(expires_at);
alter table public.phone_prints enable row level security;
alter table public.phone_prints force row level security;
revoke all on table public.phone_prints from public, anon, authenticated;

commit;
