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
export async function atomic(entries) {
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
export async function getDrafts() {
  const keys = await (await db).getAllKeys('app')
  return Promise.all(
    keys.filter((k) => k.startsWith('editor-')).map((k) => get(k)),
  )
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
