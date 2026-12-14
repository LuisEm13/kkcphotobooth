begin;

-- An administrator session is independent of any station credential.
create table if not exists public.admin_sessions (
  token_hash text primary key check(token_hash ~ '^[0-9a-f]{64}$'),
  last_active timestamptz not null default now()
);
create index if not exists kkc_admin_expiry on public.admin_sessions(last_active);
grant update on public.booth_admin to service_role;

-- Serialize issuance with password rotation, including concurrent unlocks.
create or replace function public.kkc_start_admin(expected text, session_hash text)
returns boolean language plpgsql set search_path='' as $$
begin
  perform 1 from public.booth_admin where id=1 and digest=expected for update;
  if not found then return false; end if;
  delete from public.admin_sessions where last_active<=now()-interval '15 minutes';
  insert into public.admin_sessions(token_hash) values(session_hash);
  return true;
end $$;

create or replace function public.kkc_change_password(expected text, new_salt text, new_digest text, session_hash text)
returns boolean language plpgsql set search_path='' as $$
begin
  perform 1 from public.booth_admin where id=1 and digest=expected for update;
  if not found then return false; end if;
  perform 1 from public.admin_sessions where token_hash=session_hash
    and last_active>now()-interval '15 minutes' for update;
  if not found then return false; end if;
  update public.booth_admin set salt=new_salt,digest=new_digest where id=1;
  delete from public.admin_sessions;
  update public.trusted_devices set admin_hash=null, admin_until=null where admin_hash is not null;
  return true;
end $$;

-- Only return fresh settings and expiring artwork URLs after a real change.
create table if not exists public.booth_revision (
  id integer primary key check(id=1), version uuid not null default gen_random_uuid()
);
insert into public.booth_revision(id) values(1) on conflict do nothing;
create or replace function public.kkc_bump_config() returns trigger language plpgsql set search_path='' as $$
begin
  update public.booth_revision set version=gen_random_uuid() where id=1;
  return null;
end $$;
drop trigger if exists kkc_settings_revision on public.settings;
create trigger kkc_settings_revision after insert or update or delete on public.settings
  for each statement execute function public.kkc_bump_config();
drop trigger if exists kkc_frame_revision on public.frames;
create trigger kkc_frame_revision after insert or update or delete on public.frames
  for each statement execute function public.kkc_bump_config();

-- Legacy rows without positive evidence stay unclassified in All Photos.
alter table public.photos drop constraint if exists photos_session_id_key;
alter table public.photos
  add column if not exists photo_type text check(photo_type in ('raw','framed')),
  add column if not exists source_frame_id uuid;
update public.photos set photo_type=case when is_original then 'raw' else 'framed' end
  where photo_type is null and (is_original or (capture_group=id and capture_index is null and storage_path=id::text||'/final.jpg'));
update public.photos set source_frame_id=frame_id where source_frame_id is null and frame_id is not null;
-- Some sessions only uploaded originals. Preserve every legacy session and path.
insert into public.photo_sessions(id,session_code,photo_count,status,created_at,completed_at)
  select capture_group,capture_group::text,max(coalesce(capture_index,0))+1,'completed',min(created_at),now()
  from public.photos where capture_group is not null group by capture_group on conflict do nothing;
update public.photos p set session_id=capture_group where capture_group is not null and session_id<>capture_group
  and exists(select 1 from public.photo_sessions s where s.id=p.capture_group);
create index if not exists kkc_session_photos on public.photos(session_id, capture_index);
create index if not exists kkc_photo_type on public.photos(photo_type,created_at desc);

-- Keep per-file leases separate from the shared session. A deleted ID is
-- retained as a tombstone so a delayed offline retry cannot resurrect it.
create table if not exists public.photo_uploads (
  id uuid primary key, group_id uuid not null, digest text not null,
  amount integer not null check(amount between 0 and 25000000),
  lease_until timestamptz, deleted boolean not null default false
);

create or replace function public.kkc_reserve_photo(
  pid uuid, group_id_in uuid, frame uuid, count_shots integer, taken timestamptz, digest_in text, amount_in integer
) returns text language plpgsql set search_path='' as $$
declare
  prior public.photo_uploads%rowtype;
  budget bigint;
  used_bytes bigint;
begin
  if digest_in is null or digest_in !~ '^[a-f0-9]{64}$' or amount_in not between 1 and 25000000 then
    raise exception 'Invalid upload reservation';
  end if;
  perform pg_advisory_xact_lock(492871223);
  select * into prior from public.photo_uploads where id=pid for update;
  if found then
    if prior.deleted then return 'deleted'; end if;
    if prior.digest<>digest_in or prior.group_id<>group_id_in or prior.amount<>amount_in then return 'conflict'; end if;
    if prior.lease_until>now() then return 'busy'; end if;
  end if;
  if exists(select 1 from public.photos where id=pid) then return 'completed'; end if;
  select coalesce((additional_settings->>'limit')::bigint,1000)*1000000-asset_bytes
    into budget from public.settings where id=1;
  select coalesce((select sum(file_size + thumbnail_size + capture_bytes) from public.photos),0)
       + coalesce((select sum(file_size) from public.frames),0)
       + coalesce((select sum(amount) from public.photo_uploads where id<>pid),0)
       + coalesce((select sum(reserved_bytes) from public.photo_sessions where status='pending' and id<>pid),0)
    into used_bytes;
  if used_bytes+amount_in>coalesce(budget,1000000000) then return 'full'; end if;
  insert into public.photo_sessions(id,frame_id,session_code,photo_count,status,created_at)
    values(group_id_in,frame,group_id_in::text,count_shots,'pending',taken)
    on conflict(id) do update set photo_count=greatest(public.photo_sessions.photo_count,excluded.photo_count);
  insert into public.photo_uploads(id,group_id,digest,amount,lease_until)
    values(pid,group_id_in,digest_in,amount_in,now()+interval '90 seconds')
    on conflict(id) do update set lease_until=excluded.lease_until;
  return 'reserved';
end $$;

create or replace function public.kkc_complete() returns trigger language plpgsql set search_path='' as $$
begin
  if new.photo_type is not null then
    delete from public.photo_uploads where id=new.id and not deleted and group_id=new.session_id
      and digest=new.download_token_hash and amount=new.file_size+new.thumbnail_size+new.capture_bytes;
    if not found then raise exception 'Invalid photo reservation'; end if;
    update public.photo_sessions set status='completed', completed_at=now(),reserved_bytes=0,lease_until=null,upload_hash=null
      where id=new.session_id;
  else
    -- Compatibility with a pending upload started by the previous function.
    update public.photo_sessions set status='completed', completed_at=now(), reserved_bytes=0, lease_until=null, upload_hash=null
      where id=new.session_id and id=new.id and status='pending' and upload_hash=new.download_token_hash
        and reserved_bytes=new.file_size+new.thumbnail_size+new.capture_bytes;
    if not found then raise exception 'Invalid photo reservation'; end if;
  end if;
  return new;
end $$;

create or replace function public.kkc_deleted_photo() returns trigger language plpgsql set search_path='' as $$
begin
  insert into public.photo_uploads(id,group_id,digest,amount,deleted) values(old.id,old.session_id,'',0,true)
    on conflict(id) do update set deleted=true,amount=0;
  return old;
end $$;
drop trigger if exists kkc_deleted_photo on public.photos;
create trigger kkc_deleted_photo after delete on public.photos for each row execute function public.kkc_deleted_photo();

do $$
declare tab text;
begin
 foreach tab in array array['admin_sessions','booth_revision','photo_uploads'] loop
   execute format('alter table public.%I enable row level security',tab);
   execute format('revoke all on table public.%I from anon,authenticated,public',tab);
   execute format('grant select,insert,update,delete on table public.%I to service_role',tab);
 end loop;
end $$;
revoke execute on function public.kkc_start_admin(text,text),public.kkc_change_password(text,text,text,text),
 public.kkc_bump_config(),public.kkc_reserve_photo(uuid,uuid,uuid,integer,timestamptz,text,integer),public.kkc_deleted_photo()
 from public,anon,authenticated;
grant execute on function public.kkc_start_admin(text,text),public.kkc_change_password(text,text,text,text),
 public.kkc_bump_config(),public.kkc_reserve_photo(uuid,uuid,uuid,integer,timestamptz,text,integer),public.kkc_deleted_photo()
 to service_role;
commit;
