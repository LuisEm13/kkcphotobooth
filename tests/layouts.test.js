import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import JSZip from 'jszip'
import { regions } from '../src/lib/model.js'

const frames = JSON.parse(readFileSync('src/event-frame.json'))
const pack = await JSZip.loadAsync(
  readFileSync('KKC-Pascua-de-Navidad-Frames.zip'),
)

for (const [name, rows, cols] of [
  ['Double', 2, 1],
  ['Strip-3', 3, 1],
  ['Strip-4', 4, 1],
  ['Grid-2x2', 2, 2],
]) {
  test(
    name +
      ' has equal row-major slots, gaps and matching print and thumbnail openings',
    async () => {
      const frame = frames.find((f) => f.artwork.endsWith('-' + name + '.png'))
      const { width, height, slots } = frame
      const { x, y, w, h } = slots[0]
      const gap = slots[cols].y - y - h
      assert.equal(slots.length, rows * cols)
      assert.ok(gap > 0 && y > 0 && x > 0)
      assert.equal(width, 2 * x + cols * w + (cols - 1) * gap)
      const footer = height - (y + rows * h + (rows - 1) * gap)
      assert.ok(footer > 0)
      if (cols === 2) assert.equal(y, footer)
      // Two thirds of each print must stay available for photos.
      assert.ok(w * h * slots.length >= (width * height * 2) / 3)
      assert.equal(width, rows > 2 ? 600 : 1200)
      assert.equal(height, 1800)
      slots.forEach((p, i) =>
        assert.deepEqual(p, {
          x: x + (i % cols) * (w + gap),
          y: y + Math.floor(i / cols) * (h + gap),
          w,
          h,
          angle: 0,
          radius: 0,
        }),
      )
      const png = readFileSync('public' + frame.artwork)
      const file = Object.keys(pack.files).find((path) =>
        path.endsWith('-' + name + '.png'),
      )
      assert.ok(png.equals(await pack.file(file).async('nodebuffer')))
      const image = sharp(png)
      const meta = await image.metadata()
      assert.deepEqual(
        [meta.width, meta.height, meta.density, meta.hasAlpha],
        [width, height, 300, true],
      )
      const pixels = await image.ensureAlpha().raw().toBuffer()
      assert.deepEqual(regions(pixels, width, height), slots)
      let open = 0
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] === 0) open++
        else if (pixels[i] !== 255)
          assert.fail('Partial alpha at pixel ' + (i - 3) / 4)
      }
      // Sample the full divider profile away from intersections.
      const divider = (x, y, dx, dy) =>
        Array.from({ length: gap }, (_, i) => {
          const offset = 4 * ((y + i * dy) * width + x + i * dx)
          return pixels.readUInt32BE(offset)
        })
      const centerX = x + w / 2
      const rule = divider(centerX, y + h, 0, 1)
      for (const p of slots) {
        if (p.y > y)
          assert.deepEqual(divider(p.x + w / 2, p.y - gap, 0, 1), rule)
        if (p.x > x)
          assert.deepEqual(divider(p.x - gap, p.y + h / 2, 1, 0), rule)
      }
      assert.equal(open, w * h * rows * cols)
      const { data, info } = await sharp('public' + frame.preview)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      const windows = regions(data, info.width, info.height)
      const scale = info.width / width
      assert.equal(scale, info.height / height)
      assert.equal(scale, 0.5)
      assert.equal(windows.length, slots.length)
      for (const [i, p] of windows.entries()) {
        const s = slots[i]
        for (const key of ['x', 'y', 'w', 'h'])
          assert.equal(p[key], s[key] * scale)
      }
    },
  )
}
