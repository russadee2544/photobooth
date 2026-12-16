-- Phone prints: the QR now sits on the sticker page from the start, so the kiosk needs to know when the
-- customer has opened it on their phone (it then offers to go back to the welcome screen).
begin;
alter table public.phone_prints add column if not exists opened_at timestamptz;
commit;
