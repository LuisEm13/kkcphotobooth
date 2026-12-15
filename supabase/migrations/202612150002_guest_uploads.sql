begin;

-- Only the Edge service can reserve a slot. Group IDs appear in signed
-- paths, so a separate random per-session proof binds sibling uploads.
alter table public.photo_sessions add column if not exists guest_digest text;
alter table public.photo_uploads add column if not exists slot_index integer;

create or replace function public.kkc_reserve_guest_photo(
  pid uuid, group_id_in uuid, frame uuid, count_shots integer, taken timestamptz,
  digest_in text, amount_in integer, session_digest text, slot_in integer,
  legacy_digest text default null
) returns text language plpgsql security invoker set search_path='' as $$
declare
  owner_digest text;
  result text;
begin
  if session_digest is null or session_digest !~ '^[a-f0-9]{64}$'
    or slot_in is null or slot_in not between -1 and 15 then return 'conflict'; end if;
  perform pg_advisory_xact_lock(492871223);
  if exists(select 1 from public.photo_uploads where id=pid and deleted) then return 'deleted'; end if;
  select guest_digest into owner_digest from public.photo_sessions where id=group_id_in for update;
  if found then
    if owner_digest is not null and owner_digest<>session_digest then return 'conflict'; end if;
    -- A browser upgrading mid-session must prove possession of an earlier
    -- completed sibling's token or the original outstanding reservation.
    if owner_digest is null
      and not exists(select 1 from public.photos where session_id=group_id_in and download_token_hash=legacy_digest)
      and not exists(select 1 from public.photo_uploads where group_id=group_id_in and id=pid and digest=digest_in)
      then return 'conflict'; end if;
  end if;
  if exists(select 1 from public.photos where id<>pid and
      (download_token_hash=digest_in or (session_id=group_id_in and coalesce(capture_index,-1)=slot_in)))
    or exists(select 1 from public.photo_uploads where not deleted and
      ((id<>pid and (digest=digest_in or (group_id=group_id_in and slot_index=slot_in)))
       or (id=pid and slot_index<>slot_in))) then return 'conflict'; end if;

  result := public.kkc_reserve_photo(pid,group_id_in,frame,count_shots,taken,digest_in,amount_in);
  if result='reserved' then
    update public.photo_sessions set guest_digest=session_digest where id=group_id_in and guest_digest is null;
    update public.photo_uploads set slot_index=slot_in where id=pid;
  end if;
  return result;
end $$;
revoke all on function public.kkc_reserve_guest_photo(uuid,uuid,uuid,integer,timestamptz,text,integer,text,integer,text)
  from public, anon, authenticated;
grant execute on function public.kkc_reserve_guest_photo(uuid,uuid,uuid,integer,timestamptz,text,integer,text,integer,text)
  to service_role;
create index if not exists kkc_open_upload_slots on public.photo_uploads(group_id,slot_index) where not deleted;

commit;
