import { mergePhotos, photoKind, photoStats } from '../src/lib/gallery.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  crop,
  rawPhoto,
  preferredFrame,
  createSession,
  defaults,
  slot,
  missing,
  regions,
  scaleFrame,
  token,
  validSize,
} from '../src/lib/model.js'
test('no stretching and no gaps when cropping landscape to portrait', () => {
  assert.deepEqual(crop(1600, 900, 600, 900), [500, 0, 600, 900])
  assert.deepEqual(crop(900, 1600, 900, 600), [0, 500, 900, 600])
})
test('raw is the permanent fallback and custom frames preserve retake order', () => {
  assert.equal(defaults.uploadRaw, true)
  assert.equal(defaults.frame, rawPhoto.id)
  assert.equal(preferredFrame({ frame: 'stale' }, []), rawPhoto)
  assert.deepEqual(missing(rawPhoto, []), [0])
  const custom = {
    id: 'frame',
    width: 100,
    height: 200,
    active: true,
    slots: Array.from({ length: 4 }, () => slot(10, 20, 80, 30)),
  }
  assert.equal(preferredFrame({ frame: 'frame' }, [custom]), custom)
  assert.deepEqual(missing(custom, [1, null, 1]), [1, 3])
  assert.equal(scaleFrame(custom, 200, 400).slots[0].x, 20)
  assert.ok(!validSize(8000, 8000))
})
test('new sessions respect mode permissions, preferred frame and filter settings', () => {
  const custom = { id: 'holiday', active: true }
  const enabled = [rawPhoto, custom]
  const settings = {
    ...defaults,
    frame: custom.id,
    filter: 'Sepia',
    lock: true,
  }
  const session = createSession(settings, enabled)
  assert.equal(session.stage, 'frame')
  assert.equal(session.frame, custom)
  assert.equal(session.filter, 'Sepia')
  assert.equal(
    createSession(settings, enabled, { skipSelection: true }).stage,
    'filter',
  )
  assert.equal(
    createSession({ ...settings, change: false }, enabled).stage,
    'filter',
  )
  assert.equal(createSession(settings, [rawPhoto]).stage, 'camera')
})
test('detect transparent windows without joining neighboring rows', () => {
  const data = new Uint8Array(400).fill(255)
  for (const pixel of [8, 9, 10, 11]) data[pixel * 4 + 3] = 0
  assert.equal(regions(data, 10, 10).length, 2)
})
test('independent 256-bit links', () => {
  assert.match(token(), /^[a-f0-9]{64}$/)
  assert.notEqual(token(), token())
})

test('remote deletion keeps a local backup without billing it or exposing an expired link', () => {
  const uploaded = {
    id: 'unit',
    status: 'Uploaded',
    size: 1000,
    cloudSize: 800,
    thumbSize: 60,
    token: 'unused',
    photoType: 'raw',
  }
  const local = [uploaded]
  const photos = mergePhotos(local, [], new Map([['unit', true]]))
  assert.equal(photos[0].status, 'Local backup')
  assert.equal(photos[0].token, null)
  assert.equal(photoStats(photos).storage.raw, 0)
  assert.equal(mergePhotos(local, [], new Map([['unit', false]])).length, 0)
  assert.equal(photoStats(local).storage.raw, 860)
  assert.equal(photoKind({ original: false, photoType: null }), 'unknown')
})
