-- EventPass Supabase schema
-- Run this file once in Supabase Dashboard > SQL Editor > New query.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  phone text not null default '',
  organization text not null default '',
  role text not null default 'attendee' check (role in ('attendee', 'organizer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.events (
  event_id text primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  date text not null,
  venue text not null,
  capacity integer not null check (capacity > 0),
  issued_count integer not null default 0 check (issued_count >= 0),
  checked_in_count integer not null default 0 check (checked_in_count >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.passes (
  pass_id text primary key,
  event_id text not null references public.events (event_id) on delete cascade,
  attendee_id uuid references public.profiles (id) on delete set null,
  attendee_name text not null,
  contact text not null default '',
  code text not null unique,
  signature text not null,
  status text not null default 'Valid' check (status in ('Valid', 'Used', 'Revoked')),
  issued_at timestamptz not null default now(),
  used_at timestamptz
);

create unique index if not exists passes_one_active_per_attendee_event
  on public.passes (event_id, attendee_id)
  where attendee_id is not null and status in ('Valid', 'Used');

create table if not exists public.scan_records (
  scan_id text primary key,
  pass_id text not null default '',
  event_id text not null references public.events (event_id) on delete cascade,
  raw_code text not null default '',
  result text not null check (result in ('Valid', 'Already used', 'Invalid')),
  reason text not null default '',
  scanned_at timestamptz not null default now(),
  scanner_id uuid not null references public.profiles (id) on delete cascade
);

create index if not exists events_owner_id_idx on public.events (owner_id);
create index if not exists passes_event_id_idx on public.passes (event_id);
create index if not exists passes_attendee_id_idx on public.passes (attendee_id);
create index if not exists scan_records_event_scanned_at_idx on public.scan_records (event_id, scanned_at desc);

create or replace function public.eventpass_create_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.email, ''),
    case when new.raw_user_meta_data ->> 'role' = 'organizer' then 'organizer' else 'attendee' end
  );
  return new;
end;
$$;

drop trigger if exists on_eventpass_user_created on auth.users;
create trigger on_eventpass_user_created
  after insert on auth.users
  for each row execute procedure public.eventpass_create_profile();

-- Also create profiles for accounts that existed before this schema was installed.
insert into public.profiles (id, full_name, email, role)
select
  u.id,
  coalesce(u.raw_user_meta_data ->> 'full_name', ''),
  coalesce(u.email, ''),
  case when u.raw_user_meta_data ->> 'role' = 'organizer' then 'organizer' else 'attendee' end
from auth.users u
on conflict (id) do nothing;

alter table public.profiles enable row level security;
alter table public.events enable row level security;
alter table public.passes enable row level security;
alter table public.scan_records enable row level security;

drop policy if exists "Users can read public event listings" on public.events;
create policy "Users can read public event listings"
  on public.events for select to anon, authenticated using (true);

drop policy if exists "Users can create their own events" on public.events;
create policy "Users can create their own events"
  on public.events for insert to authenticated with check (owner_id = (select auth.uid()));

drop policy if exists "Owners can edit their events" on public.events;
create policy "Owners can edit their events"
  on public.events for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "Owners can delete their events" on public.events;
create policy "Owners can delete their events"
  on public.events for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "Users can read their profile" on public.profiles;
create policy "Users can read their profile"
  on public.profiles for select to authenticated using (id = (select auth.uid()));

drop policy if exists "Users can update their profile" on public.profiles;
create policy "Users can update their profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "Users can create their own profile" on public.profiles;
create policy "Users can create their own profile"
  on public.profiles for insert to authenticated with check (id = (select auth.uid()));

drop policy if exists "Attendees and event owners can see passes" on public.passes;
create policy "Attendees and event owners can see passes"
  on public.passes for select to authenticated
  using (
    attendee_id = (select auth.uid())
    or exists (
      select 1 from public.events e
      where e.event_id = passes.event_id and e.owner_id = (select auth.uid())
    )
  );

drop policy if exists "Event owners can see scan records" on public.scan_records;
create policy "Event owners can see scan records"
  on public.scan_records for select to authenticated
  using (
    exists (
      select 1 from public.events e
      where e.event_id = scan_records.event_id and e.owner_id = (select auth.uid())
    )
  );

grant select on public.events to anon, authenticated;
grant insert, update, delete on public.events to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.passes to authenticated;
grant select on public.scan_records to authenticated;

create or replace function public.issue_event_pass(
  p_event_id text,
  p_pass_id text,
  p_attendee_name text,
  p_contact text,
  p_code text,
  p_signature text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events%rowtype;
  v_pass public.passes%rowtype;
  v_attendee_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to issue a pass.'; end if;
  select * into v_event from public.events where event_id = p_event_id for update;
  if not found or v_event.owner_id <> auth.uid() then raise exception 'You do not manage this event.'; end if;
  if v_event.issued_count >= v_event.capacity then raise exception 'This event has reached its capacity.'; end if;

  select u.id into v_attendee_id from auth.users u
  where lower(u.email) = lower(coalesce(p_contact, '')) limit 1;

  insert into public.passes (pass_id, event_id, attendee_id, attendee_name, contact, code, signature)
  values (p_pass_id, p_event_id, v_attendee_id, p_attendee_name, coalesce(p_contact, ''), p_code, p_signature)
  returning * into v_pass;
  update public.events set issued_count = issued_count + 1 where event_id = p_event_id;
  return to_jsonb(v_pass);
end;
$$;

create or replace function public.register_event_pass(
  p_event_id text,
  p_pass_id text,
  p_attendee_name text,
  p_contact text,
  p_code text,
  p_signature text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events%rowtype;
  v_pass public.passes%rowtype;
  v_old_pass public.passes%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in before registering.'; end if;
  select * into v_event from public.events where event_id = p_event_id for update;
  if not found then raise exception 'This event could not be found.'; end if;
  select * into v_old_pass from public.passes
    where event_id = p_event_id and attendee_id = auth.uid() and status = 'Revoked'
    order by issued_at desc limit 1 for update;
  if exists (
    select 1 from public.passes p
    where p.event_id = p_event_id and p.attendee_id = auth.uid() and p.status in ('Valid', 'Used')
  ) then raise exception 'You already have a pass for this event.'; end if;
  if v_event.issued_count >= v_event.capacity then raise exception 'This event has reached its capacity.'; end if;

  insert into public.passes (pass_id, event_id, attendee_id, attendee_name, contact, code, signature)
  values (p_pass_id, p_event_id, auth.uid(), p_attendee_name, p_contact, p_code, p_signature)
  returning * into v_pass;
  update public.events set issued_count = issued_count + 1 where event_id = p_event_id;
  return to_jsonb(v_pass);
end;
$$;

create or replace function public.revoke_event_pass(p_pass_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_pass public.passes%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to manage this pass.'; end if;
  update public.passes p set status = 'Revoked'
  where p.pass_id = p_pass_id and p.status = 'Valid'
    and exists (select 1 from public.events e where e.event_id = p.event_id and e.owner_id = auth.uid())
  returning p.* into v_pass;
  if not found then raise exception 'This pass could not be revoked.'; end if;
  return to_jsonb(v_pass);
end;
$$;

create or replace function public.reissue_event_pass(
  p_old_pass_id text,
  p_new_pass_id text,
  p_code text,
  p_signature text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.passes%rowtype;
  v_new public.passes%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to manage this pass.'; end if;
  select p.* into v_old from public.passes p
  join public.events e on e.event_id = p.event_id
  where p.pass_id = p_old_pass_id and p.status in ('Valid', 'Revoked') and e.owner_id = auth.uid()
  for update of p;
  if not found then raise exception 'This pass cannot be reissued.'; end if;
  update public.passes set status = 'Revoked' where pass_id = p_old_pass_id;
  insert into public.passes (pass_id, event_id, attendee_id, attendee_name, contact, code, signature)
  values (p_new_pass_id, v_old.event_id, v_old.attendee_id, v_old.attendee_name, v_old.contact, p_code, p_signature)
  returning * into v_new;
  return to_jsonb(v_new);
end;
$$;

create or replace function public.check_in_event_pass(p_event_id text, p_raw_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pass public.passes%rowtype;
  v_status text;
  v_message text;
  v_reason text;
begin
  if auth.uid() is null then raise exception 'Sign in before scanning passes.'; end if;
  if not exists (
    select 1 from public.events e where e.event_id = p_event_id and e.owner_id = auth.uid()
  ) then raise exception 'You do not manage this event.'; end if;

  select p.* into v_pass from public.passes p
  where p.event_id = p_event_id and p.code = btrim(coalesce(p_raw_code, '')) for update;

  if not found then
    v_status := 'Invalid'; v_message := 'This pass could not be found. Entry denied.'; v_reason := 'Pass not found.';
  elsif v_pass.status = 'Used' then
    v_status := 'Already used'; v_message := 'This pass was already used. Entry denied.'; v_reason := 'Pass was already checked in.';
  elsif v_pass.status = 'Revoked' then
    v_status := 'Invalid'; v_message := 'This pass has been revoked. Entry denied.'; v_reason := 'Pass revoked.';
  elsif v_pass.status <> 'Valid' then
    v_status := 'Invalid'; v_message := 'This pass is not valid. Entry denied.'; v_reason := 'Unknown pass status.';
  else
    update public.passes set status = 'Used', used_at = now()
      where pass_id = v_pass.pass_id returning * into v_pass;
    update public.events set checked_in_count = checked_in_count + 1 where event_id = p_event_id;
    v_status := 'Valid'; v_message := 'Valid pass. Welcome — checked in.'; v_reason := 'Valid pass. Checked in.';
  end if;

  insert into public.scan_records (scan_id, pass_id, event_id, raw_code, result, reason, scanner_id)
  values (
    'SCAN-' || pg_catalog.gen_random_uuid()::text,
    coalesce(v_pass.pass_id, ''), p_event_id, btrim(coalesce(p_raw_code, '')),
    v_status, v_reason, auth.uid()
  );

  return jsonb_build_object(
    'status', v_status,
    'message', v_message,
    'pass', case when v_pass.pass_id is null then null else to_jsonb(v_pass) end
  );
end;
$$;

revoke all on function public.issue_event_pass(text, text, text, text, text, text) from public, anon;
revoke all on function public.register_event_pass(text, text, text, text, text, text) from public, anon;
revoke all on function public.revoke_event_pass(text) from public, anon;
revoke all on function public.reissue_event_pass(text, text, text, text) from public, anon;
revoke all on function public.check_in_event_pass(text, text) from public, anon;
grant execute on function public.issue_event_pass(text, text, text, text, text, text) to authenticated;
grant execute on function public.register_event_pass(text, text, text, text, text, text) to authenticated;
grant execute on function public.revoke_event_pass(text) to authenticated;
grant execute on function public.reissue_event_pass(text, text, text, text) to authenticated;
grant execute on function public.check_in_event_pass(text, text) to authenticated;
