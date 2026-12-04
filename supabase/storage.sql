-- Supabase Storage for activity attachments, accessed with Firebase ID tokens
-- (Authentication > Sign In / Providers > Third-Party Auth > Firebase must be enabled first).
-- Run once in the Supabase SQL editor. Replace REMPLACER-PAR-ID-PROJET-FIREBASE (2 places).

insert into storage.buckets (id, name, public)
values ('attachments', 'attachments', false)
on conflict (id) do nothing;

-- Team allow-list: one row per person allowed to read/write attachments.
-- Keep it in sync with the users/{uid} documents in Firestore.
create table if not exists public.allowed_users (
  email text primary key,
  can_write boolean not null default true  -- false for "dashboard_only" accounts
);
alter table public.allowed_users enable row level security;  -- no policies: clients can't read it

-- Firebase tokens carry no "role" claim, so Supabase runs these requests as "anon": every policy
-- therefore checks the token itself (issued by OUR Firebase project, for an allow-listed email).
create or replace function public.firebase_member(need_write boolean)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (auth.jwt() ->> 'iss') = 'https://securetoken.google.com/REMPLACER-PAR-ID-PROJET-FIREBASE'
     and (auth.jwt() ->> 'aud') = 'REMPLACER-PAR-ID-PROJET-FIREBASE'
     and exists (
       select 1 from public.allowed_users u
       where lower(u.email) = lower(auth.jwt() ->> 'email')
         and (u.can_write or not need_write)
     );
$$;

create policy "attachments read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'attachments' and public.firebase_member(false));
create policy "attachments insert" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'attachments' and public.firebase_member(true));
create policy "attachments update" on storage.objects for update to anon, authenticated
  using (bucket_id = 'attachments' and public.firebase_member(true));
create policy "attachments delete" on storage.objects for delete to anon, authenticated
  using (bucket_id = 'attachments' and public.firebase_member(true));

-- Example:
-- insert into public.allowed_users (email) values ('prenom.nom@cegepjonquiere.ca');
