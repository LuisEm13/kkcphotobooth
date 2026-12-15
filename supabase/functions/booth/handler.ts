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
  {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          signal: init?.signal
            ? AbortSignal.any([init.signal, AbortSignal.timeout(30000)])
            : AbortSignal.timeout(30000),
        }),
    },
  },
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
  const storage = db.storage.from(bucket)
  const { error } = await storage.upload(path, file, {
    upsert: bucket === 'assets',
    contentType: file.type,
    cacheControl: '0',
  })
  if (!error) return
  // A lost response or partial upload may leave an immutable object. Only
  // accept an identical retry, never overwrite a different photo.
  if (!/duplicate|already exists/i.test(error.message)) throw error
  const previous = unwrap(await storage.download(path))
  const fingerprint = async (b: Blob) =>
    hex(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', await b.arrayBuffer()),
      ),
    )
  check(
    previous.size === file.size &&
      (await fingerprint(previous)) === (await fingerprint(file)),
    'Storage path already in use.',
    409,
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
// Use the same allowlist for stored settings and the guest-facing response.
// Station preferences and authentication data never belong in event settings.
const eventFields = new Set([
  'event',
  'date',
  'title',
  'message',
  'greeting',
  'theme',
  'frame',
  'layout',
  'lock',
  'change',
  'countdown',
  'delay',
  'retake',
  'allowFilters',
  'filter',
  'flash',
  'animations',
  'beep',
  'shutter',
  'music',
  'volume',
  'upload',
  'quality',
  'uploadRaw',
  'saveFramed',
  'downloadRaw',
  'downloadFramed',
  'sync',
  'limit',
  'days',
  'printing',
  'autoReturn',
  'timeout',
  'logoVersion',
  'backgroundVersion',
  'saveCaptures',
])
function eventSettings(data: Record<string, unknown>) {
  for (const key of Object.keys(data))
    if (!eventFields.has(key)) delete data[key]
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
  // Limit large bodies before parsing multipart data, including requests
  // with forged action names. Never trust the publishable key as a user ID.
  if (length > 64000) await limit('large-' + (await hash(ip)), 60)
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
    const digest = await hash(d.token)
    const row = unwrap(
      await db
        .from('photos')
        .select('storage_path,download_expires_at,is_original,guest_download')
        .eq('download_token_hash', digest)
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
    await limit('link-' + digest, 8)
    const ttl = Math.min(
      90,
      Math.floor((Date.parse(row.download_expires_at) - Date.now()) / 1000),
    )
    check(ttl > 0, 'This QR link has expired.', 410)
    return { url: await sign('photos', row.storage_path, ttl) }
  }
  const session = req.headers.get('x-admin')
  const deviceKey = req.headers.get('x-device')
  const randomSecret = () => hex(crypto.getRandomValues(new Uint8Array(32)))
  const loginLimit = async () => {
    await limit('admin-ip-' + (await hash(ip)), 6)
    await limit('admin-global', 40)
  }
  async function station(permission: string) {
    check(
      deviceKey && validToken(deviceKey),
      'Station provisioning required.',
      401,
    )
    const device = unwrap(
      await db
        .from('trusted_devices')
        .select('id,permissions,last_used_at')
        .eq('credential_hash', await hash(deviceKey))
        .eq('is_active', true)
        .gt('expires_at', now())
        .maybeSingle(),
    )
    check(device, 'Station access expired or revoked.', 401)
    check(device.permissions.includes(permission), 'Permission denied.', 403)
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
    return device.id
  }
  function validatePassword(password: unknown): asserts password is string {
    check(
      typeof password === 'string' &&
        password.length >= 12 &&
        password.length <= 128,
      'Use 12–128 characters.',
    )
  }
  if (action === 'adminStatus' || action === 'adminUnlock') {
    if (action === 'adminUnlock') await loginLimit()
    const record = unwrap(
      await db
        .from('booth_admin')
        .select('salt,digest')
        .eq('id', 1)
        .maybeSingle(),
    )
    if (action === 'adminStatus') return { setup: !record }
    validatePassword(d.password)
    let expected = record?.digest
    if (!record) {
      check(d.setup === true, 'First-time password setup required.', 409)
      // A public visitor cannot claim the first password. An organizer
      // invite can bootstrap it without registering this browser.
      if (validToken(d.invite)) {
        const invite = unwrap(
          await db
            .from('station_invites')
            .delete()
            .eq('code_hash', await hash(d.invite))
            .gt('expires_at', now())
            .select('code_hash')
            .maybeSingle(),
        )
        check(invite, 'Invalid or expired setup code.', 403)
      } else await station('manage')
      const salt = randomSecret()
      expected = await passwordDigest(d.password, salt)
      const { error } = await db
        .from('booth_admin')
        .insert({ id: 1, salt, digest: expected })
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
    const secret = randomSecret()
    check(
      unwrap(
        await db.rpc('kkc_start_admin', {
          expected,
          session_hash: await hash(secret),
        }),
      ),
      'Password changed. Unlock again.',
      403,
    )
    return { session: secret }
  }
  if (action === 'upload') {
    await limit('uploads-ip-' + (await hash(ip)), 40)
    await limit('uploads-global', 120)
  } else if (action === 'verify' || (action === 'config' && !session)) {
    await station('upload')
  } else if (action !== 'public') {
    const locked = 'Unlock management again.'
    check(session && validToken(session), locked, 403)
    const session_hash = await hash(session)
    const sessions = db.from('admin_sessions')
    if (action === 'adminLock') {
      unwrap(await sessions.delete().eq('token_hash', session_hash))
      return { ok: true }
    }
    // Background refresh must never keep an unattended device unlocked.
    const passive = ['config', 'adminCheck', 'gallery', 'thumbnails'].includes(
      action,
    )
    const active = unwrap(
      await (
        passive
          ? sessions.select('last_active')
          : sessions.update({ last_active: now() }).select('last_active')
      )
        .eq('token_hash', session_hash)
        .gt('last_active', new Date(Date.now() - 900000).toISOString()),
    )
    check(active.length === 1, locked, 403)
    if (action === 'adminCheck' || action === 'adminTouch') return { ok: true }
    if (action === 'changePassword') {
      await loginLimit()
      validatePassword(d.current)
      validatePassword(d.password)
      const record = unwrap(
        await db.from('booth_admin').select('salt,digest').eq('id', 1).single(),
      )
      check(
        sameDigest(await passwordDigest(d.current, record.salt), record.digest),
        'Incorrect administrator password.',
        403,
      )
      check(d.current !== d.password, 'Choose a different password.')
      const salt = randomSecret()
      check(
        unwrap(
          await db.rpc('kkc_change_password', {
            session_hash,
            expected: record.digest,
            new_salt: salt,
            new_digest: await passwordDigest(d.password, salt),
          }),
        ),
        locked,
        403,
      )
      return { ok: true }
    }
    if (action === 'devices') {
      const devices = unwrap(
        await db
          .from('trusted_devices')
          .select('id,device_name,last_used_at,expires_at')
          .eq('is_active', true)
          .gt('expires_at', now())
          .order('created_at', { ascending: false }),
      )
      return { devices }
    }
    if (action === 'invite') {
      await limit('invites-' + session_hash, 6)
      check(
        typeof d.name === 'string' &&
          d.name.trim().length > 0 &&
          d.name.length <= 80,
      )
      const code = randomSecret()
      unwrap(
        await db
          .from('station_invites')
          .insert({ device_name: d.name.trim(), code_hash: await hash(code) }),
      )
      return { code }
    }
    if (action === 'revoke') {
      check(validId(d.id))
      unwrap(
        await db
          .from('trusted_devices')
          .update({ is_active: false })
          .eq('id', d.id),
      )
      return { ok: true }
    }
    if (['frame', 'settings'].includes(action))
      await limit('changes-' + session_hash, 30)
  }
  if (action === 'verify') return { ok: true }
  if (action === 'config' || action === 'public') {
    if (action === 'public') await limit('frames-' + (await hash(ip)), 60)
    const revision = unwrap(
      await db.from('booth_revision').select('version').eq('id', 1).single(),
    ).version
    if (!d.after && d.revision === revision) return { unchanged: true }
    const config = unwrap(
      await db
        .from('settings')
        .select('additional_settings,logo_path,background_path,updated_at')
        .eq('id', 1)
        .maybeSingle(),
    )
    const settings = { ...config?.additional_settings }
    eventSettings(settings)
    if (action === 'public') {
      delete settings.limit
    }
    let query = db
      .from('frames')
      .select(
        'id,name,file_size,width,height,layout_type,slot_configuration,is_active,decoration,storage_path',
      )
      .order('id')
      .limit(100)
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
    const requested = new Set(paths)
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
        storageBytes: f.file_size,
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
          requested.has(f.storage_path) &&
          !signed.has(f.storage_path),
      })
    }
    return {
      revision,
      settingsVersion: config?.updated_at,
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
    const expected = d.settingsVersion,
      mutation = d.mutation
    if (mutation !== undefined) check(validId(mutation))
    if (expected !== undefined)
      check(
        typeof expected === 'string' && Number.isFinite(Date.parse(expected)),
      )
    eventSettings(d)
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
        Number.isFinite(d.quality) &&
        d.quality >= 0.6 &&
        d.quality <= 1 &&
        Number.isInteger(d.days) &&
        d.days >= 1 &&
        d.days <= 365 &&
        [
          'upload',
          'uploadRaw',
          'saveFramed',
          'downloadRaw',
          'downloadFramed',
        ].every((k) => d[k] === undefined || typeof d[k] === 'boolean'),
    )
    const before = unwrap(
      await db
        .from('settings')
        .select(
          'logo_path,background_path,additional_settings,updated_at,default_frame_id',
        )
        .eq('id', 1)
        .maybeSingle(),
    )
    if (mutation && before?.additional_settings?.mutation === mutation) {
      return { ok: true, settingsVersion: before.updated_at }
    }
    const conflict =
      'Event settings changed on another device. Review the pending edit in Storage.'
    if (expected) check(before?.updated_at === expected, conflict, 412)
    async function asset(key: 'logo' | 'background') {
      if (!form.has(key)) return null
      const previous =
        before?.[key === 'logo' ? 'logo_path' : 'background_path']
      const path = mutation ? key + 's/' + mutation : key + 's/event'
      if (
        before?.[key === 'logo' ? 'logo_path' : 'background_path'] &&
        before.additional_settings[key + 'Version'] === d[key + 'Version']
      )
        return previous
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
    const record = {
      id: 1,
      event_name: d.event,
      event_date: d.date || null,
      welcome_message: d.message,
      countdown_duration: d.countdown,
      capture_delay: d.delay,
      default_frame_id: ref,
      default_layout: d.layout,
      camera_preferences: {},
      shutter_sound_enabled: d.shutter,
      countdown_sound_enabled: d.beep,
      flash_enabled: d.flash,
      automatic_upload_enabled: d.upload,
      image_quality: d.quality,
      selected_theme: d.theme,
      logo_path,
      background_path,
      qr_expiration_days: d.days,
      additional_settings: { ...d, mutation },
      asset_bytes: ['logo', 'background'].reduce((sum, key) => {
        const part = form.get(key)
        return sum + (part instanceof File ? part.size : 0)
      }, 0),
      updated_at: now(),
    }
    // Serialize edits against the version the operator actually loaded.
    const saved = unwrap(
      await (
        before
          ? db
              .from('settings')
              .update(record)
              .eq('id', 1)
              .eq('updated_at', before.updated_at)
          : db.from('settings').insert(record)
      ).select('updated_at'),
    )
    if (!saved.length) {
      // A concurrent save won. Its immutable asset paths must not be removed.
      const latest = unwrap(
        await db
          .from('settings')
          .select('additional_settings,updated_at')
          .eq('id', 1)
          .single(),
      )
      if (mutation && latest.additional_settings?.mutation === mutation)
        return { ok: true, settingsVersion: latest.updated_at }
      const unused = [logo_path, background_path].filter(
        (p) => mutation && p?.endsWith('/' + mutation),
      ) as string[]
      if (unused.length) unwrap(await db.storage.from('assets').remove(unused))
      throw new Failure(conflict, 412)
    }
    if (before?.default_frame_id !== ref)
      unwrap(await db.rpc('kkc_default', { chosen: ref }))
    const obsolete = [
      before?.logo_path !== logo_path && before?.logo_path,
      before?.background_path !== background_path && before?.background_path,
    ].filter(Boolean) as string[]
    if (obsolete.length)
      unwrap(await db.storage.from('assets').remove(obsolete))
    return { ok: true, settingsVersion: saved[0].updated_at }
  }
  if (action === 'exportFiles' || action === 'thumbnails') {
    const thumbs = action === 'thumbnails'
    check(
      Array.isArray(d.ids) &&
        d.ids.length > 0 &&
        d.ids.length <= 16 &&
        d.ids.every(validId) &&
        new Set(d.ids).size === d.ids.length,
    )
    const rows = unwrap(
      await db
        .from('photos')
        .select('id,storage_path,thumbnail_path')
        .in('id', d.ids),
    )
    check(
      rows.length === d.ids.length,
      'An image is no longer available. Refresh the gallery.',
      404,
    )
    const paths = rows.map((p) => (thumbs ? p.thumbnail_path : p.storage_path))
    check(paths.every(Boolean), 'Image unavailable.', 404)
    const signed = unwrap(
      await db.storage.from('photos').createSignedUrls(paths, 180),
    )
    const urls = Object.fromEntries(
      signed.map((item) => [item.path, item.signedUrl]),
    )
    check(
      paths.every((path) => urls[path]),
      'Could not prepare the selected photos.',
      404,
    )
    return {
      files: Object.fromEntries(rows.map((row, i) => [row.id, urls[paths[i]]])),
    }
  }
  if (action === 'gallery') {
    // Read before page one. Writes racing pagination invalidate the next poll.
    const revision = !d.after
      ? unwrap(
          await db
            .from('booth_revision')
            .select('gallery_version')
            .eq('id', 1)
            .single(),
        ).gallery_version
      : undefined
    if (revision && d.revision === revision) return { unchanged: true }
    let query = db
      .from('photos')
      .select(
        'id,photo_type,session_id,source_frame_id,frame_name,frame_id,file_size,thumbnail_size,captures,capture_bytes,width,height,created_at,download_expires_at,is_original,guest_download,capture_group,capture_index,photo_sessions!inner(photo_count)',
      )
      .order('id')
      .limit(200)
    if (d.after) {
      check(validId(d.after))
      query = query.gt('id', d.after)
    }
    const rows = unwrap(await query)
    return {
      revision,
      thumbnails: true,
      items: rows.map((p) => ({
        id: p.id,
        name: p.frame_name,
        original: p.is_original,
        photoType: p.photo_type,
        session: p.capture_group || p.session_id,
        index: p.capture_index,
        shareable: p.guest_download,
        frameId: p.source_frame_id || p.frame_id,
        count: p.is_original ? 1 : [p.photo_sessions].flat()[0].photo_count,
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
    const row = unwrap(
      await db
        .from('photos')
        .select('storage_path,thumbnail_path,captures')
        .eq('id', id)
        .maybeSingle(),
    )
    if (row) {
      const paths = [
        row.storage_path,
        row.thumbnail_path,
        ...row.captures.map((c: { path: string }) => c.path),
      ]
      unwrap(await db.storage.from('photos').remove(paths))
      unwrap(await db.from('photos').delete().eq('id', id))
    } else {
      // Explicit cancellation of a partial upload. Never touch siblings.
      const partial = unwrap(
        await db
          .from('photo_uploads')
          .select('group_id,lease_until,amount')
          .eq('id', id)
          .maybeSingle(),
      )
      if (partial?.amount) {
        check(
          !partial.lease_until || Date.parse(partial.lease_until) <= Date.now(),
          'Upload is still in progress. Please retry.',
          409,
        )
        const cancelled = unwrap(
          await db
            .from('photo_uploads')
            .update({ deleted: true })
            .eq('id', id)
            .or('lease_until.is.null,lease_until.lt.' + now())
            .select('id'),
        )
        check(
          cancelled.length === 1,
          'Upload status changed. Refresh and retry.',
          409,
        )
        const paths = ['raw', 'framed'].flatMap((kind) =>
          ['.jpg', '.png', '.thumb.jpg'].map(
            (ext) => kind + '/' + partial.group_id + '/' + id + ext,
          ),
        )
        unwrap(await db.storage.from('photos').remove(paths))
        unwrap(
          await db
            .from('photo_uploads')
            .update({ amount: 0 })
            .eq('id', id)
            .eq('deleted', true),
        )
      }
    }
    return { ok: true }
  }
  if (action === 'upload') {
    check(
      validToken(d.token) &&
        validToken(d.sessionKey) &&
        d.sessionKey !== d.token &&
        Number.isInteger(d.count) &&
        d.count > 0 &&
        d.count <= 16 &&
        typeof d.name === 'string' &&
        d.name.trim().length > 0 &&
        d.name.length <= 120 &&
        !/[\x00-\x1f]/.test(d.name),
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
    check(d.original === undefined || typeof d.original === 'boolean')
    const original = d.original === true
    const group = d.session ?? id
    const photoType = original ? 'raw' : 'framed'
    check(
      validId(group) &&
        (original || group === id) &&
        (!d.photoType || d.photoType === photoType),
      'Invalid session or photo type.',
    )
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
    const count = d.captureCount ?? 0
    check(
      count === 0 || (!original && count === d.count),
      'Capture count mismatch.',
    )
    const fields = new Set([
      'action',
      'data',
      'photo',
      'thumb',
      ...Array.from({ length: count }, (_, i) => 'capture' + i),
    ])
    for (const name of form.keys())
      check(fields.delete(name), 'Unexpected upload field.')
    check(!fields.size, 'Missing upload field.')
    const { file, width, height } = await image(form, 'photo', [
      'image/jpeg',
      ...(original ? ['image/png'] : []),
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
      !original || policy?.additional_settings?.uploadRaw !== false,
      'Raw uploads are disabled. Sync Settings first.',
      409,
    )
    check(
      original ||
        (policy?.additional_settings?.upload !== false &&
          policy?.additional_settings?.saveFramed !== false),
      'Framed uploads are disabled. Sync Settings first.',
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
      await db.rpc('kkc_reserve_guest_photo', {
        session_digest: await hash(d.sessionKey),
        slot_in: original ? d.index : -1,
        legacy_digest: validToken(d.legacyToken)
          ? await hash(d.legacyToken)
          : null,
        pid: id,
        group_id_in: group,
        frame: frame_id,
        count_shots: original ? d.index + 1 : d.count,
        taken: created_at,
        digest_in: digest,
        amount_in: file.size + thumb.size + capture_bytes,
      }),
    )
    check(
      reserved !== 'conflict',
      'Upload conflicts with an existing photo or session.',
      422,
    )
    check(reserved !== 'deleted', 'Photo was deleted by an administrator.', 410)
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
    const prefix = photoType + '/' + group + '/' + id
    const ext = file.type === 'image/png' ? '.png' : '.jpg'
    const storage_path = prefix + ext,
      thumbnail_path = prefix + '.thumb.jpg'
    try {
      await store('photos', storage_path, file)
      await store('photos', thumbnail_path, thumb)
      for (const [i, capture] of captures.entries())
        await store('photos', id + '/capture-' + i + '.jpg', capture.file)
      unwrap(
        await db.from('photos').insert({
          id,
          session_id: group,
          photo_type: photoType,
          source_frame_id: d.frameId,
          frame_id,
          frame_name: d.name,
          storage_path,
          thumbnail_path,
          file_name: 'KKC-' + id + ext,
          is_original: original,
          guest_download,
          capture_group: group,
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
        .from('photo_uploads')
        .update({ lease_until: null })
        .eq('id', id)
        .eq('digest', digest)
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
