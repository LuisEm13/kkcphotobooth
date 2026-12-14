begin;
-- The first seven UUIDs now identify application layouts only. Move edited
-- legacy seeds before releasing their IDs. Existing object paths stay intact.
do $$
declare
  legacy public.frames%rowtype;
  original uuid;
begin
  for legacy in select * from public.frames where id between
    '00000000-0000-4000-8000-000000000000' and '00000000-0000-4000-8000-000000000006'
    for update
  loop
    original := legacy.id;
    if legacy.storage_path is not null or legacy.thumbnail_path is not null
      or legacy.decoration ? 'version' or legacy.updated_at <> legacy.created_at then
      update public.frames set storage_path=null, thumbnail_path=null, is_default=false where id=original;
      legacy.id := gen_random_uuid();
      insert into public.frames select (legacy).*;
      update public.photos set frame_id=legacy.id where frame_id=original;
      update public.photo_sessions set frame_id=legacy.id where frame_id=original;
      update public.settings set default_frame_id=legacy.id where default_frame_id=original;
      update public.settings set additional_settings=jsonb_set(additional_settings,'{frame}',to_jsonb(legacy.id))
        where additional_settings->>'frame'=original::text;
    end if;
    -- Unedited seeds have no Storage objects. Existing photos keep frame_name.
    delete from public.frames where id=original;
  end loop;
end $$;

alter table public.frames drop constraint if exists kkc_custom_frames_only;
alter table public.frames add constraint kkc_custom_frames_only check (
  id not between '00000000-0000-4000-8000-000000000000' and '00000000-0000-4000-8000-000000000006'
);
commit;
