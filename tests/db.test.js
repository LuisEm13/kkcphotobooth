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
    await db.exec('delete from photo_sessions')
    assert.equal(await count('select * from photos'), 0)
  } finally {
    await db.close()
  }
})
