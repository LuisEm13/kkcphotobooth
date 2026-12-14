import {
  settleJob,
  get,
  put,
  remove,
  atomic,
  list,
  credential,
  protect,
} from './store'
import { defaults, isDefaultLayout } from './model'
import { isBundled, migrateLocalFrame } from './frames'
import { check, frameBlob, originalFile } from './image'
const url = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/$/, ''),
  apiKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const cloud = Boolean(url && apiKey)
let adminToken = ''
export const managing = () => Boolean(adminToken)
export const localFields = [
  'device',
  'resolution',
  'backup',
  'saveRaw',
  'printer',
  'fullscreen',
]
export const setAdminToken = (value) => {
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
    action === 'upload' ||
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
    req.timeout = 60000
    req.responseType = 'json'
    if (progress)
      req.upload.onprogress = (e) =>
        e.lengthComputable && progress(Math.floor((99 * e.loaded) / e.total))
    req.onload = () => {
      if (req.status >= 200 && req.status < 300 && req.response)
        return resolve(req.response)
      if (
        admin &&
        admin === adminToken &&
        req.status === 403 &&
        req.response?.error === 'Unlock management again.'
      ) {
        adminToken = ''
        window.dispatchEvent(new Event('admin-lock'))
      }
      if (req.status === 401 && secret && !admin) {
        remove('device')
        window.dispatchEvent(new Event('revoked'))
      }
      reject(
        Error(
          req.response?.error ||
            'Supabase request failed (' + req.status + '). Please retry.',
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
export async function blob(url) {
  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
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
    frames.push(f)
  }
  return { settings, frames, revision: complete ? result.revision : null }
}
// Remote metadata stays in memory for this unlocked view, never in a
// visiting administrator's IndexedDB. Local files and jobs are independent.
export async function refreshGallery() {
  const remote = []
  let after = null
  do {
    const { items } = await api('gallery', { after })
    remote.push(...items)
    after = items.length === 200 ? items.at(-1).id : null
  } while (after)
  return remote
}
export async function getFile(p, small = false) {
  const file = small ? p.thumb : await get(p.id, 'files')
  if (file) return file
  return blob((await api('file', { id: p.id, small })).url)
}
// Sign only the next small batch. Long exports need fresh URLs and must
// revalidate the administrator session before each subsequent batch.
export async function* exportFiles(items) {
  for (let offset = 0; offset < items.length; offset += 16) {
    const batch = items.slice(offset, offset + 16)
    const local = await Promise.all(batch.map((p) => get(p.id, 'files')))
    const ids = batch.filter((_, i) => !local[i]).map((p) => p.id)
    const { files } = ids.length
      ? await api('exportFiles', { ids })
      : { files: {} }
    for (const [i, p] of batch.entries()) {
      yield [p, local[i] || (await blob(files[p.id]))]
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
      throw Error(
        'Raw uploads are disabled. The original remains on this station.',
      )
    const { thumb, ...data } = p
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
      throw Error('Local photo files are missing. Check the station backup.')
    if (photo.size > 12000000)
      throw Error(
        'This image exceeds the 12 MB upload limit. You can still download it locally.',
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
    await api(action, data, { logo, background }, (n) => {
      progress.set(id, n)
      changed()
    })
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
export function sync(force = false) {
  if (working) return working.then(() => sync(force))
  if (!cloud || !navigator.onLine) return Promise.resolve()
  const run = async () => {
    const pending = await list('queue')
    if (!pending.length) return
    const canUpload =
      pending.some((j) => j.action === 'upload') && !!(await credential())
    if (!canUpload && !adminToken) return
    const settings = (await get('config'))?.settings || defaults
    const done = new Set()
    while (true) {
      const jobs = (await list('queue')).sort((a, b) => a.time - b.time)
      const job = jobs.find(
        (j) =>
          !done.has(j.revision) &&
          (j.action === 'upload' ? canUpload : adminToken) &&
          (force ||
            (!j.next
              ? !j.deferred || settings.sync
              : settings.sync && j.next < Date.now())),
      )
      if (!job) break
      const { id } = job
      done.add(job.revision)
      progress.set(id, 0)
      changed()
      try {
        await processJob(job, settings)
        await settleJob(job)
      } catch (e) {
        const attempts = (job.attempts || 0) + 1
        await settleJob(job, {
          ...job,
          error: e.message,
          attempts,
          next: Date.now() + Math.min(300000, 5000 * 2 ** attempts),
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
