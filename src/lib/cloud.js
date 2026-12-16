import {
  settleJob,
  sessionProof,
  get,
  put,
  forgetCredential,
  atomic,
  list,
  credential,
  protect,
} from './store'
import { defaults, isDefaultLayout, token } from './model'
import { isBundled, migrateLocalFrame } from './frames'
import { check, frameBlob, originalFile } from './image'
const url = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/$/, ''),
  apiKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const cloud = Boolean(url && apiKey)
let adminToken = ''
let supportsThumbnails = false
const links = new Map()
const pendingThumbs = new Map()
function remember(key, url) {
  if (!url) return
  if (links.size >= 256) links.delete(links.keys().next().value)
  links.set(key, { url, until: Date.now() + 140000 })
}
function cached(key) {
  const link = links.get(key)
  return link && link.until > Date.now() ? link.url : null
}
function thumbURL(id) {
  if (!pendingThumbs.size) setTimeout(flushThumbs, 16)
  return new Promise((resolve, reject) => {
    const tasks = pendingThumbs.get(id) || []
    tasks.push({ resolve, reject })
    pendingThumbs.set(id, tasks)
  })
}
async function flushThumbs() {
  const session = adminToken
  const batch = [...pendingThumbs].slice(0, 16)
  for (const [id] of batch) pendingThumbs.delete(id)
  if (pendingThumbs.size) setTimeout(flushThumbs, 16)
  if (!batch.length) return
  try {
    const { files } = await api('thumbnails', { ids: batch.map(([id]) => id) })
    if (!session || session !== adminToken)
      throw Error('Unlock management again.')
    for (const [id, tasks] of batch)
      for (const task of tasks) {
        if (files[id]) task.resolve(files[id])
        else task.reject(Error('Thumbnail unavailable. Refresh the gallery.'))
      }
  } catch (e) {
    for (const [, tasks] of batch) for (const task of tasks) task.reject(e)
  }
}
export const managing = () => Boolean(adminToken)
export const localFields = [
  'device',
  'cameraAspect',
  'cameraOrientation',
  'mirror',
  'paper',
  'orientation',
  'duplicate',
  'kiosk',
  'resolution',
  'backup',
  'saveRaw',
  'printer',
  'fullscreen',
]
export const setAdminToken = (value) => {
  if (adminToken !== value) {
    links.clear()
    supportsThumbnails = false
    for (const tasks of pendingThumbs.values())
      for (const task of tasks) task.reject(Error('Management locked.'))
    pendingThumbs.clear()
  }
  adminToken = value
}
export const notify = () => window.dispatchEvent(new Event('booth-data'))
export async function api(action, data = {}, files = {}, progress) {
  if (!cloud) throw Error('Cloud storage is not configured on this station.')
  const form = new FormData()
  form.set('action', action)
  form.set('data', JSON.stringify(data))
  for (const [name, blob] of Object.entries(files))
    if (blob) form.set(name, blob)
  const admin =
    adminToken &&
    ![
      'public',
      'pair',
      'redeem',
      'verify',
      'upload',
      'adminUnlock',
      'adminStatus',
    ].includes(action)
      ? adminToken
      : ''
  const needsStation =
    action === 'verify' ||
    (action === 'config' && !admin) ||
    (action === 'adminUnlock' && data.setup && !data.invite)
  const secret = needsStation ? await credential() : ''
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest()
    req.open('POST', url + '/functions/v1/booth')
    req.setRequestHeader('apikey', apiKey)
    if (secret) req.setRequestHeader('x-device', secret)
    if (admin) req.setRequestHeader('x-admin', admin)
    req.timeout = Object.keys(files).length ? 90000 : 20000
    req.responseType = 'json'
    if (progress)
      req.upload.onprogress = (e) =>
        e.lengthComputable && progress(Math.floor((99 * e.loaded) / e.total))
    req.onload = async () => {
      if (req.status >= 200 && req.status < 300 && req.response)
        return resolve(req.response)
      if (
        admin &&
        admin === adminToken &&
        req.status === 403 &&
        req.response?.error === 'Unlock management again.'
      ) {
        setAdminToken('')
        window.dispatchEvent(new Event('admin-lock'))
      }
      if (
        secret &&
        !admin &&
        (req.status === 401 ||
          (req.status === 403 && req.response?.error === 'Permission denied.'))
      ) {
        // A response from the previous station must not revoke a new pairing.
        try {
          if (await forgetCredential(secret))
            window.dispatchEvent(new Event('revoked'))
        } catch (e) {
          return reject(e)
        }
      }
      reject(
        Object.assign(
          Error(
            req.response?.error ||
              'Supabase request failed (' + req.status + '). Please retry.',
          ),
          { status: req.status },
        ),
      )
    }
    req.onerror = req.ontimeout = () =>
      reject(Error('Cloud unavailable. Check your connection and retry.'))
    req.send(form)
  })
}
export async function pair(code) {
  if (cloud) {
    const { credential, expires } = await api('pair', { code })
    if (!credential || !(Date.parse(expires) > Date.now()))
      throw Error('Could not verify the new device credential.')
    await protect(credential, expires)
  } else if (
    import.meta.env.DEV &&
    (await fetch('/_pair', { method: 'POST', headers: { 'x-setup': code } }))
      .status === 200
  )
    await put('localStation', true)
  else throw Error('Invalid or expired station setup link.')
  await navigator.storage?.persist?.().catch(() => {})
}
export async function blob(url, signal) {
  const res = await fetch(url, {
    cache: 'no-store',
    signal:
      signal && AbortSignal.any
        ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(30000),
  })
  if (!res.ok) throw Error('Image unavailable. Refresh and try again.')
  return res.blob()
}
export async function loadConfig(trusted, report, known) {
  const local = (await get('config')) || { settings: defaults, frames: [] }
  if (!cloud || !navigator.onLine) return local
  if (
    (await list('queue')).some((j) =>
      ['frame', 'removeFrame', 'settings'].includes(j.action),
    )
  )
    return local
  const action = trusted || adminToken ? 'config' : 'public'
  const versions = Object.fromEntries(
    local.frames
      .filter(
        (f) => f.file instanceof Blob && f.version && !isDefaultLayout(f.id),
      )
      .slice(0, 500)
      .map((f) => [f.id, f.version]),
  )
  const result = await api(action, { versions, revision: known })
  if (result.unchanged) return null
  let complete = true
  let after = result.next
  while (after) {
    const page = await api(action, { versions, after })
    if (page.next === after || page.revision !== result.revision)
      throw Error('Frames changed during refresh. Will retry.')
    result.frames.push(...page.frames)
    after = page.next
  }
  // Browser camera IDs are specific to this station and origin.
  const settings = {
    ...defaults,
    ...result.settings,
  }
  for (const k of localFields) settings[k] = local.settings[k] ?? defaults[k]
  for (const key of ['logo', 'background']) {
    if (result[key])
      settings[key] =
        (local.settings[key + 'Version'] === settings[key + 'Version'] &&
          local.settings[key]) ||
        (await blob(result[key]))
  }
  const previous = new Map(local.frames.map((f) => [f.id, f]))
  const frames = []
  for (const f of result.frames) {
    if (isDefaultLayout(f.id)) continue
    const old = previous.get(f.id)
    try {
      if (f.cached) {
        if (!old?.file || old.version !== f.version)
          throw Error('Missing cached artwork.')
        f.file = old.file
      } else if (f.url) {
        f.file = await blob(f.url)
        await check(f.file, true)
      }
      if (f.unavailable) throw Error('Missing frame artwork.')
    } catch {
      complete = false
      report(
        Error('Could not load ' + f.name + '. Other layouts are available.'),
      )
      if (old?.file && old.version === f.version) f.file = old.file
      else continue
    }
    if (old?.thumbnail && f.version === old.version) f.thumbnail = old.thumbnail
    delete f.cached
    delete f.url
    frames.push(migrateLocalFrame(f))
  }
  return {
    settings,
    settingsVersion: result.settingsVersion,
    frames,
    revision: complete ? result.revision : null,
  }
}
// Remote metadata stays in memory for this unlocked view, never in a
// visiting administrator's IndexedDB. Local files and jobs are independent.
export async function refreshGallery(known) {
  const remote = []
  let revision
  const session = adminToken
  let after = null
  do {
    if (!session || session !== adminToken) throw Error('Management locked.')
    const result = await api('gallery', {
      after,
      revision: after ? undefined : known,
    })
    if (session !== adminToken) throw Error('Management locked.')
    if (!after && known && result.unchanged) return null
    if (!after) revision = result.revision
    const { items, thumbnails } = result
    if (!Array.isArray(items))
      throw Error('Invalid gallery response. Will retry.')
    supportsThumbnails = !!thumbnails
    if (items.length === 200 && after === items.at(-1).id)
      throw Error('Gallery page did not advance. Retry.')
    remote.push(...items)
    after = items.length === 200 ? items.at(-1).id : null
  } while (after)
  return { rows: remote, revision }
}
export async function getFile(p, small = false) {
  const file = small ? p.thumb : await get(p.id, 'files')
  if (file) return file
  const key = (small ? 'thumb:' : 'photo:') + p.id
  const session = adminToken
  let url = cached(key)
  if (!url) {
    url =
      small && supportsThumbnails
        ? await thumbURL(p.id)
        : (await api('file', { id: p.id, small })).url
    if (!session || session !== adminToken)
      throw Error('Unlock management again.')
    remember(key, url)
  }
  try {
    return await blob(url)
  } catch (e) {
    links.delete(key)
    throw e
  }
}
// Sign only the next small batch. Long exports need fresh URLs and must
// revalidate the administrator session before each subsequent batch.
export async function* exportFiles(items, signal) {
  const session = adminToken
  for (let offset = 0; offset < items.length; offset += 16) {
    signal?.throwIfAborted()
    const batch = items.slice(offset, offset + 16)
    const local = await Promise.all(batch.map((p) => get(p.id, 'files')))
    const reuse = batch.map((p) => cached('photo:' + p.id))
    const ids = batch.filter((_, i) => !local[i] && !reuse[i]).map((p) => p.id)
    const { files } = ids.length
      ? await api('exportFiles', { ids })
      : { files: {} }
    for (const [i, p] of batch.entries()) {
      signal?.throwIfAborted()
      if (session !== adminToken) throw Error('Management locked.')
      if (files[p.id]) remember('photo:' + p.id, files[p.id])
      yield [p, local[i] || (await blob(reuse[i] || files[p.id], signal))]
    }
  }
}
export const progress = new Map()
const changed = () => window.dispatchEvent(new Event('progress'))
async function processJob(job, settings) {
  const { action, id } = job
  if (action === 'upload') {
    const p = await get(id, 'photos')
    if (!p || p.status === 'Uploaded') return
    if (p.original && settings.uploadRaw === false)
      throw Object.assign(
        Error(
          'Raw uploads are disabled. The original remains on this station.',
        ),
        { status: 403 },
      )
    const { thumb, ...data } = p
    data.sessionKey = await sessionProof(p.session || id, token)
    if (!p.guestUpload && p.session) {
      const sibling = (await list('photos')).find(
        (row) =>
          row.session === p.session && row.status === 'Uploaded' && row.token,
      )
      if (sibling) data.legacyToken = sibling.token
    }
    const local = await get(id, 'files')
    // Keep the source PNG byte-for-byte in IndexedDB. Encode only the
    // full-resolution upload copy, without composing, cropping or filtering.
    const photo =
      local && p.original && p.photoType === 'raw'
        ? await originalFile(local, 'JPEG')
        : local
    if (photo) data.size = photo.size
    const captures = (await get('captures:' + id, 'files')) || []
    if (!photo || !thumb || captures.length !== (p.captureCount || 0))
      throw Object.assign(
        Error('Local photo files are missing. Check the station backup.'),
        { status: 422 },
      )
    if (photo.size > 12000000)
      throw Object.assign(
        Error(
          'This image exceeds the 12 MB upload limit. You can still download it locally.',
        ),
        { status: 413 },
      )
    progress.set(id, 0)
    changed()
    const result = await api(
      action,
      data,
      {
        photo,
        thumb,
        ...Object.fromEntries(captures.map((shot, i) => ['capture' + i, shot])),
      },
      (n) => {
        progress.set(id, n)
        changed()
      },
    )
    if (!Number.isFinite(Date.parse(result.expires)))
      throw Error('Upload could not be confirmed. Retry sync.')
    await atomic([
      [
        'photos',
        id,
        {
          ...p,
          cloudSize: photo.size,
          error: null,
          status: 'Uploaded',
          expires: result.expires,
        },
      ],
      ...((p.original ? !p.keepOriginal : !settings.backup)
        ? [
            ['files', id],
            ['files', 'captures:' + id],
          ]
        : []),
    ])
  } else if (action === 'frame') {
    const { file, thumbnail, ...data } = migrateLocalFrame(job.frame)
    // A legacy toggle on a former seed no longer needs a cloud write.
    if (isDefaultLayout(data.id)) return
    const bundled = isBundled(data.id) && typeof file === 'string'
    await api(
      action,
      data,
      bundled ? {} : { file: await frameBlob(file), thumbnail },
      (n) => {
        progress.set(id, n)
        changed()
      },
    )
  } else if (action === 'settings') {
    const { logo, background, ...data } = job.settings
    for (const k of localFields) delete data[k]
    const result = await api(
      action,
      { ...data, settingsVersion: job.settingsVersion, mutation: job.revision },
      { logo, background },
      (n) => {
        progress.set(id, n)
        changed()
      },
    )
    if (result.settingsVersion)
      await put('settingsVersion', result.settingsVersion)
  } else if (action === 'delete') {
    await api('delete', { id })
    await atomic([
      ['photos', id],
      ['files', id],
      ['files', 'captures:' + id],
    ])
  } else if (action !== 'removeFrame' || !isDefaultLayout(id))
    await api(action, { id })
}
let working
export function sync(force = false, uploadsOnly = false) {
  if (working) return working.then(() => sync(force, uploadsOnly))
  if (!cloud || !navigator.onLine) return Promise.resolve()
  const run = async () => {
    const pending = await list('queue')
    if (!pending.length) return
    const settings = (await get('config'))?.settings || defaults
    const quotaBlocked = pending.some((j) => j.quotaBlocked)
    // One snapshot per pass, recheck the revision before processing each key.
    // New jobs trigger another pass. Don't clone a whole queue per photo.
    for (const candidate of pending.sort((a, b) => a.time - b.time)) {
      if (!navigator.onLine) break
      if (uploadsOnly && candidate.action !== 'upload') continue
      if (candidate.conflict) continue
      if (candidate.action !== 'upload' && !adminToken) continue
      if (candidate.action === 'upload' && !force && quotaBlocked) continue
      if (
        !force &&
        (candidate.paused ||
          (candidate.next
            ? !settings.sync || candidate.next > Date.now()
            : candidate.deferred && !settings.sync))
      )
        continue
      const job = await get(candidate.key, 'queue')
      if (job?.revision !== candidate.revision) continue
      const { id } = job
      progress.set(id, 0)
      changed()
      try {
        await processJob(job, settings)
        await settleJob(job)
        if (job.action === 'upload' || job.action === 'delete')
          window.dispatchEvent(new Event('gallery-changed'))
      } catch (e) {
        const attempts = (job.attempts || 0) + 1
        await settleJob(job, {
          ...job,
          error: e.message,
          attempts,
          httpStatus: e.status,
          conflict: e.status === 412,
          quotaBlocked: e.status === 507 && job.action === 'upload',
          paused: [400, 401, 403, 404, 410, 412, 413, 415, 422, 507].includes(
            e.status,
          ),
          next:
            Date.now() +
            Math.min(300000, 5000 * 2 ** Math.min(6, attempts)) *
              (0.8 + Math.random() * 0.4),
        })
        if (job.action === 'upload') {
          const p = await get(id, 'photos')
          if (p)
            await put(
              id,
              { ...p, status: 'Upload Failed', error: e.message },
              'photos',
            )
        }
        if (
          e.status === 401 ||
          e.status === 429 ||
          e.status === 507 ||
          !e.status
        )
          break
      } finally {
        progress.delete(id)
        changed()
        notify()
      }
    }
  }
  working = (
    navigator.locks ? navigator.locks.request('kkc-sync', run) : run()
  ).finally(() => {
    working = null
  })
  return working
}
export function enqueue(action, id, extra = {}) {
  const key = (action === 'removeFrame' ? 'frame' : action) + ':' + id
  return [
    'queue',
    key,
    {
      action,
      id,
      key,
      ...extra,
      deferred: !navigator.onLine,
      time: Date.now(),
      revision: crypto.randomUUID(),
    },
  ]
}
export async function deletePhoto(p) {
  links.delete('photo:' + p.id)
  links.delete('thumb:' + p.id)
  if (working) await working
  const latest = await get(p.id, 'photos')
  if (!latest) {
    if (cloud && p.status === 'Uploaded') await api('delete', { id: p.id })
    return
  }
  if (cloud && latest.status !== 'Local only') {
    await atomic([
      ['queue', 'upload:' + p.id],
      enqueue('delete', p.id),
      ['photos', p.id, { ...latest, status: 'Deleting' }],
    ])
  } else
    await atomic([
      ['photos', p.id],
      ['files', p.id],
      ['files', 'captures:' + p.id],
      ['queue', 'upload:' + p.id],
    ])
  notify()
}
