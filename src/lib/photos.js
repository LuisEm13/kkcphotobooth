import { repairSession } from './frames'
import { token } from './model'
import { thumb, decode, compose, optimize } from './image'
import { atomic, get, list } from './store'
import { cloud, enqueue, notify, sync, managing } from './cloud'

// Stage photos, original PNGs and upload jobs in one transaction. Retakes
// stay drafts until Finish, print, download or the next session.
export async function saveSession(d, s, recordLocally, file, result) {
  const f = d.frame
  const entries = []
  const originalIds = []
  const savePhoto = async (id, image, source, original, index) => {
    const upload = cloud && (original ? s.uploadRaw : s.upload)
    const thumbnail = await thumb(source)
    const photo = {
      id,
      original,
      photoType: original ? 'raw' : 'framed',
      frameName: f.name,
      session: d.id,
      guestUpload: true,
      index,
      name:
        original && !f.raw
          ? 'Original ' + (index + 1) + ' · ' + f.name.slice(0, 100)
          : f.name,
      frameId: f.id,
      count: original ? 1 : f.slots.length,
      created: d.created,
      size: image.size,
      width: source.naturalWidth || source.width,
      height: source.naturalHeight || source.height,
      thumb: thumbnail,
      thumbSize: thumbnail.size,
      status: upload ? 'Pending Sync' : 'Local only',
      token: token(),
      days: s.days,
      keepOriginal: original && s.saveRaw,
      shareable: original ? s.downloadRaw : s.downloadFramed,
    }
    entries.push(['files', id, image], ['photos', id, photo])
    if (upload) entries.push(enqueue('upload', id))
  }
  if (recordLocally && !f.raw && s.saveFramed)
    await savePhoto(d.id, file, result, false)
  if (recordLocally && (s.saveRaw || (cloud && s.uploadRaw))) {
    for (const [index, shot] of d.shots.slice(0, f.slots.length).entries()) {
      const id = f.raw ? d.id : crypto.randomUUID()
      const source = f.raw ? result : await decode(shot)
      await savePhoto(id, shot, source, true, index)
      if (!f.raw) originalIds.push(id)
    }
  }
  const saved = { ...d, saved: true, recorded: recordLocally, originalIds }
  await atomic([...entries, ['drafts', d.id, saved]], { newPhotos: true })

  return saved
}

// Only an unlocked operator can opt earlier local-only sessions into cloud
// storage. Rebuild missing jobs with the existing IDs, tokens and image bytes.
export async function recoverPhotos(s) {
  if (!managing()) throw Error('Unlock management again.')
  const rows = await list('photos')
  const sessions = new Set(rows.map((p) => p.session || p.id))
  const drafts = (await list('drafts')).filter(
    (d) =>
      d.saved &&
      !d.recorded &&
      !sessions.has(d.id) &&
      !d.originalIds?.length &&
      d.frame?.slots?.length &&
      d.shots?.length >= d.frame.slots.length &&
      d.frame.slots.every((_, i) => d.shots[i] instanceof Blob) &&
      (s.uploadRaw || (!d.frame.raw && s.upload && s.saveFramed)),
  )
  const eligible = rows.filter((p) =>
    p.original ? s.uploadRaw : s.upload && s.saveFramed,
  )
  const local = eligible.filter((p) => p.status === 'Local only')
  const include =
    (local.length || drafts.length) &&
    confirm(
      'Also upload ' +
        local.length +
        ' earlier local photos and recover ' +
        drafts.length +
        ' completed sessions from this browser? Only include photos you have permission to share with event administrators.',
    )
  let failed = 0
  try {
    for (const p of eligible) {
      const localOnly = p.status === 'Local only'
      if (
        !(localOnly && include) &&
        !['Pending Sync', 'Upload Failed'].includes(p.status)
      )
        continue
      if (await get('upload:' + p.id, 'queue')) continue
      const latest = await get(p.id, 'photos')
      if (latest?.status !== p.status || !managing()) continue
      await atomic([
        ['photos', p.id, { ...latest, status: 'Pending Sync', error: null }],
        enqueue('upload', p.id),
      ])
    }
    if (include)
      for (const draft of drafts) {
        if (!managing()) break
        try {
          const d = repairSession(draft)
          const result = d.frame.raw
            ? await decode(d.shots[0])
            : await compose(d.frame, d.shots, d.filter, s.event, d.mirrors)
          const file = d.frame.raw
            ? d.shots[0]
            : await optimize(result, s.quality)
          await saveSession(d, s, true, file, result)
        } catch {
          failed++
        }
      }
  } finally {
    notify()
  }
  await sync(true, true)
  if (failed)
    throw Error(
      failed +
        ' completed session(s) could not be recovered. Original drafts were kept.',
    )
  return (await list('queue')).filter((j) => j.action === 'upload').length
}
