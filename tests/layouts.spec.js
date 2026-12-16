import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { unlock } from './admin'

const frames = JSON.parse(readFileSync('src/event-frame.json')).filter(
  (f) => f.slots.length > 1,
)
const legacy = JSON.parse(readFileSync('src/legacy-frame-slots.json'))

async function checkCameraIcons(container, count) {
  const icons = container.locator('.slot > svg, .raw-icon > svg')
  await expect(icons).toHaveCount(count)
  const measurements = await icons.evaluateAll((nodes) =>
    nodes.map((node) => {
      const icon = node.getBoundingClientRect()
      const slot = node.parentElement.getBoundingClientRect()
      return {
        offset:
          Math.max(
            Math.abs(icon.left + icon.right - slot.left - slot.right),
            Math.abs(icon.top + icon.bottom - slot.top - slot.bottom),
          ) / 2,
        fits:
          icon.width > 0 &&
          icon.width <= slot.width &&
          icon.height <= slot.height,
        color: getComputedStyle(node).color,
        size: icon.width,
      }
    }),
  )
  for (const icon of measurements) {
    expect(icon.offset).toBeLessThan(0.1)
    expect(icon.fits).toBe(true)
    expect(icon.color).toBe(measurements[0].color)
    expect(icon.size).toBeCloseTo(measurements[0].size, 1)
  }
}

test('each empty slot centers its own camera icon until live video starts', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const media = navigator.mediaDevices
    const open = media.getUserMedia.bind(media)
    media.getUserMedia = (options) =>
      window.allowCamera
        ? open(options)
        : Promise.reject(new DOMException('Denied', 'NotAllowedError'))
  })
  await page.goto('/')
  const designs = await page.evaluate(async () => {
    const { catalog } = await import('/src/lib/frames.js')
    return catalog([]).map((f) => ({ name: f.name, count: f.slots.length }))
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Start Photo Booth').click()
  const feed = page.locator('.feed')
  for (const { name, count } of designs) {
    await test.step(name, async () => {
      const tile = page
        .locator('.tile')
        .filter({ has: page.getByText(name, { exact: true }) })
      await checkCameraIcons(tile, count)
      await tile.click()
      await button('Continue').click()
      await expect(page.getByRole('alert')).toContainText('permission denied')
      await expect(feed.locator('svg')).toHaveCount(count)
      for (const [width, height] of [
        [375, 812],
        [768, 1024],
        [1440, 900],
      ]) {
        await page.setViewportSize({ width, height })
        await checkCameraIcons(feed, count)
      }
      if (count === 2) {
        await feed.locator('.frame-art').evaluate((image) => image.decode())
        await feed.screenshot({ path: 'test-results/double-camera.png' })
        await page.evaluate(() => {
          window.allowCamera = true
        })
        await button('Retry').click()
        await expect(page.getByText(/Connected/)).toBeVisible()
        await expect(feed.locator('.live-slot svg')).toHaveCount(0)
        await expect(feed.locator('video')).toBeVisible()
        await checkCameraIcons(feed, count - 1)
        await page.evaluate(() => {
          window.allowCamera = false
        })
      }
      await button('Back').click()
    })
  }
})

async function checkPositions(parent, selector, frame) {
  const elements = parent.locator(selector)
  await expect(elements).toHaveCount(frame.slots.length)
  const error = await parent.evaluate(
    (container, { selector, frame }) => {
      const box = container.getBoundingClientRect()
      const px = (value, dim) => (value * box[dim]) / frame[dim]
      return Math.max(
        Math.abs(box.width - px(frame.width, 'height')),
        ...Array.from(container.querySelectorAll(selector), (el, i) => {
          const rect = el.getBoundingClientRect(),
            p = frame.slots[i]
          return Math.max(
            Math.abs(rect.x - box.x - px(p.x, 'width')),
            Math.abs(rect.y - box.y - px(p.y, 'height')),
            Math.abs(rect.width - px(p.w, 'width')),
            Math.abs(rect.height - px(p.h, 'height')),
          )
        }),
      )
    },
    { selector, frame },
  )
  expect(
    error,
    frame.name + ' ' + selector + ' CSS pixel deviation',
  ).toBeLessThan(0.1)
}

for (const frame of frames) {
  test(
    frame.name + ' uses matching slots in manager, editor and live camera',
    async ({ page }) => {
      await page.goto('/#setup=' + 'a'.repeat(64))
      await expect(page.getByText(/station is ready/)).toBeVisible()
      await page.evaluate(
        async ({ frame, rects }) => {
          const { put } = await import('/src/lib/store.js')
          const old = {
            ...frame,
            file: frame.artwork,
            thumbnail: new Blob(),
            slots: rects.map(([x, y, w, h]) => ({
              x,
              y,
              w,
              h,
              angle: 0,
              radius: 0,
            })),
          }
          await put('config', { settings: {}, frames: [old] })
          await put('editor-' + old.id, old)
        },
        { frame, rects: legacy[frame.id][1] },
      )
      await page.goto('/frames')
      await unlock(page)
      const card = page.getByRole('article').filter({ hasText: frame.name })
      await checkPositions(card.locator('.mini'), '.slot', frame)
      await card.getByText('Edit', { exact: true }).click()
      await checkPositions(page.locator('.board'), '.area', frame)
      await page.getByText('Sample preview').click()
      await expect(page.getByAltText('Composed preview')).toBeVisible()
      await page.goto('/')
      await page.getByRole('button', { name: 'Start Photo Booth' }).click()
      const tile = page.locator('.tile').filter({ hasText: frame.name })
      await checkPositions(tile.locator('.mini'), '.slot', frame)
      await tile.click()
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(page.getByText(/Connected/)).toBeVisible()
      await checkPositions(page.locator('.feed'), '.live-slot, .slot', frame)
      await page.setViewportSize({ width: 375, height: 812 })
      await checkPositions(page.locator('.feed'), '.live-slot, .slot', frame)
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      const strip = page.locator('canvas.strip')
      await expect(strip).toBeVisible()
      expect(await strip.evaluate((c) => c.width / c.height)).toBe(
        frame.width / frame.height,
      )
      const live = await page.locator('.feed').boundingBox()
      expect(live.width / live.height).toBeCloseTo(
        frame.slots[0].w / frame.slots[0].h,
        2,
      )
    },
  )
}

test('legacy repairs respect hand-edited frames, visibility and session photos', async ({
  page,
}) => {
  await page.goto('/')
  const results = await page.evaluate(
    async ({ frames, legacy }) => {
      const { catalog, repairSession } = await import('/src/lib/frames.js')
      return frames.map((base) => {
        const old = {
          ...base,
          name: 'Renamed',
          active: false,
          slots: legacy[base.id][0].map(([x, y, w, h]) => ({
            x,
            y,
            w,
            h,
            angle: 0,
            radius: 0,
          })),
        }
        const edited = structuredClone(old)
        edited.slots[0].x++
        const repaired = catalog([old]).find((f) => f.id === old.id)
        const upload = {
          ...old,
          id: crypto.randomUUID(),
          name: base.name,
          file: new Blob(['user artwork']),
        }
        const original = catalog([upload]).find((f) => f.id === upload.id)
        const draft = {
          frame: old,
          editing: { frame: old },
          shots: [new Blob()],
        }
        const restored = repairSession(draft)
        return {
          name: repaired.name,
          untouched:
            original.file === upload.file && original.slots === upload.slots,
          active: repaired.active,
          slots: repaired.slots,
          manual:
            catalog([edited]).find((f) => f.id === old.id).slots[0].x ===
            edited.slots[0].x,
          shot: restored.shots[0] === draft.shots[0],
          retake: restored.editing.frame.slots,
          resumed: restored.frame.slots,
        }
      })
    },
    { frames, legacy },
  )
  for (const [i, result] of results.entries()) {
    const { slots } = frames[i]
    expect(result).toEqual({
      name: 'Renamed',
      untouched: true,
      active: false,
      slots,
      manual: true,
      shot: true,
      retake: slots,
      resumed: slots,
    })
  }
})

// Seed a posed session with a different solid color per shot. Check the actual
// browser download and the decoded print sheet, independently of the editor.
test('all four multi-photo downloads and print sheets use the same artwork and crops', async ({
  page,
}) => {
  await page.goto('/')
  for (const frame of frames) {
    await page.evaluate(async (frame) => {
      const { put } = await import('/src/lib/store.js')
      const { canvas, encode } = await import('/src/lib/image.js')
      const id = crypto.randomUUID()
      const shots = await Promise.all(
        frame.slots.map(async (_, i) => {
          const c = canvas(160, 90)
          const ctx = c.getContext('2d')
          ctx.fillStyle = 'rgb(' + [30 + i * 50, 180, 220].join(',') + ')'
          ctx.fillRect(0, 0, c.width, c.height)
          return encode(c, 'image/png')
        }),
      )
      await put(
        id,
        {
          id,
          created: Date.now(),
          shots,
          stage: 'preview',
          filter: 'Original',
          frame: { ...frame, file: frame.artwork },
        },
        'drafts',
      )
      sessionStorage.setItem('session', id)
    }, frame)
    await page.goto('/preview')
    const final = page.getByAltText('Final photo')
    await expect(final).toBeVisible()
    await page.getByLabel('Download format').selectOption('PNG')
    const downloading = page.waitForEvent('download')
    await page
      .getByRole('button', { name: 'Download Photo', exact: true })
      .click()
    const downloaded = sharp(await (await downloading).path())
    const { data, info } = await downloaded
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect([info.width, info.height]).toEqual([frame.width, frame.height])
    const artwork = await sharp('public' + frame.artwork)
      .ensureAlpha()
      .raw()
      .toBuffer()
    for (const [i, p] of frame.slots.entries()) {
      for (let y = p.y; y < p.y + p.h; y++) {
        const start = (frame.width * y + p.x) * 4
        artwork.fill(
          Buffer.from([30 + i * 50, 180, 220, 255]),
          start,
          start + p.w * 4,
        )
      }
    }
    expect(data.equals(artwork), frame.name + ' PNG pixels').toBe(true)
    await page.getByRole('button', { name: 'Print Photo', exact: true }).click()
    await expect(page.getByText('Print preview')).toBeVisible()
    const matches = await page.evaluate(async () => {
      const photos = [
        ...document.querySelectorAll('.review .final, .print-modal .sheet img'),
      ]
      const files = await Promise.all(
        photos.map(async (img) => {
          await img.decode()
          const blob = await (await fetch(img.src)).arrayBuffer()
          return String(
            new Uint8Array(await crypto.subtle.digest('SHA-256', blob)),
          )
        }),
      )
      return files.length === 3 && new Set(files).size === 1
    })
    expect(matches, frame.name + ' preview, print dialog and print sheet').toBe(
      true,
    )
    await page.getByTitle('Close').click()
  }
})
