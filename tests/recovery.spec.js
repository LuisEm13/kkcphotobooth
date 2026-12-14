import { test, expect } from '@playwright/test'
import { unlock } from './admin'
const start = async (page) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const { put } = await import('/src/lib/store.js')
    await put('config', {
      settings: { countdown: 1, resolution: 480 },
      frames: [],
    })
  })
  await page.reload()
  await page.locator('.start').click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText(/Connected/)).toBeVisible()
}
test('hide cancels countdown, disconnect during encode keeps the original for review', async ({
  page,
}) => {
  await start(page)
  const shutter = page.getByRole('button', { name: 'Take Photo' })
  await shutter.click()
  await page.locator('.count').waitFor()
  await page.evaluate(() => {
    const video = document.querySelector('video')
    window.originalStream = video.srcObject
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(1200)
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(shutter).toBeEnabled()
  expect(
    await page.evaluate(
      () => document.querySelector('video').srcObject === window.originalStream,
    ),
  ).toBe(true)
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (callback, ...rest) {
      const track = document
        .querySelector('video')
        .srcObject.getVideoTracks()[0]
      track.stop()
      track.dispatchEvent(new Event('ended'))
      original.call(this, (b) => setTimeout(() => callback(b), 200), ...rest)
    }
  })
  await shutter.click()
  await page.getByRole('button', { name: 'Review photos' }).click()
  await page.getByAltText('Final photo').evaluate((i) => i.decode())
  await page.reload()
  await expect(page.getByAltText('Final photo')).toBeVisible()
})
test('browser quota failure preserves review and PNG download', async ({
  page,
}) => {
  await start(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (this.name === 'drafts' && value.shots.length)
        throw new DOMException('Full', 'QuotaExceededError')
      return put.call(this, value, ...args)
    }
  })
  await page.getByRole('button', { name: 'Take Photo' }).click()
  await expect(page.getByText(/Local storage is full/)).toBeVisible()
  await page.getByLabel('Download format').selectOption('PNG')
  const saving = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download Photo' }).click()
  expect((await saving).suggestedFilename()).toMatch(/\.png$/)
  await expect(page.getByAltText('Final photo')).toBeVisible()
})
test('settings and frame drafts survive immediate navigation without a save', async ({
  page,
}) => {
  await page.goto('/#setup=' + 'a'.repeat(64))
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/settings')
  await unlock(page)
  await page.getByLabel('Event name').fill('Draft name')
  await page
    .getByRole('combobox', { name: 'Resolution', exact: true })
    .selectOption('480')
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByLabel('Event name')).toHaveValue('Draft name')
  await expect(
    page.getByRole('combobox', { name: 'Resolution', exact: true }),
  ).toHaveValue('480')
  await page.getByRole('link', { name: 'Frame Manager' }).click()
  await page.getByRole('link', { name: 'Edit', exact: true }).first().click()
  await page.getByLabel('Frame name').fill('My draft')
  await page.getByRole('link', { name: 'Back to Frame Manager' }).click()
  await expect(page.getByText(/Resume frame draft.*My draft/)).toBeVisible()
})

test('storage full pauses retries and keeps queued bytes across reload until manual retry', async ({
  page,
}) => {
  const origin = 'http://localhost:5187'
  const headers = {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'apikey,x-device,content-type',
    'access-control-allow-methods': 'POST,OPTIONS',
  }
  let attempts = 0,
    full = true
  await page.route('https://kkc.invalid/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({ headers, status: 204 })
    const form = await new Request(req.url(), {
      method: 'POST',
      headers: req.headers(),
      body: req.postDataBuffer(),
    }).formData()
    const action = form.get('action')
    if (action === 'upload') {
      attempts++
      if (full)
        return route.fulfill({
          headers,
          status: 507,
          json: { error: 'Storage full' },
        })
      return route.fulfill({
        headers,
        json: { expires: new Date(Date.now() + 60000).toISOString() },
      })
    }
    await route.fulfill({ headers, json: { settings: {}, frames: [] } })
  })
  await page.goto(origin)
  await page.locator('.start').waitFor()
  const id = await page.evaluate(async () => {
    const { atomic, protect } = await import('/src/lib/store.js')
    const { enqueue, sync } = await import('/src/lib/cloud.js')
    await protect('c'.repeat(64), new Date(Date.now() + 600000).toISOString())
    const id = crypto.randomUUID(),
      file = new Blob(['example'], { type: 'image/jpeg' })
    await atomic([
      ['files', id, file],
      ['photos', id, { id, thumb: file, status: 'Pending Sync' }],
      enqueue('upload', id),
    ])
    await sync()
    return id
  })
  expect(attempts).toBe(1)
  await page.reload()
  await page.locator('.start').waitFor()
  const state = await page.evaluate(async (id) => {
    const { get } = await import('/src/lib/store.js')
    const { sync } = await import('/src/lib/cloud.js')
    await sync()
    return [
      (await get('upload:' + id, 'queue')).paused,
      await (await get(id, 'files')).text(),
    ]
  }, id)
  expect(state).toEqual([true, 'example'])
  expect(attempts).toBe(1)
  full = false
  expect(
    await page.evaluate(async (id) => {
      const { get } = await import('/src/lib/store.js')
      const { sync } = await import('/src/lib/cloud.js')
      await sync(true)
      return [
        (await get(id, 'photos')).status,
        !!(await get('upload:' + id, 'queue')),
      ]
    }, id),
  ).toEqual(['Uploaded', false])
  expect(attempts).toBe(2)
})

test('bulk export cancels and splits a large collection without duplicate entries', async ({
  page,
}) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { atomic } = await import('/src/lib/store.js')
    const { exportPhotos } = await import('/src/lib/export.js')
    const png = await (
      await fetch('/frames/Pascua-de-Navidad-Square.png')
    ).blob()
    const photos = Array.from({ length: 18 }, () => ({
      id: crypto.randomUUID(),
      photoType: 'raw',
    }))
    await atomic(photos.map((p) => ['files', p.id, png]))
    const downloads = []
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      downloads.push(this.download)
    }
    try {
      const cancel = new AbortController()
      let stopped = false
      try {
        await exportPhotos(photos, cancel.signal, () => cancel.abort())
      } catch (e) {
        stopped = e.name === 'AbortError'
      }
      const t = performance.now()
      const parts = await exportPhotos(
        [...photos, photos[0]],
        new AbortController().signal,
        () => {},
      )
      return {
        parts,
        stopped,
        downloads,
        ms: Math.round(performance.now() - t),
      }
    } finally {
      HTMLAnchorElement.prototype.click = click
    }
  })
  expect(result.stopped).toBe(true)
  expect(result.parts).toBe(2)
  expect(result.downloads).toEqual([
    'KKC-Christmas-Photos-1.zip',
    'KKC-Christmas-Photos-2.zip',
  ])
  console.log('72.4 MB local ZIP generation ms', result.ms)
})
