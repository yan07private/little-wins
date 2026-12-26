create extension if not exists pgcrypto with schema extensions;

create table public.diaries (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.diary_members (
  diary_id uuid not null references public.diaries(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (diary_id, user_id)
);

create table public.diary_invites (
  id uuid primary key default gen_random_uuid(),
  diary_id uuid not null references public.diaries(id) on delete cascade,
  token_hash text not null unique,
  created_by uuid not null references auth.users(id),
  used_by uuid references auth.users(id),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.wins (
  id text primary key,
  diary_id uuid not null references public.diaries(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null,
  updated_at timestamptz not null default now(),
  kind text not null check (kind in ('note', 'screenshot')),
  text text not null default '',
  image_path text,
  width integer,
  height integer,
  photos jsonb not null default '[]'::jsonb,
  decorations jsonb not null default '{"frame":"none","frameColor":"white","stickers":[]}'::jsonb,
  constraint wins_photos_limit check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 4),
  constraint wins_decorations_valid check (
    coalesce(jsonb_typeof(decorations) = 'object', false)
    and coalesce(decorations->>'frame' in ('none', 'flowers', 'hearts', 'stars', 'lace'), false)
    and coalesce(decorations->>'frameColor' in ('white', 'black', 'pink', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'), false)
    and coalesce(jsonb_typeof(decorations->'stickers') = 'array', false)
  ),
  check ((width is null and height is null) or (width > 0 and height > 0))
);

create index wins_diary_created_at on public.wins(diary_id, created_at);

create or replace function public.is_diary_member(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.diary_members as member
    where member.diary_id = target
      and member.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_diary_member(uuid) from public, anon;
grant execute on function public.is_diary_member(uuid) to authenticated;

create or replace function public.create_shared_diary(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_diary_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión para crear un diario.';
  end if;
  if exists (select 1 from public.diary_members where user_id = auth.uid()) then
    raise exception 'Esta cuenta ya pertenece a un diario compartido.';
  end if;

  insert into public.diaries (name, created_by)
  values (left(coalesce(nullif(trim(p_name), ''), 'Diario compartido'), 80), auth.uid())
  returning id into new_diary_id;

  insert into public.diary_members (diary_id, user_id)
  values (new_diary_id, auth.uid());

  return new_diary_id;
end;
$$;

create or replace function public.create_diary_invite(p_diary_id uuid, p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_diary_member(p_diary_id) then
    raise exception 'No tienes acceso a este diario.';
  end if;
  if (select count(*) from public.diary_members where diary_id = p_diary_id) >= 2 then
    raise exception 'El diario ya tiene sus dos integrantes.';
  end if;
  if p_code is null or p_code !~ '^[A-Za-z0-9_-]{32,}$' then
    raise exception 'El código de invitación no es válido.';
  end if;

  delete from public.diary_invites
  where diary_id = p_diary_id and used_by is null;

  insert into public.diary_invites (diary_id, token_hash, created_by, expires_at)
  values (
    p_diary_id,
    encode(extensions.digest(convert_to(p_code, 'UTF8'), 'sha256'), 'hex'),
    auth.uid(),
    now() + interval '7 days'
  );
end;
$$;

create or replace function public.join_shared_diary(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite public.diary_invites%rowtype;
  member_total integer;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión para aceptar una invitación.';
  end if;
  if exists (select 1 from public.diary_members where user_id = auth.uid()) then
    raise exception 'Esta cuenta ya pertenece a un diario compartido.';
  end if;

  select * into invite
  from public.diary_invites
  where token_hash = encode(extensions.digest(convert_to(p_code, 'UTF8'), 'sha256'), 'hex')
    and used_by is null
    and expires_at > now()
  for update;

  if invite.id is null then
    raise exception 'El código no existe, ya se usó o venció.';
  end if;

  perform 1 from public.diaries where id = invite.diary_id for update;
  select count(*) into member_total from public.diary_members where diary_id = invite.diary_id;
  if member_total >= 2 then
    raise exception 'El diario ya tiene sus dos integrantes.';
  end if;

  insert into public.diary_members (diary_id, user_id)
  values (invite.diary_id, auth.uid());

  update public.diary_invites
  set used_by = auth.uid()
  where id = invite.id;

  return invite.diary_id;
end;
$$;

revoke all on function public.create_shared_diary(text) from public, anon;
revoke all on function public.create_diary_invite(uuid, text) from public, anon;
revoke all on function public.join_shared_diary(text) from public, anon;
grant execute on function public.create_shared_diary(text) to authenticated;
grant execute on function public.create_diary_invite(uuid, text) to authenticated;
grant execute on function public.join_shared_diary(text) to authenticated;

alter table public.diaries enable row level security;
alter table public.diary_members enable row level security;
alter table public.diary_invites enable row level security;
alter table public.wins enable row level security;

create policy "diary members can read their diary"
on public.diaries for select to authenticated
using (public.is_diary_member(id));

create policy "members can see the other member"
on public.diary_members for select to authenticated
using (public.is_diary_member(diary_id));

create policy "diary members can manage shared wins"
on public.wins for all to authenticated
using (public.is_diary_member(diary_id))
with check (public.is_diary_member(diary_id));

grant usage on schema public to authenticated;
grant select on public.diaries, public.diary_members to authenticated;
grant select, insert, update, delete on public.wins to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('little-wins-images', 'little-wins-images', false, 15728640, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "members can read shared diary images"
on storage.objects for select to authenticated
using (
  bucket_id = 'little-wins-images'
  and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.is_diary_member(((storage.foldername(name))[1])::uuid)
    else false
  end
);

create policy "members can upload shared diary images"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'little-wins-images'
  and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.is_diary_member(((storage.foldername(name))[1])::uuid)
    else false
  end
);

create policy "members can delete shared diary images"
on storage.objects for delete to authenticated
using (
  bucket_id = 'little-wins-images'
  and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.is_diary_member(((storage.foldername(name))[1])::uuid)
    else false
  end
);

do $$
begin
  alter publication supabase_realtime add table public.wins;
exception
  when duplicate_object then null;
end;
$$;
