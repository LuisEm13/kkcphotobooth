// Older remote rows may carry is_original=false simply because that was the
// SQL default. An explicit null from the server must never become "framed".
export function photoKind(p) {
  if ('photoType' in p)
    return ['raw', 'framed'].includes(p.photoType) ? p.photoType : 'unknown'
  if (p.original === true) return 'raw'
  if (p.original === false && p.session === p.id && p.frameId) return 'framed'
  return 'unknown'
}
export const groupName = {
  raw: 'Raw Photos',
  framed: 'Framed Photos',
  unknown: 'Unclassified',
}
export const frameLabel = (p) =>
  p.frameName || (p.original ? p.name.replace(/^Original \d+ · /, '') : p.name)
export function mergePhotos(local, remote, missing = new Map()) {
  const all = new Map(remote.map((p) => [p.id, p]))
  for (const p of local) {
    const server = all.get(p.id)
    if (!server && p.status === 'Uploaded' && missing.has(p.id)) {
      // Another device deleted this cloud object. Keep any station backup
      // without presenting a stale link, charging it to cloud usage or retrying it.
      if (missing.get(p.id))
        all.set(p.id, { ...p, status: 'Local backup', token: null })
    } else if (!server || p.status === 'Deleting') all.set(p.id, p)
    else
      all.set(p.id, {
        ...p,
        ...server,
        error: null,
        thumb: p.thumb,
        cloudSize: server.size,
        token:
          Date.parse(p.expires) === Date.parse(server.expires) ? p.token : null,
      })
  }
  return [...all.values()].sort(
    (a, b) => b.created - a.created || (a.index ?? -1) - (b.index ?? -1),
  )
}
export function photoStats(photos) {
  const counts = { raw: 0, framed: 0, unknown: 0 }
  const storage = { raw: 0, framed: 0, unknown: 0 }
  for (const p of photos) {
    const kind = photoKind(p)
    counts[kind]++
    if (p.status === 'Uploaded' || p.status === 'Deleting')
      storage[kind] +=
        (p.cloudSize ?? p.size) + (p.thumbSize || 0) + (p.captureBytes || 0)
  }
  return { counts, storage }
}
export function zipPath(p, ext) {
  return groupName[photoKind(p)] + '/KKC-' + p.id + ext
}
