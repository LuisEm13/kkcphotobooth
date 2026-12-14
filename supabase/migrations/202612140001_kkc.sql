begin;
create table public.frames (
 id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 1 and 120),
 description text not null default '', storage_path text unique, thumbnail_path text unique,
 width integer not null check(width between 100 and 8192), height integer not null check(height between 100 and 8192),
 layout_type text not null, photo_count integer not null check(photo_count between 1 and 16),
 slot_configuration jsonb not null check(jsonb_typeof(slot_configuration)='array' and jsonb_array_length(slot_configuration)=photo_count),
 is_default boolean not null default false, is_active boolean not null default true,
 decoration jsonb not null default '{}', file_size bigint not null default 0 check(file_size>=0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(width*height<=24000000)
);
create unique index one_default on public.frames(is_default) where is_default;
create index frame_names on public.frames(is_active,name);
insert into public.frames(id,name,width,height,layout_type,photo_count,slot_configuration,decoration,is_default) values
('00000000-0000-4000-8000-000000000000','Single Portrait',1200,1800,'4 × 6',1,'[{"x":43.199999999999996,"y":43.199999999999996,"w":1113.6,"h":1533.6,"angle":0,"radius":0}]','{"color":"#194235","brand":true}',true),
('00000000-0000-4000-8000-000000000001','Single Landscape',1800,1200,'6 × 4',1,'[{"x":64.8,"y":64.8,"w":1670.4,"h":800.4,"angle":0,"radius":0}]','{"color":"#9b212d","brand":true}',false),
('00000000-0000-4000-8000-000000000002','Double Photo',1200,1800,'4 × 6',2,'[{"x":43.199999999999996,"y":43.199999999999996,"w":1113.6,"h":745.2,"angle":0,"radius":0},{"x":43.199999999999996,"y":831.6000000000001,"w":1113.6,"h":745.2,"angle":0,"radius":0}]','{"color":"#fdf2d7","brand":true}',false),
('00000000-0000-4000-8000-000000000003','Classic Photo Strip · 3',600,1800,'2 × 6',3,'[{"x":21.599999999999998,"y":21.599999999999998,"w":556.8,"h":541.1999999999999,"angle":0,"radius":0},{"x":21.599999999999998,"y":584.4,"w":556.8,"h":541.1999999999999,"angle":0,"radius":0},{"x":21.599999999999998,"y":1147.1999999999998,"w":556.8,"h":541.1999999999999,"angle":0,"radius":0}]','{"color":"#184337","brand":true}',false),
('00000000-0000-4000-8000-000000000004','Classic Photo Strip · 4',600,1800,'2 × 6',4,'[{"x":21.599999999999998,"y":21.599999999999998,"w":556.8,"h":400.5,"angle":0,"radius":0},{"x":21.599999999999998,"y":443.70000000000005,"w":556.8,"h":400.5,"angle":0,"radius":0},{"x":21.599999999999998,"y":865.8000000000001,"w":556.8,"h":400.5,"angle":0,"radius":0},{"x":21.599999999999998,"y":1287.9,"w":556.8,"h":400.5,"angle":0,"radius":0}]','{"color":"#932530","brand":true}',false),
('00000000-0000-4000-8000-000000000005','Photo Grid',1200,1800,'4 × 6',4,'[{"x":43.199999999999996,"y":43.199999999999996,"w":535.2,"h":745.2,"angle":0,"radius":0},{"x":621.6000000000001,"y":43.199999999999996,"w":535.2,"h":745.2,"angle":0,"radius":0},{"x":43.199999999999996,"y":831.6000000000001,"w":535.2,"h":745.2,"angle":0,"radius":0},{"x":621.6000000000001,"y":831.6000000000001,"w":535.2,"h":745.2,"angle":0,"radius":0}]','{"color":"#104035","brand":true}',false),
('00000000-0000-4000-8000-000000000006','Square Photo',1800,1800,'Square',1,'[{"x":64.8,"y":64.8,"w":1670.4,"h":1400.4,"angle":0,"radius":0}]','{"color":"#fff1d8","brand":true}',false);

create table public.photo_sessions (
 id uuid primary key, frame_id uuid references public.frames on delete set null,
 session_code text not null unique, photo_count integer not null check(photo_count between 1 and 16),
 status text not null check(status in ('pending','completed','deleting')),
 created_at timestamptz not null default now(), completed_at timestamptz
);
create table public.photos (
 id uuid primary key, session_id uuid not null unique references public.photo_sessions on delete cascade,
 frame_id uuid references public.frames on delete set null, frame_name text not null,
 storage_path text not null unique, thumbnail_path text not null unique, file_name text not null,
 file_size bigint not null check(file_size between 1 and 12000000), thumbnail_size integer not null check(thumbnail_size between 1 and 1000000),
 width integer not null check(width between 100 and 8192), height integer not null check(height between 100 and 8192),
 download_token_hash text not null unique check(download_token_hash ~ '^[a-f0-9]{64}$'),
 download_expires_at timestamptz not null, created_at timestamptz not null default now()
);
create index photos_recent on public.photos(created_at desc);
create index photos_frame on public.photos(frame_id);
create index sessions_recent on public.photo_sessions(created_at desc);
create index sessions_frame on public.photo_sessions(frame_id);
create table public.settings (
 id integer primary key default 1 check(id=1), event_name text not null default 'KKC Christmas Party', event_date date,
 welcome_message text, countdown_duration integer check(countdown_duration between 1 and 60),
 capture_delay numeric check(capture_delay between 0.2 and 30), default_frame_id uuid references public.frames on delete set null,
 default_layout text, camera_preferences jsonb, mirror_mode boolean, shutter_sound_enabled boolean, countdown_sound_enabled boolean,
 flash_enabled boolean, automatic_upload_enabled boolean, image_quality numeric check(image_quality between 0.6 and 1),
 selected_theme text check(selected_theme in ('Christmas','Classic','Minimalist')), logo_path text, background_path text,
 kiosk_mode_enabled boolean, qr_expiration_days integer default 7 check(qr_expiration_days between 1 and 365),
 additional_settings jsonb not null default '{}', updated_at timestamptz not null default now()
);
create table public.trusted_devices (
 id uuid primary key default gen_random_uuid(), device_name text not null, credential_hash text not null unique check(credential_hash ~ '^[a-f0-9]{64}$'),
 permissions text[] not null default array['manage','upload'], is_active boolean not null default true,
 expires_at timestamptz not null default now()+interval '90 days', created_at timestamptz not null default now(), last_used_at timestamptz
);
create table public.station_invites (
 code_hash text primary key check(code_hash ~ '^[a-f0-9]{64}$'), device_name text not null,
 expires_at timestamptz not null default now()+interval '10 minutes'
);
create table public.request_windows (key text primary key, start_at timestamptz not null default now(), hits integer not null default 1);

do $$
declare tab text;
begin
 foreach tab in array array['frames','photo_sessions','photos','settings','trusted_devices','station_invites','request_windows'] loop
 execute format('alter table public.%I enable row level security',tab);
 execute format('revoke all on table public.%I from anon, authenticated, public',tab);
 execute format('grant all on table public.%I to service_role',tab);
 end loop;
end $$;

-- No grants or permissive policies for browser roles.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('frames','frames',false,12000000,array['image/png']),
 ('photos','photos',false,12000000,array['image/jpeg']),
 ('assets','assets',false,12000000,array['image/png','image/jpeg','image/webp']);
create policy kkc_private on storage.objects as restrictive for all to anon, authenticated
 using (bucket_id not in ('frames','photos','assets')) with check (bucket_id not in ('frames','photos','assets'));

create function public.kkc_rate(k text, ceiling integer) returns boolean language plpgsql set search_path='' as $$
declare n integer;
begin
 insert into public.request_windows as w(key) values(k)
 on conflict(key) do update set hits=case when w.start_at<now()-interval '1 minute' then 1 else w.hits+1 end,
 start_at=case when w.start_at<now()-interval '1 minute' then now() else w.start_at end returning hits into n;
 if random()<0.02 then delete from public.request_windows where start_at<now()-interval '10 minutes'; end if;
 return n<=ceiling;
end $$;
create function public.kkc_pair(invite text, device_hash text) returns timestamptz language plpgsql set search_path='' as $$
declare station text; deadline timestamptz;
begin
 delete from public.station_invites where code_hash=invite and expires_at>now() returning device_name into station;
 if station is null then return null; end if;
 insert into public.trusted_devices(device_name,credential_hash) values(station,device_hash) returning expires_at into deadline;
 return deadline;
end $$;
create function public.kkc_default(chosen uuid) returns void language plpgsql set search_path='' as $$
begin
 update public.frames set is_default=false where is_default;
 update public.frames set is_default=true where id=chosen;
end $$;
revoke execute on function public.kkc_rate(text,integer), public.kkc_pair(text,text), public.kkc_default(uuid) from public,anon,authenticated;
grant execute on function public.kkc_rate(text,integer), public.kkc_pair(text,text), public.kkc_default(uuid) to service_role;
commit;
