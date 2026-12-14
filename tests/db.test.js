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
import { presets, token } from '../src/lib/model.js'
test('Edge request validation rejects path injection, malformed tokens and broken slots', async () => {
  assert.equal(validId('../frame.png'), false)
  assert.equal(validId(presets[0].id), true)
  assert.equal(validToken('test'), false)
  assert.equal(validToken(token()), true)
  assert.equal(checkSlots(presets[0].slots), true)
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
    const invite = await hash(token()),
      credential = await hash(token())
    await db.query(
      "insert into station_invites(code_hash,device_name) values ($1,'Test')",
      [invite],
    )
    await db.exec('set role anon')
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
