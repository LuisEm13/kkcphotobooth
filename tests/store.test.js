import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { get, atomic, credential, protect, remove } from '../src/lib/store.js'
import { token } from '../src/lib/model.js'
test('credential wraps with non-exportable key and expires locally', async () => {
  const secret = token()
  await protect(secret, new Date(Date.now() + 60000).toISOString())
  const record = await get('device')
  assert.equal(record.key.extractable, false)
  assert.equal(await credential(), secret)
  await protect(secret, new Date(1000).toISOString())
  assert.equal(await credential(), '')
  await remove('device')
})
test('a finalized local backup and queue job commit together', async () => {
  const id = crypto.randomUUID()
  await atomic([
    ['photos', id, { status: 'Pending Sync' }],
    ['queue', 'upload:' + id, { id }],
    ['files', id, new Blob(['data'])],
  ])
  assert.equal((await get(id, 'photos')).status, 'Pending Sync')
  assert.equal((await get('upload:' + id, 'queue')).id, id)
  assert.equal(await (await get(id, 'files')).text(), 'data')
})
