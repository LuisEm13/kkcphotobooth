// Real Edge handler and SDK with in-memory HTTP responses. No network permissions.
import assert from 'node:assert/strict'
import { hash } from '../supabase/functions/booth/validation.js'
const origin = 'https://kkc.invalid',
  key = 'sb_publishable_test',
  device = 'c'.repeat(64)
Deno.env.set('BOOTH_ORIGINS', origin)
Deno.env.set('SUPABASE_URL', 'https://project.invalid')
Deno.env.set(
  'SUPABASE_SECRET_KEYS',
  JSON.stringify({ default: 'sb_secret_fixture' }),
)
Deno.env.set('SUPABASE_PUBLISHABLE_KEYS', JSON.stringify({ default: key }))
const { handler } = await import('../supabase/functions/booth/handler.ts')
const make = (s: string, type: string) =>
  new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))], { type })
const png = make(
  'iVBORw0KGgoAAAANSUhEUgAAAHgAAAB4CAYAAAA5ZDbSAAAACXBIWXMAAAPoAAAD6AG1e1JrAAABwElEQVR4nO3VsQ0AQQwCwe3a7X8Dl1t6T0COzGJqivrvDdYNUAIGQRoMgrzoOTgJ6wYoAYMgDQZBXvQcnIR1A5SAQZAGgyAveg5OwroBSsAgSINBkBc9Bydh3QAlYBCkwSDIi56Dk7BugBIwCNJgEORFz8FJWDdACRgEaTAI8qLn4CSsG6AEDII0GAR50XNwEtYNUAIGQRoMgrzoOTgJ6wYoAYMgDQZBXvQcnIR1A5SAQZAGgyAveg5OwroBSsAgSINBkBc9Bydh3QAlYBCkwSDIi56Dk7BugBIwCNJgEORFz8FJWDdACRgEaTAI8qLn4CSsG6AEDII0GAR50XNwEtYNUAIGQRoMgrzoOTgJ6wYoAYMgDQZBXvQcnIR1A5SAQZAGgyAveg5OwroBSsAgSINBkBc9Bydh3QAlYBCkwSDIi56Dk7BugBIwCNJgEORFz8FJWDdACRgEaTAI8qLn4CSsG6AEDII0GAR50XNwEtYNUAIGQRoMgrzoOTgJ6wYoAYMgDQZBXvQcnIR1A5SAQZAGgyAveg5OwroBSsAgSINBkBc9Bydh3QAlYBCkwSDIi56Dk7BugBIwCNJgEPS6wQdwBidHgTdvDwAAAABJRU5ErkJggg==',
  'image/png',
)
const jpg = make(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAB4AHgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB//9k=',
  'image/jpeg',
)
const id = crypto.randomUUID(),
  frameId = crypto.randomUUID(),
  token = 'f'.repeat(64)
const deviceDigest = await hash(device)
let photo: Record<string, string> | undefined
let permissions = ['manage', 'upload']
let allow = true
let blockedWindow = ''
let adminRecord: Record<string, string> | undefined
let session = ''
const sessions = new Set<string>()
let galleryReads = 0
let adminWrites = 0
let uploadRaw = false
let downloadRaw = true
const uploads: string[] = []
const removed: string[] = []
let storedFrame:
  { id: string; storage_path: string; thumbnail_path: string } | undefined
const signed: string[] = []
const json = Response.json.bind(Response)
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init)
  const url = new URL(req.url),
    path = url.pathname
  assert.equal(url.hostname, 'project.invalid')
  if (path.endsWith('rpc/kkc_rate')) {
    const { k, ceiling } = await req.json()
    if (k.startsWith('uploads-ip-')) assert.equal(ceiling, 40)
    if (k === 'uploads-global') assert.equal(ceiling, 120)
    return json(allow && !(blockedWindow && k.startsWith(blockedWindow)))
  }
  if (path.endsWith('booth_revision'))
    return json({ version: 'test-revision', gallery_version: 'gallery-test' })
  if (path.endsWith('rpc/kkc_reserve_guest_photo')) return json('reserved')
  if (path.endsWith('rpc/kkc_start_admin')) {
    const { session_hash, expected } = await req.json()
    if (adminRecord?.digest !== expected) return json(false)
    sessions.add(session_hash)
    return json(true)
  }
  if (path.endsWith('rpc/kkc_change_password')) {
    const { session_hash, expected, new_salt, new_digest } = await req.json()
    if (!sessions.has(session_hash) || expected !== adminRecord?.digest)
      return json(false)
    sessions.clear()
    adminRecord = { salt: new_salt, digest: new_digest }
    return json(true)
  }
  if (path.endsWith('admin_sessions')) {
    if (req.method === 'PATCH') adminWrites++
    const key = url.searchParams.get('token_hash')?.slice(3) || ''
    if (req.method === 'DELETE') {
      sessions.delete(key)
      return json([])
    }
    assert.ok(url.searchParams.get('last_active')?.startsWith('gt.'))
    return json(
      sessions.has(key) ? [{ last_active: new Date().toISOString() }] : [],
    )
  }
  if (path.endsWith('booth_admin')) {
    if (req.method === 'POST') {
      adminRecord = await req.json()
      return json({})
    }
    return json(
      req.headers.get('accept')?.includes('vnd.pgrst.object')
        ? adminRecord
        : adminRecord
          ? [adminRecord]
          : [],
    )
  }
  if (path.endsWith('trusted_devices')) {
    if (req.method === 'PATCH') {
      return json({})
    }
    const found =
      url.searchParams.get('credential_hash') === 'eq.' + deviceDigest &&
      url.searchParams.get('is_active') === 'eq.true' &&
      url.searchParams.get('expires_at')?.startsWith('gt.')
    return json(
      found
        ? [
            {
              id,
              permissions,
              last_used_at: new Date().toISOString(),
            },
          ]
        : [],
    )
  }
  if (path.endsWith('settings'))
    return json([
      {
        qr_expiration_days: 2,
        additional_settings: {
          saveCaptures: true,
          device: 'private',
          uploadRaw,
          downloadRaw,
        },
      },
    ])
  if (path.endsWith('/rest/v1/frames')) {
    if (req.method === 'POST') {
      storedFrame = await req.json()
      return json({})
    }
    if (req.method === 'DELETE') {
      storedFrame = undefined
      return json({})
    }
    if (url.searchParams.get('select') === 'storage_path,thumbnail_path')
      return json(storedFrame ? [storedFrame] : [])
    if (url.searchParams.has('id')) return json([{ id: frameId }])
    if (req.method === 'GET')
      return json([
        { id: '00000000-0000-4000-8000-000000000006', is_active: true },
        ...(storedFrame ? [storedFrame] : []),
        {
          id: crypto.randomUUID(),
          is_active: false,
          storage_path: 'disabled.png',
        },
      ])
    return json({})
  }
  if (path.endsWith('photos') && path.includes('/rest/')) {
    if (req.method === 'POST') {
      photo = await req.json()
      return json({})
    }
    if (url.searchParams.get('select')?.includes('photo_sessions!inner')) {
      galleryReads++
      return json([{ ...photo, photo_sessions: { photo_count: 1 } }])
    }
    const query = url.searchParams.get('download_token_hash')
    return json(
      photo &&
        (!url.searchParams.has('id') ||
          url.searchParams.get('id') === 'in.(' + photo.id + ')' ||
          url.searchParams.get('id') === 'eq.' + photo.id) &&
        (!query || query === 'eq.' + photo.download_token_hash)
        ? [photo]
        : [],
    )
  }
  if (path.endsWith('object/sign/frames')) {
    const { paths } = await req.json()
    assert.ok(storedFrame)
    assert.deepEqual(paths, [storedFrame.storage_path])
    return json(
      paths.map((path: string) => ({ path, signedURL: '/signed/' + path })),
    )
  }
  if (path.endsWith('object/sign/photos')) {
    const { paths } = await req.json()
    return json(
      paths.map((path: string) => ({ path, signedURL: '/signed/' + path })),
    )
  }
  if (path.includes('object/sign/photos/')) {
    signed.push(path)
    return json({ signedURL: '/signed/final.jpg' })
  }
  if (path.includes('/storage/v1/object/')) {
    if (req.method === 'DELETE') {
      removed.push(...(await req.json()).prefixes)
      return json([])
    }
    uploads.push(path)
    return json({ Key: path })
  }
  throw Error('Unexpected request ' + path)
}
async function call(
  action: string,
  data: object = {},
  files: Record<string, Blob> = {},
  secret = '',
  apiKey = key,
) {
  const form = new FormData()
  form.set('action', action)
  form.set('data', JSON.stringify(data))
  for (const [k, v] of Object.entries(files)) form.set(k, v)
  const req = new Request(origin, {
    method: 'POST',
    headers: { origin, apikey: apiKey, 'x-device': secret, 'x-admin': session },
    body: form,
  })
  req.headers.set(
    'content-length',
    String((await req.clone().arrayBuffer()).byteLength),
  )
  return handler(req)
}
Deno.test(
  'private operations deny guests, revoked credentials, wrong keys, rate excess and missing permissions',
  async () => {
    for (const action of [
      'file',
      'gallery',
      'exportFiles',
      'thumbnails',
      'renew',
      'settings',
      'delete',
      'frame',
      'removeFrame',
    ])
      assert.equal((await call(action)).status, 403)
    assert.equal((await call('gallery', {}, {}, 'b'.repeat(64))).status, 403)
    assert.equal((await call('public', {}, {}, '', 'invalid')).status, 403)
    permissions = ['upload']
    assert.equal((await call('frame', {}, {}, device)).status, 403)
    permissions = ['manage', 'upload']
    allow = false
    assert.equal((await call('public')).status, 429)
    allow = true
  },
)
Deno.test(
  'guest uploads have separate IP, global, body and photo limits before storage',
  async () => {
    const before = uploads.length
    for (const window of ['uploads-ip-', 'uploads-global']) {
      blockedWindow = window
      assert.equal((await call('upload')).status, 429)
    }
    blockedWindow = 'large-'
    const data = {
      id: crypto.randomUUID(),
      frameId,
      count: 1,
      token,
      sessionKey: '8'.repeat(64),
      name: 'Test',
      width: 120,
      height: 120,
      size: jpg.size,
      created: Date.now(),
    }
    const large = new Blob([new Uint8Array(65536)], { type: 'image/jpeg' })
    assert.equal(
      (await call('upload', data, { photo: large, thumb: jpg })).status,
      429,
    )
    blockedWindow = ''
    const oversize = new Blob([new Uint8Array(12000001)], {
      type: 'image/jpeg',
    })
    assert.equal(
      (await call('upload', data, { photo: oversize, thumb: jpg })).status,
      400,
    )
    assert.equal(
      (
        await call(
          'upload',
          { ...data, sessionKey: '' },
          { photo: jpg, thumb: jpg },
        )
      ).status,
      400,
    )
    assert.equal(
      (
        await call(
          'upload',
          { ...data, token: data.sessionKey },
          { photo: jpg, thumb: jpg },
        )
      ).status,
      400,
    )
    assert.equal(uploads.length, before)
  },
)

Deno.test(
  'only active artwork is published, valid PNG uploads accepted, mislabeled images rejected',
  async () => {
    const password = 'fixture-only-Event'
    assert.equal((await call('gallery', {}, {}, device)).status, 403)
    assert.equal(
      (await call('adminUnlock', { password, setup: true })).status,
      401,
    )
    assert.deepEqual(await (await call('adminStatus', {}, {}, device)).json(), {
      setup: true,
    })
    const setupResponse = await call(
      'adminUnlock',
      { setup: true, password },
      {},
      device,
    )
    assert.equal(setupResponse.status, 200)
    assert.ok(adminRecord?.digest && adminRecord.digest !== password)
    assert.equal(
      (await call('adminUnlock', { password: password + 'wrong' }, {}, device))
        .status,
      403,
    )
    assert.equal(
      (await call('adminUnlock', { setup: true, password }, {}, device)).status,
      403,
    )
    session = (await (await call('adminUnlock', { password })).json()).session
    const data = {
      id: frameId,
      width: 120,
      height: 120,
      name: 'Frame',
      layout: 'Custom',
      active: true,
      version: crypto.randomUUID(),
      slots: [{ x: 0, y: 0, w: 105, h: 105, angle: 0, radius: 0 }],
    }
    assert.equal(
      (
        await call(
          'frame',
          data,
          { file: new Blob([jpg], { type: 'image/png' }) },
          device,
        )
      ).status,
      400,
    )
    const layout = { ...data, id: '00000000-0000-4000-8000-000000000001' }
    assert.equal(
      (await call('frame', layout, { file: png }, device)).status,
      403,
    )
    assert.equal((await call('removeFrame', layout, {}, device)).status, 403)
    assert.equal((await call('frame', data, { file: png })).status, 200)
    assert.ok(
      uploads.includes(
        '/storage/v1/object/frames/' +
          frameId +
          '/' +
          data.version +
          '/frame.png',
      ),
    )
    const config = await (await call('public')).json()
    assert.equal(config.frames.length, 1)
    assert.equal(config.settings.device, undefined)
    const stale = await call('settings', {
      event: 'Old settings',
      frame: frameId,
      countdown: 3,
      limit: 1000,
      quality: 0.9,
      days: 2,
      settingsVersion: '2025-01-01T00:00:00.000Z',
      mutation: crypto.randomUUID(),
    })
    assert.equal(stale.status, 412)
    assert.ok(config.frames[0].url.includes('frame.png'))
    const first = storedFrame?.storage_path
    const edit = { ...data, version: crypto.randomUUID(), name: 'Renamed' }
    assert.equal(
      (await call('frame', edit, { file: png, thumbnail: png }, device)).status,
      200,
    )
    assert.notEqual(storedFrame?.storage_path, first)
    assert.deepEqual(removed, [first])
    const before = uploads.length
    assert.equal(
      (await call('frame', edit, { file: png, thumbnail: png }, device)).status,
      200,
    )
    assert.equal(uploads.length, before)
    const paths = [storedFrame?.storage_path, storedFrame?.thumbnail_path]
    assert.equal(
      (await call('removeFrame', { id: frameId }, {}, device)).status,
      200,
    )
    assert.deepEqual(removed, [first, ...paths])
  },
)
Deno.test(
  'metadata uses digests, optional captures stay private, repeated requests reuse the same final image',
  async () => {
    const data = {
      id,
      frameId,
      name: 'KKC',
      width: 120,
      height: 120,
      count: 1,
      created: Date.now(),
      size: jpg.size,
      token,
      captureCount: 1,
      sessionKey: '8'.repeat(64),
    }
    const files = { photo: jpg, thumb: jpg, capture0: jpg }
    const admin = session
    session = ''
    assert.equal(
      (await call('upload', data, { ...files, extra: jpg })).status,
      400,
    )
    assert.equal(
      (await call('upload', data, { ...files, photo: png })).status,
      400,
    )
    assert.equal((await call('upload', data, files)).status, 200)
    session = admin
    assert.equal(photo?.download_token_hash, await hash(token))
    assert.equal(photo?.capture_bytes, jpg.size)
    assert.equal((await call('upload', data, files, device)).status, 200)
    assert.equal(photo?.photo_type, 'framed')
    assert.equal(photo?.session_id, id)
    const thumbs = await call('thumbnails', { ids: [id] })
    assert.equal(thumbs.status, 200)
    const links = await thumbs.json()
    assert.ok(links.files[id].endsWith(photo?.thumbnail_path))
    assert.notEqual(photo?.storage_path, photo?.thumbnail_path)
    assert.equal((await call('thumbnails', { ids: [id, id] })).status, 400)
    assert.equal(
      uploads.filter((p) => p.endsWith('/framed/' + id + '/' + id + '.jpg'))
        .length,
      1,
    )
    assert.equal((await call('redeem', { token: '0'.repeat(64) })).status, 404)
    assert.equal((await call('redeem', { token, capture: 0 })).status, 200)
    assert.deepEqual(signed, [
      '/storage/v1/object/sign/photos/framed/' + id + '/' + id + '.jpg',
    ])
    if (photo) photo.download_expires_at = '2000-01-01T00:00:00Z'
    assert.equal((await call('redeem', { token })).status, 410)
    assert.equal(signed.length, 1)
  },
)
Deno.test(
  'originals respect opt-out and QR checks current and saved permissions',
  async () => {
    const raw = {
      id: crypto.randomUUID(),
      frameId: '00000000-0000-4000-8000-00000000000e',
      name: 'Original',
      sessionKey: '8'.repeat(64),
      index: 0,
      original: true,
      session: id,
      count: 1,
      size: png.size,
      width: 120,
      height: 120,
      token: '9'.repeat(64),
      created: Date.now(),
    }
    const files = { photo: png, thumb: jpg }
    assert.equal((await call('upload', raw, files, device)).status, 409)
    uploadRaw = true
    const admin = session
    session = ''
    assert.equal((await call('upload', raw, files)).status, 200)
    session = admin
    assert.equal(photo?.photo_type, 'raw')
    assert.equal(photo?.session_id, id)
    const thumbs = await call('thumbnails', { ids: [raw.id] })
    assert.equal(thumbs.status, 200)
    const links = await thumbs.json()
    assert.ok(links.files[raw.id].endsWith(photo?.thumbnail_path))
    assert.notEqual(photo?.storage_path, photo?.thumbnail_path)
    assert.equal((await call('thumbnails', { ids: [id, id] })).status, 400)
    assert.ok(
      uploads.some((p) => p.endsWith('/raw/' + id + '/' + raw.id + '.png')),
    )
    assert.equal((await call('redeem', { token: raw.token })).status, 200)
    downloadRaw = false
    assert.equal((await call('redeem', { token: raw.token })).status, 403)
    downloadRaw = true
    assert.equal(
      (
        await call(
          'upload',
          { ...raw, id: crypto.randomUUID(), shareable: false },
          files,
          device,
        )
      ).status,
      200,
    )
    assert.equal((await call('redeem', { token: raw.token })).status, 404)
  },
)

Deno.test(
  'two independent admin sessions without station registration, sign out, password rotation and upload isolation',
  async () => {
    const first = session
    const password = 'fixture-only-Event'
    const second = (await (await call('adminUnlock', { password })).json())
      .session
    assert.notEqual(second, first)
    assert.equal((await call('adminCheck')).status, 200)
    assert.equal((await call('adminLock')).status, 200)
    assert.equal((await call('adminCheck')).status, 403)
    session = second
    assert.equal((await call('adminCheck')).status, 200)
    assert.equal((await call('upload')).status, 400)
    assert.equal((await call('exportFiles', { ids: ['/invalid'] })).status, 400)
    assert.equal(
      (await call('exportFiles', { ids: Array(17).fill(id) })).status,
      400,
    )
    const before = adminWrites
    const gallery = await (await call('gallery')).json()
    assert.equal(gallery.revision, 'gallery-test')
    assert.equal(gallery.items[0].id, photo?.id)
    assert.equal(gallery.items[0].photoType, 'raw')
    assert.equal(gallery.items[0].download_token_hash, undefined)
    assert.deepEqual(
      await (await call('gallery', { revision: gallery.revision })).json(),
      { unchanged: true },
    )
    assert.equal(galleryReads, 1)
    assert.equal(adminWrites, before)
    const exports = await (
      await call('exportFiles', { ids: [photo?.id] })
    ).json()
    assert.ok(photo && exports.files[photo.id].includes(photo.storage_path))
    assert.equal((await call('delete', { id: photo?.id })).status, 200)
    assert.ok(removed.includes(photo?.storage_path || ''))
    assert.ok(!removed.includes('framed/' + id + '/' + id + '.jpg'))
    const third = (await (await call('adminUnlock', { password })).json())
      .session
    const next = 'other-fixture-password'
    assert.equal(
      (await call('changePassword', { current: password, password: next }))
        .status,
      200,
    )
    assert.equal((await call('adminCheck')).status, 403)
    session = third
    assert.equal((await call('adminCheck')).status, 403)
    assert.equal((await call('adminUnlock', { password })).status, 403)
    assert.equal((await call('adminUnlock', { password: next })).status, 200)
  },
)
