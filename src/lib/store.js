import { openDB } from 'idb'
const db = openDB('kkc-booth-v1', 1, {
  upgrade(d) {
    for (const store of ['app', 'photos', 'files', 'drafts', 'queue'])
      d.createObjectStore(store)
  },
})
export const get = async (key, store = 'app') => (await db).get(store, key)
export const list = async (store) => (await db).getAll(store)
export const fileKeys = async () =>
  new Set(await (await db).getAllKeys('files'))
export const put = async (key, value, store = 'app') =>
  (await db).put(store, value, key)
export const remove = async (key, store = 'app') =>
  (await db).delete(store, key)
export async function atomic(entries, { newPhotos = false } = {}) {
  const tx = (await db).transaction(
    [...new Set(entries.map((e) => e[0]))],
    'readwrite',
  )
  // A synchronous serialization error can occur after earlier puts have
  // been scheduled. Abort explicitly so files and metadata stay together.
  const writes = [tx.done]
  try {
    for (const [store, key, value] of entries) {
      writes.push(
        value === undefined
          ? tx.objectStore(store).delete(key)
          : newPhotos && store === 'photos'
            ? tx.objectStore(store).add(value, key)
            : tx.objectStore(store).put(value, key),
      )
    }
  } catch (e) {
    tx.abort()
    await Promise.allSettled(writes)
    throw e
  }
  await Promise.all(writes)
}
// Multiple tabs uploading siblings must use one proof even after a restart.
export async function sessionProof(id, create) {
  const tx = (await db).transaction('app', 'readwrite')
  const key = 'photo-proof:' + id
  const current = await tx.store.get(key)
  const proof = current || create()
  if (!current) await tx.store.add(proof, key)
  await tx.done
  return proof
}
// Restore a lost queue entry only while the photo is still pending. This
// check and the job insertion share one transaction with other tabs.
export async function restoreUploads(makeJob) {
  const tx = (await db).transaction(['photos', 'queue'], 'readwrite')
  const jobs = tx.objectStore('queue')
  const photos = tx.objectStore('photos')
  let cursor = await photos.openCursor()
  while (cursor) {
    const { id, status } = cursor.value
    if (['Pending Sync', 'Upload Failed'].includes(status)) {
      const [, key, job] = makeJob(id)
      const old = await jobs.get(key)
      if (!old && !(await jobs.get('delete:' + id))) await jobs.add(job, key)
      else if (
        old?.paused &&
        !old.httpStatus &&
        /station|permission denied|provision/i.test(old.error || '')
      )
        await jobs.put(job, key)
    }
    cursor = await cursor.continue()
  }
  await tx.done
}
export async function getDrafts(isSaved) {
  // Check and remove redundant editor entries in one transaction so a
  // concurrent edit cannot replace the value between the read and delete.
  const tx = (await db).transaction('app', isSaved ? 'readwrite' : 'readonly')
  const drafts = []
  const range = IDBKeyRange.bound('editor-', 'editor-\uffff')
  let cursor = await tx.store.openCursor(range)
  while (cursor) {
    if (isSaved?.(cursor.value)) await cursor.delete()
    else drafts.push(cursor.value)
    cursor = await cursor.continue()
  }
  await tx.done
  return drafts
}
export async function protect(secret, expires) {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(secret),
  )
  await put('device', { key, iv, cipher, expires })
}
export async function credential() {
  const d = await get('device')
  if (!d || Date.parse(d.expires) <= Date.now()) return ''
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.iv }, d.key, d.cipher),
  )
}
export async function forgetCredential(secret) {
  const device = await get('device')
  if (!device || (await credential()) !== secret) return false
  const tx = (await db).transaction('app', 'readwrite')
  const current = await tx.store.get('device')
  const matches = current && device.iv.every((v, i) => current.iv[i] === v)
  if (matches) await tx.store.delete('device')
  await tx.done
  return !!matches
}
export const explain = (e) =>
  e?.name === 'QuotaExceededError'
    ? 'Local storage is full. Export your photos and free space, then retry.'
    : e?.message || 'Unable to save. Please try again.'

// An earlier request can finish after a newer frame or settings edit was
// queued under the same key. Compare and update in one IDB transaction.
export async function settleJob(job, retry) {
  const tx = (await db).transaction('queue', 'readwrite')
  const current = await tx.store.get(job.key)
  if (current?.revision === job.revision) {
    if (retry) await tx.store.put(retry, job.key)
    else await tx.store.delete(job.key)
  }
  await tx.done
}
