-- Identity-sharing consent for each appointment request.
-- When a resident clicks "Request Appointment" they must tick a box agreeing
-- that THIS psychologist may see their identity for THIS appointment. One row
-- per request; it is never reused for other appointments or other purposes.
-- Run once in the Supabase SQL editor.

create table if not exists public."Appointment_Identity_Consent" (
  consent_id        bigint generated always as identity primary key,
  booking_id        bigint not null references public."Booking"(booking_id) on delete cascade,
  resident_id       bigint not null references public."User"(user_id) on delete cascade,
  psychologist_id   bigint not null references public."Psychologist"(psychologist_id) on delete cascade,
  agreed            boolean not null default true,
  statement         text not null,          -- the exact sentence the resident agreed to
  statement_version text not null default 'appt-identity-1.0',
  consented_at      timestamptz not null default now(),
  unique (booking_id)
);

create index if not exists appointment_identity_consent_resident_idx
  on public."Appointment_Identity_Consent" (resident_id, consented_at desc);

-- Only the server (service role) reads or writes these records.
alter table public."Appointment_Identity_Consent" enable row level security;
