// Uses a throwaway in-memory PostgreSQL instance only.
import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
const db = new PGlite()
try {
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text);alter table storage.objects enable row level security;`)
  await db.exec(await readFile('supabase/setup.sql', 'utf8'))
  await db.exec(`insert into photo_sessions(id,session_code,photo_count,status)
    select md5(n::text)::uuid,n::text,1,'pending' from generate_series(1,2000)n;
    insert into photo_uploads(id,group_id,digest,amount)
    select id,id,repeat(md5(session_code),2),120000 from photo_sessions;
    insert into photos(id,session_id,frame_name,storage_path,thumbnail_path,file_name,file_size,thumbnail_size,width,height,download_token_hash,download_expires_at,photo_type,is_original)
    select id,id,'Test',id||'.jpg',id||'.thumb','photo.jpg',110000,10000,640,480,repeat(md5(session_code),2),now()+interval '1 day','raw',true from photo_sessions;
    analyze photos;`)
  for (const sql of [
    "select id,frame_name,created_at from photos where id>md5('42')::uuid order by id limit 200",
    "select storage_path from photos where download_token_hash=repeat(md5('42'),2)",
    "select id from photos where session_id=md5('42')::uuid",
    'select sum(file_size+thumbnail_size+capture_bytes) from photos',
  ]) {
    const { rows } = await db.query('explain (analyze,format json) ' + sql)
    const result = rows[0]['QUERY PLAN'][0]
    const plan = result.Plan.Plans?.[0] || result.Plan
    console.log(
      plan['Index Name'] || plan['Node Type'],
      result['Execution Time'],
      'ms',
    )
  }
} finally {
  await db.close()
}
