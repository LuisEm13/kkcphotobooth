import { createClient } from 'npm:@supabase/supabase-js@2.120.0'
import { imageSize } from 'npm:image-size@2.3.0'
import { hash, hex, validId, validToken, checkSlots } from './validation.js'

const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
)
class Failure extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message)
  }
}
function check(
  value: unknown,
  message = 'Invalid request.',
  code = 400,
): asserts value {
  if (!value) throw new Failure(message, code)
}
function unwrap<T>({
  data,
  error,
}: {
  data: T
  error: unknown
}): NonNullable<T> {
  if (error) throw error
  return data!
}
const now = () => new Date().toISOString()
function expires(days: number) {
  check(Number.isInteger(days) && days >= 1 && days <= 365)
  return new Date(Date.now() + days * 86400000).toISOString()
}
async function sign(bucket: string, path: string) {
  return unwrap(await db.storage.from(bucket).createSignedUrl(path, 180))
    .signedUrl
}
async function store(bucket: string, path: string, file: File) {
  unwrap(
    await db.storage
      .from(bucket)
      .upload(path, file, {
        upsert: true,
        contentType: file.type,
        cacheControl: '0',
      }),
  )
}
async function image(
  form: FormData,
  name: string,
  types: string[],
  max = 12000000,
) {
  const file = form.get(name)
  check(
    file instanceof File &&
      file.size > 0 &&
      file.size <= max &&
      types.includes(file.type),
    'Unsupported image type or size.',
  )
  let info
  try {
    info = imageSize(new Uint8Array(await file.arrayBuffer()))
  } catch {
    throw new Failure('Invalid image.')
  }
  const { width, height, type } = info
  check(
    file.type === 'image/' + (type === 'jpg' ? 'jpeg' : type) &&
      width > 0 &&
      height > 0 &&
      width <= 8192 &&
      height <= 8192 &&
      width * height <= 24000000,
    'Invalid image content or dimensions.',
  )
  return { file, width, height }
}
async function limit(k: string, ceiling: number) {
  check(
    unwrap(await db.rpc('kkc_rate', { k, ceiling })),
    'Too many requests. Please try again shortly.',
    429,
  )
}
async function frameRef(id: string) {
  check(validId(id))
  return (
    unwrap(await db.from('frames').select('id').eq('id', id).maybeSingle())
      ?.id ?? null
  )
}
async function handle(req: Request) {
  const length = Number(req.headers.get('content-length'))
  check(
    length > 0 && length <= 25000000,
    'Request too large or missing length.',
    413,
  )
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  await limit('ip-' + (await hash(ip)), 240)
  const form = await req.formData(),
    action = String(form.get('action')),
    raw = String(form.get('data'))
  check(raw.length < 48000)
  const d = JSON.parse(raw)
  check(d && typeof d === 'object')
  if (action === 'pair') {
    await limit('setup-' + (await hash(ip)), 6)
    check(validToken(d.code))
    const credential = hex(crypto.getRandomValues(new Uint8Array(32)))
    const deadline = unwrap(
      await db.rpc('kkc_pair', {
        invite: await hash(d.code),
        device_hash: await hash(credential),
      }),
    )
    check(deadline, 'Invalid, used or expired station invite.', 403)
    return { credential, expires: deadline }
  }
  if (action === 'redeem') {
    check(validToken(d.token), 'Invalid download link.', 404)
    const row = unwrap(
      await db
        .from('photos')
        .select('storage_path,download_expires_at')
        .eq('download_token_hash', await hash(d.token))
        .maybeSingle(),
    )
    check(row, 'Invalid download link.', 404)
    check(
      Date.parse(row.download_expires_at) > Date.now(),
      'This QR link has expired. Ask the event operator for a new one.',
      410,
    )
    return { url: await sign('photos', row.storage_path) }
  }
  if (action !== 'public') {
    const key = req.headers.get('x-device')
    check(key && validToken(key), 'Station provisioning required.', 401)
    const device = unwrap(
      await db
        .from('trusted_devices')
        .select('id,permissions,last_used_at')
        .eq('credential_hash', await hash(key))
        .eq('is_active', true)
        .gt('expires_at', now())
        .maybeSingle(),
    )
    check(device, 'Station access expired or revoked.', 401)
    check(
      device.permissions.includes(action === 'upload' ? 'upload' : 'manage'),
      'Permission denied.',
      403,
    )
    if (
      !device.last_used_at ||
      Date.parse(device.last_used_at) < Date.now() - 60000
    )
      unwrap(
        await db
          .from('trusted_devices')
          .update({ last_used_at: now() })
          .eq('id', device.id),
      )
    if (['frame', 'settings', 'upload'].includes(action))
      await limit('upload-' + device.id, 30)
  }
  if (action === 'verify') return { ok: true }
  if (action === 'config' || action === 'public') {
    const config = unwrap(
      await db.from('settings').select('*').eq('id', 1).maybeSingle(),
    )
    const settings = { ...config?.additional_settings }
    if (action === 'public') {
      delete settings.device
      delete settings.limit
    }
    const rows = unwrap(
      await db.from('frames').select('*').order('created_at').limit(250),
    )
    const frames = []
    for (const f of rows) {
      if (action === 'public' && !f.is_active) {
        if (f.id.startsWith('00000000-0000-4000-8000-00000000000'))
          frames.push({ id: f.id, active: false })
        continue
      }
      frames.push({
        id: f.id,
        name: f.name,
        width: f.width,
        height: f.height,
        layout: f.layout_type,
        slots: f.slot_configuration,
        active: f.is_active,
        ...f.decoration,
        url: f.storage_path ? await sign('frames', f.storage_path) : null,
      })
    }
    return {
      settings,
      frames,
      logo: config?.logo_path ? await sign('assets', config.logo_path) : null,
      background: config?.background_path
        ? await sign('assets', config.background_path)
        : null,
    }
  }
  if (action === 'settings') {
    check(
      typeof d.event === 'string' &&
        d.event.length <= 100 &&
        validId(d.frame) &&
        Number.isInteger(d.countdown) &&
        d.countdown >= 1 &&
        d.countdown <= 60,
    )
    const before = unwrap(
      await db
        .from('settings')
        .select('logo_path,background_path,additional_settings')
        .eq('id', 1)
        .maybeSingle(),
    )
    async function asset(key: 'logo' | 'background') {
      if (!form.has(key)) return null
      const path = key + 's/event'
      if (
        before?.[key === 'logo' ? 'logo_path' : 'background_path'] &&
        before.additional_settings[key + 'Version'] === d[key + 'Version']
      )
        return path
      const { file } = await image(form, key, [
        'image/jpeg',
        'image/png',
        'image/webp',
      ])
      await store('assets', path, file)
      return path
    }
    const logo_path = await asset('logo'),
      background_path = await asset('background')
    const ref = await frameRef(d.frame)
    unwrap(
      await db
        .from('settings')
        .upsert({
          id: 1,
          event_name: d.event,
          event_date: d.date || null,
          welcome_message: d.message,
          countdown_duration: d.countdown,
          capture_delay: d.delay,
          default_frame_id: ref,
          default_layout: d.layout,
          camera_preferences: { device: d.device, resolution: d.resolution },
          mirror_mode: d.mirror,
          shutter_sound_enabled: d.shutter,
          countdown_sound_enabled: d.beep,
          flash_enabled: d.flash,
          automatic_upload_enabled: d.upload,
          image_quality: d.quality,
          selected_theme: d.theme,
          logo_path,
          background_path,
          kiosk_mode_enabled: d.kiosk,
          qr_expiration_days: d.days,
          additional_settings: d,
          updated_at: now(),
        }),
    )
    unwrap(await db.rpc('kkc_default', { chosen: ref }))
    const obsolete = [
      !logo_path && 'logos/event',
      !background_path && 'backgrounds/event',
    ].filter(Boolean) as string[]
    if (obsolete.length)
      unwrap(await db.storage.from('assets').remove(obsolete))
    return { ok: true }
  }
  if (action === 'gallery') {
    let query = db
      .from('photos')
      .select(
        'id,frame_name,frame_id,file_size,thumbnail_size,width,height,created_at,download_expires_at,photo_sessions!inner(photo_count)',
      )
      .order('id')
      .limit(200)
    if (d.after) {
      check(validId(d.after))
      query = query.gt('id', d.after)
    }
    const rows = unwrap(await query)
    return {
      items: rows.map((p) => ({
        id: p.id,
        name: p.frame_name,
        frameId: p.frame_id,
        count: [p.photo_sessions].flat()[0].photo_count,
        size: p.file_size,
        thumbSize: p.thumbnail_size,
        width: p.width,
        height: p.height,
        created: Date.parse(p.created_at),
        expires: p.download_expires_at,
        status: 'Uploaded',
      })),
    }
  }
  check(validId(d.id))
  const id = d.id
  if (action === 'frame') {
    check(
      checkSlots(d.slots) &&
        Number.isInteger(d.width) &&
        Number.isInteger(d.height) &&
        Math.min(d.width, d.height) >= 100 &&
        Math.max(d.width, d.height) <= 8192 &&
        d.width * d.height <= 24000000 &&
        typeof d.name === 'string' &&
        d.name.length <= 120,
    )
    const file = form.has('file')
      ? (await image(form, 'file', ['image/png'])).file
      : null
    const thumb = form.has('thumbnail')
      ? (await image(form, 'thumbnail', ['image/png'], 1000000)).file
      : null
    if (file) await store('frames', id + '/frame.png', file)
    if (thumb) await store('frames', id + '/thumbnail.png', thumb)
    unwrap(
      await db
        .from('frames')
        .upsert({
          id,
          name: d.name,
          storage_path: file ? id + '/frame.png' : null,
          thumbnail_path: thumb ? id + '/thumbnail.png' : null,
          width: d.width,
          height: d.height,
          layout_type: d.layout,
          slot_configuration: d.slots,
          photo_count: d.slots.length,
          is_active: d.active,
          decoration: {
            color: d.color,
            brand: d.brand,
            version: d.version,
            transparent: d.transparent,
            removed: d.removed,
          },
          file_size: (file?.size || 0) + (thumb?.size || 0),
          updated_at: now(),
        }),
    )
    return { ok: true }
  }
  if (action === 'removeFrame') {
    unwrap(
      await db.storage
        .from('frames')
        .remove([id + '/frame.png', id + '/thumbnail.png']),
    )
    unwrap(await db.from('frames').delete().eq('id', id))
    return { ok: true }
  }
  if (action === 'file') {
    const p = unwrap(
      await db
        .from('photos')
        .select('storage_path,thumbnail_path')
        .eq('id', id)
        .single(),
    )
    return {
      url: await sign('photos', d.small ? p.thumbnail_path : p.storage_path),
    }
  }
  if (action === 'renew') {
    check(validToken(d.token))
    const deadline = expires(d.days)
    unwrap(
      await db
        .from('photos')
        .update({
          download_token_hash: await hash(d.token),
          download_expires_at: deadline,
        })
        .eq('id', id)
        .select('id')
        .single(),
    )
    return { expires: deadline }
  }
  if (action === 'delete') {
    unwrap(
      await db.storage
        .from('photos')
        .remove([id + '/final.jpg', id + '/thumbnail.jpg']),
    )
    unwrap(await db.from('photo_sessions').delete().eq('id', id))
    return { ok: true }
  }
  if (action === 'upload') {
    check(
      validToken(d.token) &&
        Number.isInteger(d.count) &&
        d.count > 0 &&
        d.count <= 16 &&
        typeof d.name === 'string' &&
        d.name.length <= 120,
    )
    const existing = unwrap(
      await db
        .from('photos')
        .select('download_expires_at,download_token_hash')
        .eq('id', id)
        .maybeSingle(),
    )
    const digest = await hash(d.token)
    if (existing) {
      check(
        existing.download_token_hash === digest,
        'Session already finalized with a different token.',
        409,
      )
      unwrap(
        await db
          .from('photo_sessions')
          .update({ status: 'completed', completed_at: now() })
          .eq('id', id),
      )
      return { expires: existing.download_expires_at }
    }
    const { file, width, height } = await image(form, 'photo', ['image/jpeg'])
    const { file: thumb } = await image(form, 'thumb', ['image/jpeg'], 1000000)
    check(width === d.width && height === d.height && file.size === d.size)
    const frame_id = await frameRef(d.frameId),
      deadline = expires(d.days)
    const created_at = new Date(d.created).toISOString()
    unwrap(
      await db
        .from('photo_sessions')
        .upsert(
          {
            id,
            frame_id,
            session_code: id,
            photo_count: d.count,
            status: 'pending',
            created_at,
          },
          { ignoreDuplicates: true },
        ),
    )
    const storage_path = id + '/final.jpg',
      thumbnail_path = id + '/thumbnail.jpg'
    await store('photos', storage_path, file)
    await store('photos', thumbnail_path, thumb)
    unwrap(
      await db
        .from('photos')
        .insert({
          id,
          session_id: id,
          frame_id,
          frame_name: d.name,
          storage_path,
          thumbnail_path,
          file_name: 'KKC-' + id + '.jpg',
          file_size: file.size,
          thumbnail_size: thumb.size,
          width,
          height,
          download_token_hash: digest,
          download_expires_at: deadline,
          created_at,
        }),
    )
    unwrap(
      await db
        .from('photo_sessions')
        .update({ status: 'completed', completed_at: now() })
        .eq('id', id),
    )
    return { expires: deadline }
  }
  throw new Failure('Unknown action.')
}
Deno.serve(async (req) => {
  const origin = req.headers.get('origin') || ''
  const allowed = (Deno.env.get('BOOTH_ORIGINS') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!allowed.includes(origin))
    return new Response('Origin denied', { status: 403 })
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'apikey,x-device,content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  }
  if (req.method === 'OPTIONS')
    return new Response(null, { headers, status: 204 })
  try {
    check(req.method === 'POST', 'POST required.', 405)
    return Response.json(await handle(req), { headers })
  } catch (e) {
    if (e instanceof Failure)
      return Response.json({ error: e.message }, { headers, status: e.status })
    const message = e instanceof Error ? e.message : ''
    const quota = /quota|storage limit|maximum allowed/i.test(message)
    console.error(
      'Booth operation failed',
      e instanceof Error ? e.name : 'Database or storage error',
    )
    return Response.json(
      {
        error: quota
          ? 'Cloud storage is full. Export photos and free space.'
          : 'Cloud operation failed. Retry or check the station configuration.',
      },
      { headers, status: quota ? 507 : 500 },
    )
  }
})
