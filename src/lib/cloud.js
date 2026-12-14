import { get, put, remove, atomic, list, credential, protect } from './store'
import { defaults, presets } from './model'
const url = import.meta.env.VITE_SUPABASE_URL,
  apiKey = import.meta.env.VITE_SUPABASE_ANON_KEY
export const cloud = Boolean(url && apiKey)
export const notify = () => window.dispatchEvent(new Event('booth-data'))
export async function api(action, data = {}, files = {}, progress) {
  if (!cloud) throw Error('Cloud storage is not configured on this station.')
  const form = new FormData()
  form.set('action', action)
  form.set('data', JSON.stringify(data))
  for (const [name, blob] of Object.entries(files))
    if (blob) form.set(name, blob)
  const secret = ['public', 'redeem', 'pair'].includes(action)
    ? ''
    : await credential()
  return new Promise((resolve, reject) => {
    const req = new XMLHttpRequest()
    req.open('POST', url + '/functions/v1/booth')
    req.setRequestHeader('apikey', apiKey)
    if (secret) req.setRequestHeader('x-device', secret)
    req.timeout = 60000
    req.responseType = 'json'
    if (progress)
      req.upload.onprogress = (e) =>
        e.lengthComputable && progress(Math.floor((99 * e.loaded) / e.total))
    req.onload = () => {
      if (req.status >= 200 && req.status < 300 && req.response)
        return resolve(req.response)
      if (req.status === 401 && secret) {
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
export async function loadConfig(trusted) {
  const local = (await get('config')) || { settings: defaults, frames: presets }
  if (!cloud || !navigator.onLine) return local
  if ((await list('queue')).length) {
    if (trusted) await api('verify')
    return local
  }
  const result = await api(trusted ? 'config' : 'public')
  const settings = { ...defaults, ...result.settings }
  for (const key of ['logo', 'background']) {
    if (result[key])
      settings[key] =
        (local.settings[key + 'Version'] === settings[key + 'Version'] &&
          local.settings[key]) ||
        (await blob(result[key]))
  }
  const map = new Map(presets.map((f) => [f.id, f]))
  for (const f of result.frames) {
    const old = local.frames.find((x) => x.id === f.id)
    if (f.url)
      f.file = (old?.version === f.version && old?.file) || (await blob(f.url))
    if (old?.thumbnail && f.version === old.version) f.thumbnail = old.thumbnail
    delete f.url
    map.set(f.id, f)
  }
  const config = { settings, frames: [...map.values()] }
  if (!(await list('queue')).length) await put('config', config)
  return config
}
export async function refreshGallery() {
  const local = new Map((await list('photos')).map((p) => [p.id, p]))
  let after = null
  do {
    const { items } = await api('gallery', { after })
    for (const p of items) {
      const old = local.get(p.id)
      if (!old || old.status === 'Uploaded')
        await put(
          p.id,
          {
            ...old,
            ...p,
            token:
              Date.parse(old?.expires) === Date.parse(p.expires)
                ? old?.token
                : null,
          },
          'photos',
        )
      local.delete(p.id)
    }
    after = items.length === 200 ? items.at(-1).id : null
  } while (after)
  notify()
}
export async function getFile(p, small = false) {
  const file = small ? p.thumb : await get(p.id, 'files')
  if (file) return file
  return blob((await api('file', { id: p.id, small })).url)
}
export const progress = new Map()
const changed = () => window.dispatchEvent(new Event('progress'))
async function processJob(job, settings) {
  const { action, id } = job
  if (action === 'upload') {
    const p = await get(id, 'photos')
    if (!p || p.status === 'Uploaded') return
    const assets = (settings.logo?.size || 0) + (settings.background?.size || 0)
    const frames = (await get('config'))?.frames || []
    const artwork = frames.reduce(
      (sum, f) => sum + (f.file?.size || 0) + (f.thumbnail?.size || 0),
      0,
    )
    if (
      (await list('photos')).reduce(
        (n, x) => n + (x.status === 'Uploaded' ? x.size + x.thumbSize : 0),
        0,
      ) +
        p.size +
        p.thumbSize +
        assets +
        artwork >
      settings.limit * 1e6
    )
      throw Error(
        'Configured storage limit reached. Export photos and free space.',
      )
    const { thumb, ...data } = p
    progress.set(id, 0)
    changed()
    const result = await api(
      action,
      data,
      { photo: await get(id, 'files'), thumb },
      (n) => {
        progress.set(id, n)
        changed()
      },
    )
    await atomic([
      [
        'photos',
        id,
        { ...p, error: null, status: 'Uploaded', expires: result.expires },
      ],
      ...(!settings.backup ? [['files', id]] : []),
    ])
  } else if (action === 'frame') {
    const { file, thumbnail, ...data } = job.frame
    await api(action, data, { file, thumbnail })
  } else if (action === 'settings') {
    const { logo, background, ...data } = job.settings
    await api(action, data, { logo, background })
  } else if (action === 'delete') {
    await api('delete', { id })
    await atomic([
      ['photos', id],
      ['files', id],
    ])
  } else await api(action, { id })
}
let working
export function sync(force = false) {
  if (working) return working
  if (!cloud || !navigator.onLine) return Promise.resolve()
  const run = async () => {
    if (!(await list('queue')).length || !(await credential())) return
    const settings = (await get('config'))?.settings || defaults
    const done = new Set()
    while (true) {
      const jobs = (await list('queue')).sort((a, b) => a.time - b.time)
      const job = jobs.find(
        (j) =>
          !done.has(j.key) &&
          (force ||
            (!j.next
              ? !j.deferred || settings.sync
              : settings.sync && j.next < Date.now())),
      )
      if (!job) break
      const { key, id } = job
      done.add(key)
      try {
        await processJob(job, settings)
        if ((await get(key, 'queue'))?.revision === job.revision)
          await remove(key, 'queue')
      } catch (e) {
        const attempts = (job.attempts || 0) + 1
        if ((await get(key, 'queue'))?.revision === job.revision)
          await put(
            key,
            {
              ...job,
              error: e.message,
              attempts,
              next: Date.now() + Math.min(300000, 5000 * 2 ** attempts),
            },
            'queue',
          )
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
  if (!latest) return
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
      ['queue', 'upload:' + p.id],
    ])
  notify()
}
