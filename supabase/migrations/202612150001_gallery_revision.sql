begin;

-- Separate from the settings/frame revision so captures don't reload artwork.
alter table public.booth_revision
  add column if not exists gallery_version uuid not null default gen_random_uuid();

create or replace function public.kkc_bump_gallery() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  update public.booth_revision set gallery_version=gen_random_uuid() where id=1;
  return null;
end $$;
revoke all on function public.kkc_bump_gallery() from public, anon, authenticated;
grant execute on function public.kkc_bump_gallery() to service_role;
drop trigger if exists kkc_gallery_revision on public.photos;
create trigger kkc_gallery_revision after insert or update or delete on public.photos
  for each statement execute function public.kkc_bump_gallery();

commit;
