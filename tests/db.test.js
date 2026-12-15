import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  hash,
  validId,
  validToken,
  checkSlots,
} from '../supabase/functions/booth/validation.js'
import { rawPhoto, slot, token } from '../src/lib/model.js'
const legacy = '00000000-0000-4000-8000-000000000000'
test('Edge request validation rejects path injection, malformed tokens and broken slots', async () => {
  assert.equal(validId('../frame.png'), false)
  assert.equal(validId(legacy), true)
  assert.equal(validToken('test'), false)
  assert.equal(validToken(token()), true)
  assert.equal(checkSlots([slot(0, 0, 200, 200)]), true)
  assert.equal(checkSlots([{ x: 0 }]), false)
  assert.equal(
    await hash('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
})
test('migration executes in PostgreSQL with simulated storage schema, denies public roles and consumes invites once', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text);alter table storage.objects enable row level security;`)
    await db.exec(
      await readFile('supabase/migrations/202612140001_kkc.sql', 'utf8'),
    )
    assert.equal(
      (await db.query('select * from storage.buckets where not public')).rows
        .length,
      3,
    )
    assert.equal(
      (
        await db.query(
          "select * from pg_tables where schemaname='public' and rowsecurity",
        )
      ).rows.length,
      7,
    )
    await db.exec(
      await readFile(
        'supabase/migrations/202612140002_private_uploads.sql',
        'utf8',
      ),
    )
    await db.query(
      "update frames set name='Custom version', thumbnail_path='old/thumb.png' where id=$1",
      [legacy],
    )
    await db.query(
      "insert into settings(id,default_frame_id,additional_settings) values (1,$1,jsonb_build_object('frame',$1::uuid))",
      [legacy],
    )
    await db.exec(
      await readFile(
        'supabase/migrations/202612140003_custom_frames.sql',
        'utf8',
      ),
    )
    const migrated = (await db.query('select * from frames')).rows
    assert.equal(migrated.length, 1)
    assert.equal(migrated[0].name, 'Custom version')
    assert.equal(migrated[0].thumbnail_path, 'old/thumb.png')
    assert.notEqual(migrated[0].id, legacy)
    assert.equal(
      (await db.query('select additional_settings from settings')).rows[0]
        .additional_settings.frame,
      migrated[0].id,
    )
    await assert.rejects(
      db.query('update frames set id=$1', [legacy]),
      /kkc_custom_frames_only/,
    )
    await db.exec(
      await readFile('supabase/migrations/202612140004_raw_admin.sql', 'utf8'),
    )
    await assert.rejects(
      db.query('update frames set id=$1', [rawPhoto.id]),
      /kkc_reserved_raw/,
    )
    // Verify the real incremental upgrade on the previous schema. Originals
    // had independent session row IDs even when part of a framed session.
    const framedId = crypto.randomUUID(),
      soloRaw = crypto.randomUUID()
    const legacyPhotos = [
      [framedId, framedId, false, 'framed'],
      [crypto.randomUUID(), framedId, true, 'raw'],
      [crypto.randomUUID(), soloRaw, true, 'raw'],
      [crypto.randomUUID(), null, false, null],
    ]
    const paths = []
    for (const [photoId, group, raw] of legacyPhotos) {
      const digest = token(),
        path = photoId + (raw ? '/original.png' : '/final.jpg')
      paths.push(path)
      await db.query('select kkc_reserve($1,null,1,now(),$2,110)', [
        photoId,
        digest,
      ])
      await db.query(
        `insert into photos(id,session_id,frame_name,storage_path,thumbnail_path,file_name,file_size,thumbnail_size,width,height,download_token_hash,download_expires_at,is_original,capture_group,capture_index)
      values($1,$1,'Legacy',$2,$3,'kept',100,10,640,480,$4,now()+interval '1 day',$5,$6,$7)`,
        [
          photoId,
          path,
          photoId + '/thumbnail.jpg',
          digest,
          raw,
          group,
          raw ? 0 : null,
        ],
      )
    }
    const migration = await readFile(
      'supabase/migrations/202612140005_remote_gallery.sql',
      'utf8',
    )
    await db.exec(migration)
    await db.exec(migration)
    const upgraded = (await db.query('select * from photos')).rows
    assert.equal(upgraded.length, 4)
    for (const [i, [photoId, group, , kind]] of legacyPhotos.entries()) {
      const row = upgraded.find((p) => p.id === photoId)
      assert.equal(row.photo_type, kind)
      assert.equal(row.storage_path, paths[i])
      assert.equal(row.session_id, group || photoId)
    }
    const invite = await hash(token()),
      credential = await hash(token())
    await db.query(
      "insert into station_invites(code_hash,device_name) values ($1,'Test')",
      [invite],
    )
    await db.exec('set role anon')
    await assert.rejects(
      db.exec('select * from booth_admin'),
      /permission denied/,
    )
    await assert.rejects(db.exec('select * from photos'), /permission denied/)
    await assert.rejects(db.exec('delete from frames'), /permission denied/)
    await assert.rejects(
      db.query('select kkc_pair($1,$2)', [invite, credential]),
      /permission denied/,
    )
    await db.exec('set role service_role')
    const pair = async () =>
      (
        await db.query('select kkc_pair($1,$2) as deadline', [
          invite,
          credential,
        ])
      ).rows[0].deadline
    assert.ok(await pair())
    assert.equal(await pair(), null)
    const allowed = async () =>
      (await db.query("select kkc_rate('test',1) as ok")).rows[0].ok
    assert.equal(await allowed(), true)
    assert.equal(await allowed(), false)
    await db.exec('update trusted_devices set is_active=false')
    assert.equal(
      (await db.query('select * from trusted_devices where is_active')).rows
        .length,
      0,
    )
  } finally {
    await db.close()
  }
})
test('copy-paste setup is repeatable, protects buckets and handles interrupted sessions and quotas', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text);alter table storage.objects enable row level security;
 grant usage on schema storage to anon,authenticated;
 grant all on storage.objects to anon,authenticated;
 create policy broad on storage.objects for all using(true) with check(true);
 insert into storage.objects values ('photos'),('frames'),('assets');`)
    const setup = await readFile('supabase/setup.sql', 'utf8')
    await db.exec(setup)
    const count = async (sql) => (await db.query(sql)).rows.length
    assert.equal(await count('select * from frames'), 0)
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role)
      assert.equal(await count('select * from storage.objects'), 0)
      await assert.rejects(
        db.exec("insert into storage.objects values('photos')"),
        /row-level security/,
      )
      await assert.rejects(db.exec('select * from photos'), /permission denied/)
      await assert.rejects(
        db.exec('update frames set is_active=false'),
        /permission denied/,
      )
      await db.exec('reset role')
    }
    await db.exec(
      'set role service_role;insert into public.settings(id,additional_settings) values (1,\'{"limit":1}\'::jsonb)',
    )
    const sid = crypto.randomUUID(),
      secret = await hash(token())
    const reserve = async (id, digest, amount) =>
      (
        await db.query(
          'select public.kkc_reserve($1,null,1,now(),$2,$3) as status',
          [id, digest, amount],
        )
      ).rows[0].status
    assert.equal(await reserve(sid, secret, 600000), 'reserved')
    assert.equal(await reserve(sid, secret, 600000), 'busy')
    assert.equal(await reserve(sid, await hash(token()), 600000), 'conflict')
    assert.equal(await reserve(crypto.randomUUID(), secret, 600000), 'full')
    await db.exec('update photo_sessions set lease_until=null')
    assert.equal(await reserve(sid, secret, 600000), 'reserved')
    const finish = (bytes) =>
      db.query(
        `insert into photos(id,session_id,frame_name,storage_path,thumbnail_path,file_name,file_size,thumbnail_size,width,height,download_token_hash,download_expires_at)
 values($1,$1,'Test','final.jpg','thumbnail.jpg','test.jpg',$2,10000,1200,1800,$3,now()+interval '1 day')`,
        [sid, bytes, secret],
      )
    await assert.rejects(finish(580000), /Invalid photo reservation/)
    await finish(590000)
    assert.equal(await reserve(sid, secret, 600000), 'completed')
    assert.equal(
      await count(
        "select * from photo_sessions where status='completed' and reserved_bytes=0",
      ),
      1,
    )
    await db.exec('reset role')
    await db.exec(setup)
    assert.equal(await count('select * from photos'), 1)
    assert.equal(await count('select * from frames'), 0)
    assert.equal(
      (await db.query('select photo_type from photos')).rows[0].photo_type,
      null,
    )
    await db.exec('delete from photo_sessions')
    assert.equal(await count('select * from photos'), 0)
  } finally {
    await db.close()
  }
})

test('remote gallery shares a session, commits one reservation per photo and deletes independently', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text);alter table storage.objects enable row level security;`)
    const setup = await readFile('supabase/setup.sql', 'utf8')
    await db.exec(setup)
    await db.exec('set role anon')
    for (const table of ['admin_sessions', 'photo_uploads', 'booth_revision'])
      await assert.rejects(
        db.exec('select * from ' + table),
        /permission denied/,
      )
    await assert.rejects(
      db.exec("select kkc_start_admin('one','two')"),
      /permission denied/,
    )
    await db.exec('set role service_role')
    const old = token(),
      next = token(),
      a = token(),
      b = token()
    const scalar = async (sql, args = []) =>
      (await db.query(sql, args)).rows[0].v
    await db.query('insert into booth_admin values(1,$1,$2)', [token(), old])
    for (const session of [a, b])
      assert.ok(await scalar('select kkc_start_admin($1,$2) v', [old, session]))
    assert.equal(await scalar('select count(*)::int v from admin_sessions'), 2)
    await db.query(
      "update admin_sessions set last_active=now()-interval '16 minutes' where token_hash=$1",
      [a],
    )
    const rotate = (session) =>
      scalar('select kkc_change_password($1,$2,$3,$4) v', [
        old,
        token(),
        next,
        session,
      ])
    assert.equal(await rotate(a), false)
    assert.equal(await rotate(b), true)
    assert.equal(await scalar('select count(*)::int v from admin_sessions'), 0)
    assert.equal(
      await scalar('select kkc_start_admin($1,$2) v', [old, a]),
      false,
    )
    const revision = await scalar('select version v from booth_revision')
    await db.exec('insert into settings(id) values(1)')
    assert.notEqual(
      await scalar('select version v from booth_revision'),
      revision,
    )
    const guestGroup = crypto.randomUUID(),
      proof = token(),
      sibling = crypto.randomUUID(),
      firstDigest = token()
    const guest = (pid, digest, slot, key = proof) =>
      scalar(
        'select kkc_reserve_guest_photo($1,$2,null,1,now(),$3,5100,$4,$5) v',
        [pid, guestGroup, digest, key, slot],
      )
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role)
      await assert.rejects(
        guest(guestGroup, firstDigest, -1),
        /permission denied/,
      )
    }
    await db.exec('set role service_role')
    assert.equal(await guest(guestGroup, firstDigest, -1), 'reserved')
    assert.equal(await guest(guestGroup, firstDigest, -1), 'busy')
    assert.equal(await guest(sibling, token(), 0, token()), 'conflict')
    assert.equal(await guest(sibling, token(), 0), 'reserved')
    assert.equal(await guest(crypto.randomUUID(), token(), 0), 'conflict')
    assert.equal(await guest(crypto.randomUUID(), firstDigest, 1), 'conflict')
    const group = crypto.randomUUID(),
      owner = token()
    const reserve = (id, digest, slot = -1) =>
      scalar(
        'select kkc_reserve_guest_photo($1,$2,null,3,now(),$3,5100,$4,$5) v',
        [id, group, digest, owner, slot],
      )
    const galleryVersion = () =>
      scalar('select gallery_version v from booth_revision')
    const configVersion = await scalar('select version v from booth_revision')
    const originals = []
    for (const index of [2, 0, null, 1]) {
      const id = index === null ? group : crypto.randomUUID(),
        digest = token()
      const before = await galleryVersion()
      if (index !== null) originals.push(id)
      assert.equal(await reserve(id, digest, index ?? -1), 'reserved')
      assert.equal(await reserve(id, digest, index ?? -1), 'busy')
      await db.query(
        `insert into photos(id,session_id,capture_group,frame_name,storage_path,thumbnail_path,file_name,file_size,thumbnail_size,width,height,download_token_hash,download_expires_at,photo_type,is_original,capture_index)
 values($1,$2,$2,'Event',$3,$4,'test.jpg',5000,100,1200,1800,$5,now()+interval '1 day',$6,$7,$8)`,
        [
          id,
          group,
          id + '.jpg',
          id + 'thumb.jpg',
          digest,
          index === null ? 'framed' : 'raw',
          index !== null,
          index,
        ],
      )
      assert.notEqual(await galleryVersion(), before)
      assert.equal(await reserve(id, digest, index ?? -1), 'completed')
    }
    const count = () =>
      scalar('select count(*)::int v from photos where session_id=$1', [group])
    assert.equal(await count(), 4)
    const beforeRenew = await galleryVersion()
    await db.query('update photos set download_expires_at=now() where id=$1', [
      group,
    ])
    const beforeDelete = await galleryVersion()
    assert.notEqual(beforeRenew, beforeDelete)
    await db.query('delete from photos where id=$1', [originals[0]])
    assert.notEqual(await galleryVersion(), beforeDelete)
    assert.equal(
      await scalar('select version v from booth_revision'),
      configVersion,
    )
    assert.equal(await count(), 3)
    assert.equal(await reserve(originals[0], token()), 'deleted')
    await db.query('delete from photos where id=$1', [group])
    assert.equal(await count(), 2)
    assert.equal(
      await scalar("select count(*)::int v from photos where photo_type='raw'"),
      2,
    )
    await db.exec('reset role')
    await db.exec(setup)
    assert.equal(await count(), 2)
  } finally {
    await db.close()
  }
})
