import test from 'node:test'
import assert from 'node:assert/strict'
import {
  crop,
  presets,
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
test('all built-ins and partial retake ordering', () => {
  assert.deepEqual(
    presets.map((f) => f.slots.length),
    [1, 1, 2, 3, 4, 4, 1],
  )
  for (const f of presets)
    for (const p of f.slots)
      assert.ok(
        p.x >= 0 && p.y >= 0 && p.w + p.x <= f.width && p.h + p.y <= f.height,
      )
  assert.deepEqual(missing(presets[4], [1, null, 1]), [1, 3])
  assert.equal(
    scaleFrame(presets[0], 2400, 3600).slots[0].x,
    2 * presets[0].slots[0].x,
  )
  assert.ok(!validSize(8000, 8000))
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
