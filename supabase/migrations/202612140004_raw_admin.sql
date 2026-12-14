begin;

-- Originals are separate private objects with their own sharing policy.
alter table public.photos
  add column if not exists is_original boolean not null default false,
  add column if not exists guest_download boolean not null default true,
  add column if not exists capture_group uuid,
  add column if not exists capture_index smallint check (capture_index between 0 and 15);
create index if not exists kkc_capture_group on public.photos(capture_group);
update storage.buckets set public=false, allowed_mime_types=array['image/jpeg','image/png'] where id='photos';
alter table public.frames drop constraint if exists kkc_reserved_raw;
alter table public.frames add constraint kkc_reserved_raw check(id <> '00000000-0000-4000-8000-00000000000e');

-- No browser access. Only the paired server function may set the first password.
create table if not exists public.booth_admin (
  id integer primary key check(id=1),
  salt text not null check(salt ~ '^[0-9a-f]{64}$'),
  digest text not null check(digest ~ '^[0-9a-f]{64}$')
);
alter table public.booth_admin enable row level security;
revoke all on table public.booth_admin from public,anon,authenticated;
grant select,insert on table public.booth_admin to service_role;
alter table public.trusted_devices
  add column if not exists admin_hash text,
  add column if not exists admin_until timestamptz;
commit;
