import { passwordDigest, sameDigest } from './password.js'
import { createClient } from 'npm:@supabase/supabase-js@2.120.0'
import { imageSize } from 'npm:image-size@2.3.0'
import { hash, hex, validId, validToken, checkSlots } from './validation.js'

const secrets = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}')
const publishable = Object.values(
  JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}'),
)
const publicKey = Deno.env.get('BOOTH_PUBLISHABLE_KEY')
if (publicKey) publishable.push(publicKey)
const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  secrets.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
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
async function sign(bucket: string, path: string, seconds = 180) {
  return unwrap(await db.storage.from(bucket).createSignedUrl(path, seconds))
    .signedUrl
}
async function store(bucket: string, path: string, file: File) {
  unwrap(
    await db.storage.from(bucket).upload(path, file, {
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
    const bytes = new Uint8Array(await file.arrayBuffer())
    info = imageSize(bytes)
    if (file.type === 'image/png') {
      check(
        hex(bytes.slice(0, 8)) === '89504e470d0a1a0a' &&
          hex(bytes.slice(-12)) === '0000000049454e44ae426082',
      )
    }
    if (file.type === 'image/jpeg')
      check(
        bytes[0] === 255 &&
          bytes[1] === 216 &&
          bytes.at(-2) === 255 &&
          bytes.at(-1) === 217,
      )
    if (file.type === 'image/webp')
      check(new DataView(bytes.buffer).getUint32(4, true) === bytes.length - 8)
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
const isLayout = (id: string) =>
  /^00000000-0000-4000-8000-00000000000[0-6e]$/.test(id)
async function frameRef(id: string) {
  check(validId(id))
  if (isLayout(id)) return null
  return (
    unwrap(await db.from('frames').select('id').eq('id', id).maybeSingle())
      ?.id ?? null
  )
}
async function handle(req: Request) {
  check(
    publishable.includes(req.headers.get('apikey')),
    'Invalid publishable key. Check the Supabase project configuration.',
    403,
  )
  check(
    req.headers.get('content-type')?.startsWith('multipart/form-data;'),
    'Expected multipart form data.',
    415,
  )
  const length = Number(req.headers.get('content-length'))
  check(
    length > 0 && length <= 25000000,
    'Request too large or missing length.',
    413,
  )
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  await limit('ip-' + (await hash(ip)), 240)
  if (length > 64000)
    check(
      validToken(req.headers.get('x-device')),
      'Station provisioning required.',
      401,
    )
  const form = await req.formData(),
    action = String(form.get('action')),
    raw = String(form.get('data'))
  check(raw.length < 48000)
  const d = JSON.parse(raw)
  check(d && typeof d === 'object' && !Array.isArray(d))
  if (!['upload', 'settings', 'frame'].includes(action))
    check(length < 64000, 'Unexpected file payload.', 413)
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
    await limit('redeem-' + (await hash(ip)), 30)
    const row = unwrap(
      await db
        .from('photos')
        .select('storage_path,download_expires_at,is_original,guest_download')
        .eq('download_token_hash', await hash(d.token))
        .maybeSingle(),
    )
    check(row && row.guest_download !== false, 'Invalid download link.', 404)
    const current = unwrap(
      await db
        .from('settings')
        .select('additional_settings')
        .eq('id', 1)
        .maybeSingle(),
    )
    check(
      current?.additional_settings?.[
        row.is_original ? 'downloadRaw' : 'downloadFramed'
      ] !== false,
      'Downloads disabled by the organizer.',
      403,
    )
    check(
      Date.parse(row.download_expires_at) > Date.now(),
      'This QR link has expired. Ask the event operator for a new one.',
      410,
    )
    await limit('link-' + (await hash(d.token)), 8)
    const ttl = Math.min(
      90,
      Math.floor((Date.parse(row.download_expires_at) - Date.now()) / 1000),
    )
    check(ttl > 0, 'This QR link has expired.', 410)
    return { url: await sign('photos', row.storage_path, ttl) }
  }
  if (action !== 'public') {
    const key = req.headers.get('x-device')
    check(key && validToken(key), 'Station provisioning required.', 401)
    const device = unwrap(
      await db
        .from('trusted_devices')
        .select('id,permissions,last_used_at,admin_hash,admin_until')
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
    if (action === 'adminStatus' || action === 'adminUnlock') {
      const record = unwrap(
        await db
          .from('booth_admin')
          .select('salt,digest')
          .eq('id', 1)
          .maybeSingle(),
      )
      if (action === 'adminStatus') return { setup: !record }
      await limit('admin-' + device.id, 6)
      check(
        typeof d.password === 'string' &&
          d.password.length >= 12 &&
          d.password.length <= 128,
        'Use 12–128 characters.',
      )
      if (!record) {
        check(d.setup === true, 'First-time password setup required.', 409)
        const salt = hex(crypto.getRandomValues(new Uint8Array(32)))
        const digest = await passwordDigest(d.password, salt)
        const { error } = await db
          .from('booth_admin')
          .insert({ id: 1, salt, digest })
        check(!error, 'Password setup failed. Refresh and try again.', 409)
      } else {
        check(
          !d.setup &&
            sameDigest(
              await passwordDigest(d.password, record.salt),
              record.digest,
            ),
          'Incorrect administrator password.',
          403,
        )
      }
      const session = hex(crypto.getRandomValues(new Uint8Array(32)))
      unwrap(
        await db
          .from('trusted_devices')
          .update({
            admin_hash: await hash(session),
            admin_until: new Date(Date.now() + 1800000).toISOString(),
          })
          .eq('id', device.id),
      )
      return { session }
    }
    if (!['config', 'verify', 'upload'].includes(action)) {
      const session = req.headers.get('x-admin')
      check(
        session &&
          validToken(session) &&
          Date.parse(device.admin_until) > Date.now() &&
          device.admin_hash === (await hash(session)),
        'Unlock management again.',
        403,
      )
    }
    if (['frame', 'settings', 'upload'].includes(action))
      await limit('upload-' + device.id, 30)
  }
  if (action === 'verify') return { ok: true }
  if (action === 'config' || action === 'public') {
    if (action === 'public') await limit('frames-' + (await hash(ip)), 60)
    const config = unwrap(
      await db.from('settings').select('*').eq('id', 1).maybeSingle(),
    )
    const settings = { ...config?.additional_settings }
    if (action === 'public') {
      delete settings.device
      delete settings.limit
    }
    let query = db.from('frames').select('*').order('id').limit(100)
    if (d.after) {
      check(validId(d.after))
      query = query.gt('id', d.after)
    }
    const page = unwrap(await query)
    const rows = page.filter((f) => !isLayout(f.id))
    const paths = rows
      .filter(
        (f) =>
          (action === 'config' || f.is_active) &&
          f.storage_path &&
          (!f.decoration.version ||
            d.versions?.[f.id] !== f.decoration.version),
      )
      .map((f) => f.storage_path)
    const signed = new Map<string, string>()
    if (paths.length) {
      const urls = unwrap(
        await db.storage.from('frames').createSignedUrls(paths, 600),
      )
      for (const url of urls) {
        if (url.path && url.signedUrl) signed.set(url.path, url.signedUrl)
      }
    }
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
        url: signed.get(f.storage_path) || null,
        cached:
          !!f.storage_path &&
          !!f.decoration.version &&
          d.versions?.[f.id] === f.decoration.version,
        unavailable:
          !!f.storage_path &&
          paths.includes(f.storage_path) &&
          !signed.has(f.storage_path),
      })
    }
    return {
      settings,
      frames,
      next: page.length === 100 ? page.at(-1)?.id : null,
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
        d.countdown <= 60 &&
        Number.isInteger(d.limit) &&
        d.limit > 0 &&
        d.limit <= 100000 &&
        [
          'saveRaw',
          'uploadRaw',
          'saveFramed',
          'downloadRaw',
          'downloadFramed',
        ].every((k) => d[k] === undefined || typeof d[k] === 'boolean'),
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
      await db.from('settings').upsert({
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
        asset_bytes: ['logo', 'background'].reduce((sum, key) => {
          const part = form.get(key)
          return sum + (part instanceof File ? part.size : 0)
        }, 0),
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
        'id,frame_name,frame_id,file_size,thumbnail_size,captures,capture_bytes,width,height,created_at,download_expires_at,is_original,guest_download,capture_group,capture_index,photo_sessions!inner(photo_count)',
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
        original: p.is_original,
        session: p.capture_group || p.id,
        index: p.capture_index,
        shareable: p.guest_download,
        frameId: p.frame_id,
        count: [p.photo_sessions].flat()[0].photo_count,
        size: p.file_size,
        thumbSize: p.thumbnail_size,
        captureCount: p.captures.length,
        captureBytes: p.capture_bytes,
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
  if (action === 'frame' || action === 'removeFrame')
    check(!isLayout(id), 'Default layouts are read-only.', 403)
  async function framePaths(): Promise<string[]> {
    const current = unwrap(
      await db
        .from('frames')
        .select('storage_path,thumbnail_path')
        .eq('id', id)
        .maybeSingle(),
    )
    return [current?.storage_path, current?.thumbnail_path].filter(Boolean)
  }
  if (action === 'frame') {
    check(
      checkSlots(d.slots) &&
        Number.isInteger(d.width) &&
        Number.isInteger(d.height) &&
        Math.min(d.width, d.height) >= 100 &&
        Math.max(d.width, d.height) <= 8192 &&
        d.width * d.height <= 24000000 &&
        typeof d.name === 'string' &&
        d.name.trim().length > 0 &&
        d.name.length <= 120 &&
        typeof d.layout === 'string' &&
        d.layout.length <= 80 &&
        typeof d.active === 'boolean',
    )
    const file = form.has('file')
      ? (await image(form, 'file', ['image/png'])).file
      : null
    const thumb = form.has('thumbnail')
      ? (await image(form, 'thumbnail', ['image/png'], 1000000)).file
      : null
    check(validId(d.version), 'Frame version required.')
    const prior = await framePaths()
    const prefix = id + '/' + d.version + '/'
    const artwork = file ? prefix + 'frame.png' : null
    const preview = thumb ? prefix + 'thumbnail.png' : null
    if (file && artwork && !prior.includes(artwork))
      await store('frames', artwork, file)
    if (thumb && preview && !prior.includes(preview))
      await store('frames', preview, thumb)
    unwrap(
      await db.from('frames').upsert({
        id,
        name: d.name,
        storage_path: artwork,
        thumbnail_path: preview,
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
    const obsolete = prior.filter(
      (path) => path !== artwork && path !== preview,
    )
    if (obsolete.length)
      unwrap(await db.storage.from('frames').remove(obsolete))
    return { ok: true }
  }
  if (action === 'removeFrame') {
    const paths = await framePaths()
    if (paths.length) unwrap(await db.storage.from('frames').remove(paths))
    unwrap(await db.from('frames').delete().eq('id', id))
    return { ok: true }
  }
  if (action === 'file') {
    const p = unwrap(
      await db
        .from('photos')
        .select('storage_path,thumbnail_path,captures')
        .eq('id', id)
        .single(),
    )
    if (d.capture !== undefined) {
      check(
        Number.isInteger(d.capture) &&
          d.capture >= 0 &&
          d.capture < p.captures.length,
        'Capture not found.',
        404,
      )
      return {
        url: await sign('photos', id + '/capture-' + d.capture + '.jpg'),
      }
    }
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
        .remove([
          id + '/final.jpg',
          id + '/original.png',
          id + '/thumbnail.jpg',
          ...Array.from(
            { length: 16 },
            (_, i) => id + '/capture-' + i + '.jpg',
          ),
        ]),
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
      return { expires: existing.download_expires_at }
    }
    const original = d.original === true
    check(
      !original ||
        (d.count === 1 &&
          Number.isInteger(d.index) &&
          d.index >= 0 &&
          d.index < 16 &&
          validId(d.session)),
      'Invalid original metadata.',
    )
    check(
      d.frameId !== '00000000-0000-4000-8000-00000000000e' || original,
      'Raw Photo requires an original.',
    )
    const { file, width, height } = await image(form, 'photo', [
      original ? 'image/png' : 'image/jpeg',
    ])
    const thumbInfo = await image(form, 'thumb', ['image/jpeg'], 1000000)
    const thumb = thumbInfo.file
    check(
      Math.max(thumbInfo.width, thumbInfo.height) <= 380 &&
        Math.min(width, height) >= 100 &&
        width === d.width &&
        height === d.height &&
        file.size === d.size,
      'Invalid print or thumbnail dimensions.',
    )
    const captures = []
    const count = d.captureCount ?? 0
    check(count === 0 || count === d.count, 'Capture count mismatch.')
    for (let i = 0; i < count; i++)
      captures.push(await image(form, 'capture' + i, ['image/jpeg'], 1000000))
    const capture_bytes = captures.reduce((sum, x) => sum + x.file.size, 0)
    check(
      Number.isSafeInteger(d.created) &&
        d.created > 0 &&
        d.created <= Date.now() + 86400000,
      'Invalid capture time.',
    )
    const frame_id = await frameRef(d.frameId)
    const policy = unwrap(
      await db
        .from('settings')
        .select('qr_expiration_days,additional_settings')
        .eq('id', 1)
        .maybeSingle(),
    )
    check(
      !count || policy?.additional_settings?.saveCaptures === true,
      'Enable individual capture backups in Settings and sync first.',
      409,
    )
    check(
      !original || policy?.additional_settings?.uploadRaw === true,
      'Raw uploads are disabled. Sync Settings first.',
      409,
    )
    const guest_download =
      d.shareable !== false &&
      policy?.additional_settings?.[
        original ? 'downloadRaw' : 'downloadFramed'
      ] !== false
    const deadline = expires(policy?.qr_expiration_days || 7)
    const created_at = new Date(d.created).toISOString()
    const reserved = unwrap(
      await db.rpc('kkc_reserve', {
        sid: id,
        frame: frame_id,
        count_shots: d.count,
        taken: created_at,
        digest,
        amount: file.size + thumb.size + capture_bytes,
      }),
    )
    check(
      reserved !== 'full',
      'Cloud storage budget reached. Your photo is still saved locally.',
      507,
    )
    check(
      reserved === 'reserved',
      'Session already reserved. Retry in a moment.',
      409,
    )
    const storage_path = id + (original ? '/original.png' : '/final.jpg'),
      thumbnail_path = id + '/thumbnail.jpg'
    try {
      await store('photos', storage_path, file)
      await store('photos', thumbnail_path, thumb)
      for (const [i, capture] of captures.entries())
        await store('photos', id + '/capture-' + i + '.jpg', capture.file)
      unwrap(
        await db.from('photos').insert({
          id,
          session_id: id,
          frame_id,
          frame_name: d.name,
          storage_path,
          thumbnail_path,
          file_name: 'KKC-' + id + (original ? '.png' : '.jpg'),
          is_original: original,
          guest_download,
          capture_group: original ? d.session : id,
          capture_index: original ? d.index : null,
          file_size: file.size,
          thumbnail_size: thumb.size,
          capture_bytes,
          captures: captures.map((capture, i) => ({
            path: id + '/capture-' + i + '.jpg',
            width: capture.width,
            height: capture.height,
            size: capture.file.size,
          })),
          width,
          height,
          download_token_hash: digest,
          download_expires_at: deadline,
          created_at,
        }),
      )
    } catch (error) {
      // Retain the reserved bytes for partially written objects until retry or deletion.
      await db
        .from('photo_sessions')
        .update({ lease_until: null })
        .eq('id', id)
        .eq('status', 'pending')
        .eq('upload_hash', digest)
      throw error
    }
    return { expires: deadline }
  }
  throw new Failure('Unknown action.')
}
export async function handler(req: Request) {
  const origin = req.headers.get('origin') || ''
  const allowed = (Deno.env.get('BOOTH_ORIGINS') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!allowed.includes(origin))
    return new Response('Origin denied', { status: 403 })
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'apikey,x-device,x-admin,content-type',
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
    if (e instanceof SyntaxError)
      return Response.json(
        { error: 'Malformed request.' },
        { headers, status: 400 },
      )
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
}
