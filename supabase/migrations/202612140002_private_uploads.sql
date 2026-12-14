begin;
-- Reserve bytes before Storage writes. A matching retry reuses the reservation.
alter table public.photo_sessions
  add column if not exists upload_hash text check(upload_hash ~ '^[a-f0-9]{64}$'),
  add column if not exists reserved_bytes bigint not null default 0 check(reserved_bytes between 0 and 25000000),
  add column if not exists lease_until timestamptz;
alter table public.photos
  add column if not exists captures jsonb not null default '[]' check(jsonb_typeof(captures)='array' and jsonb_array_length(captures)<=16),
  add column if not exists capture_bytes integer not null default 0 check(capture_bytes between 0 and 16000000);
alter table public.settings add column if not exists asset_bytes bigint not null default 0 check(asset_bytes between 0 and 24000000);
create index if not exists kkc_pending_sessions on public.photo_sessions(status) where status='pending';
create index if not exists kkc_request_cleanup on public.request_windows(start_at);
create index if not exists kkc_photo_expirations on public.photos(download_expires_at);

create or replace function public.kkc_reserve(
  sid uuid, frame uuid, count_shots integer, taken timestamptz, digest text, amount integer
) returns text language plpgsql set search_path='' as $$
declare
  prior public.photo_sessions%rowtype;
  budget bigint;
  used_bytes bigint;
begin
  if digest is null or digest !~ '^[a-f0-9]{64}$' or amount not between 1 and 25000000 then
    raise exception 'Invalid upload reservation';
  end if;
  perform pg_advisory_xact_lock(492871223);
  select * into prior from public.photo_sessions where id=sid for update;
  if found then
    if prior.status='completed' then return 'completed'; end if;
    if prior.status<>'pending' or (prior.upload_hash is not null and prior.upload_hash<>digest) then return 'conflict'; end if;
    if prior.lease_until>now() then return 'busy'; end if;
  end if;
  select coalesce((additional_settings->>'limit')::bigint,1000)*1000000-asset_bytes
    into budget from public.settings where id=1;
  select coalesce((select sum(file_size + thumbnail_size + capture_bytes) from public.photos),0)
       + coalesce((select sum(file_size) from public.frames),0)
       + coalesce((select sum(reserved_bytes) from public.photo_sessions where status='pending' and id<>sid),0)
  into used_bytes;
  if used_bytes+amount>coalesce(budget,1000000000) then return 'full'; end if;
  insert into public.photo_sessions(id,frame_id,session_code,photo_count,status,created_at,upload_hash,reserved_bytes,lease_until)
    values(sid,frame,sid::text,count_shots,'pending',taken,digest,amount,now()+interval '90 seconds')
    on conflict(id) do update set upload_hash=excluded.upload_hash,reserved_bytes=excluded.reserved_bytes,
    lease_until=excluded.lease_until,photo_count=excluded.photo_count,frame_id=excluded.frame_id;
  return 'reserved';
end $$;

-- Metadata and completion commit together, including recovery after a lost HTTP response.
create or replace function public.kkc_complete() returns trigger language plpgsql set search_path='' as $$
begin
  update public.photo_sessions set status='completed', completed_at=now(), reserved_bytes=0, lease_until=null, upload_hash=null
    where id=new.session_id and id=new.id and status='pending' and upload_hash=new.download_token_hash
      and reserved_bytes=new.file_size+new.thumbnail_size+new.capture_bytes;
  if not found then raise exception 'Invalid photo reservation'; end if;
  return new;
end $$;
drop trigger if exists kkc_photo_complete on public.photos;
create trigger kkc_photo_complete after insert on public.photos for each row execute function public.kkc_complete();
revoke execute on function public.kkc_reserve(uuid,uuid,integer,timestamptz,text,integer),public.kkc_complete() from public,anon,authenticated;
grant execute on function public.kkc_reserve(uuid,uuid,integer,timestamptz,text,integer),public.kkc_complete() to service_role;
commit;
