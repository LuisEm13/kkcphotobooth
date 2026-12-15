import { test, expect } from '@playwright/test'
import { unlock } from './admin'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
const origin = 'http://localhost:5187'
const button = (page, name) => page.getByRole('button', { name, exact: true })
async function mock(page, respond) {
  const headers = {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST,OPTIONS,GET',
    'access-control-allow-headers': 'apikey,x-device,x-admin,content-type',
  }
  const bytes = await sharp('public/village.webp').resize(120).jpeg().toBuffer()
  await page.route('https://kkc.invalid/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({ headers, status: 204 })
    if (req.method() === 'GET')
      return route.fulfill({ headers, contentType: 'image/jpeg', body: bytes })
    const form = await new Request(req.url(), {
      method: 'POST',
      headers: req.headers(),
      body: req.postDataBuffer(),
    }).formData()
    const json = await respond(
      form.get('action'),
      JSON.parse(form.get('data')),
      req.headers(),
      form,
    )
    await route.fulfill({
      headers,
      status: json?.httpStatus || 200,
      json: json || {},
    })
  })
}
test('unpaired phone unlocks management, edits shared settings, browses linked originals, exports and deletes one photo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const session = crypto.randomUUID(),
    secret = '1'.repeat(64)
  const name = 'Pascua de Navidad'
  let items = ['framed', 'raw', 'raw', 'raw', null].map((photoType, i) => ({
    id: i ? crypto.randomUUID() : session,
    session,
    photoType,
    name: i ? 'Original ' + i + ' · ' + name : name,
    original: photoType === 'raw',
    index: i - 1,
    size: 1000,
    thumbSize: 20,
    created: Date.now(),
    status: 'Uploaded',
    width: 120,
    height: 120,
  }))
  let shared = { event: 'Booth party' },
    locked = false
  await mock(page, (action, data, headers) => {
    expect(headers['x-device']).toBeUndefined()
    if (action === 'adminStatus') return { setup: false }
    if (action === 'adminUnlock') return { session: secret }
    if (action !== 'public') expect(headers['x-admin']).toBe(secret)
    if (['public', 'config'].includes(action))
      return { settings: shared, frames: [] }
    if (action === 'settings') shared = data
    if (action === 'gallery') return { items }
    if (action === 'exportFiles')
      return {
        files: Object.fromEntries(
          data.ids.map((id) => [id, 'https://kkc.invalid/photo']),
        ),
      }
    if (action === 'file') return { url: 'https://kkc.invalid/photo' }
    if (action === 'delete') items = items.filter((p) => p.id !== data.id)
    if (action === 'adminLock') locked = true
    if (action === 'devices') return { devices: [] }
  })
  await page.goto(origin + '/settings')
  await unlock(page)
  await expect(page.getByText(/Any browser can upload/)).toBeVisible()
  await page.getByLabel('Event name').fill('Remote Christmas')
  await button(page, 'Save Settings').click()
  await expect.poll(() => shared.event).toBe('Remote Christmas')
  for (const key of [
    'device',
    'resolution',
    'cameraAspect',
    'cameraOrientation',
    'mirror',
    'paper',
    'orientation',
    'duplicate',
    'kiosk',
    'backup',
    'saveRaw',
  ])
    expect(shared).not.toHaveProperty(key)
  await page.getByRole('link', { name: 'Photo Gallery' }).click()
  await button(page, 'Framed Photos 1').click()
  await expect(page.locator('article')).toHaveCount(1)
  await page.locator('.photo').click()
  await button(page, 'View Original Photos').click()
  await button(page, 'Original 2').click()
  await button(page, 'View Framed Photo').click()
  await button(page, 'Close preview').click()
  await button(page, 'Raw Photos 3').click()
  await expect(page.locator('article')).toHaveCount(3)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(375)
  if (await page.locator('.toast').count())
    await page
      .locator('.toast')
      .click({ timeout: 1000 })
      .catch(() => {})
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(450)
  await page.screenshot({ path: 'test-results/remote-gallery.png' })
  await button(page, 'Export').click()
  const zip = page.waitForEvent('download')
  await button(page, 'Download All Photos · ZIP').click()
  const archive = await JSZip.loadAsync(
    await readFile(await (await zip).path()),
  )
  expect(
    archive.file(/^KKC-Christmas-Photos\/Raw Photos\/.*jpg$/),
  ).toHaveLength(3)
  expect(
    archive.file(/^KKC-Christmas-Photos\/Framed Photos\/.*jpg$/),
  ).toHaveLength(1)
  expect(
    archive.file(/^KKC-Christmas-Photos\/Unclassified\/.*jpg$/),
  ).toHaveLength(1)
  page.on('dialog', (d) => d.accept())
  await page.getByTitle('Delete photo').first().click()
  await expect(button(page, 'Raw Photos 2')).toBeVisible()
  await expect(button(page, 'Framed Photos 1')).toBeVisible()
  expect(
    await page.evaluate(async () => {
      const { list } = await import('/src/lib/store.js')
      return (await list('photos')).length
    }),
  ).toBe(0)
  await button(page, 'Lock management').click()
  await expect.poll(() => locked).toBe(true)
  await expect(page.locator('article')).toHaveCount(0)
})
test('remote changes are applied after the current guest finishes, without switching the station camera', async ({
  page,
}) => {
  let changed = false
  await mock(page, (action) => {
    if (action === 'public')
      return {
        settings: {
          lock: true,
          countdown: 1,
          change: !changed,
          device: 'other',
          resolution: 480,
          greeting: changed ? 'Updated greeting' : 'Old greeting',
        },
        frames: [],
      }
  })
  await page.goto(origin)
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { get } = await import('/src/lib/store.js')
        return (await get('config'))?.settings.greeting
      }),
    )
    .toBe('Old greeting')
  await button(page, 'Start Photo Booth').click()
  await expect(button(page, 'Take Photo')).toBeEnabled()
  changed = true
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { get } = await import('/src/lib/store.js')
        const s = (await get('config')).settings
        return [s.greeting, s.device, s.resolution]
      }),
    )
    .toEqual(['Updated greeting', '', 2160])
  await button(page, 'Take Photo').click()
  await expect(page.getByText('Old greeting')).toBeVisible()
  await button(page, 'Start New Session').click()
  await button(page, 'Take Photo').click()
  await expect(page.getByText('Updated greeting')).toBeVisible()
})

test('three-shot offline strip keeps three lossless captures, syncs 4 distinct files once and keeps their shared session', async ({
  page,
  context,
}) => {
  const uploads = []
  const frame = '00000000-0000-4000-8000-00000000000a'
  const expires = new Date(Date.now() + 3600000).toISOString()
  await mock(page, async (action, data, headers, form) => {
    if (action === 'pair') return { credential: 'b'.repeat(64), expires }
    if (action === 'config')
      return {
        settings: {
          lock: true,
          allowFilters: false,
          filter: 'Sepia',
          countdown: 1,
          delay: 0.2,
          frame,
        },
        frames: [],
      }
    if (action === 'upload') {
      expect(headers['x-device']).toBeUndefined()
      expect(headers['x-admin']).toBeUndefined()
      const uploaded = await sharp(
        Buffer.from(await form.get('photo').arrayBuffer()),
      ).metadata()
      expect([uploaded.width, uploaded.height, uploaded.format]).toEqual([
        data.width,
        data.height,
        'jpeg',
      ])
      uploads.push(data)
      return { expires }
    }
  })
  await page.goto(origin + '/#setup=' + 'a'.repeat(64))
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { get } = await import('/src/lib/store.js')
        return (await get('config'))?.settings.frame
      }),
    )
    .toBe(frame)
  await button(page, 'Start Photo Booth').click()
  await button(page, 'Take Photos').click()
  await expect(page.getByAltText('Final photo')).toBeVisible({ timeout: 25000 })
  await context.setOffline(true)
  await button(page, 'Finish & get QR code').click()
  const state = () =>
    page.evaluate(async () => {
      const { list, get } = await import('/src/lib/store.js')
      const photos = await list('photos')
      const draft = await get(sessionStorage.getItem('session'), 'drafts')
      const originals = photos.filter((p) => p.photoType === 'raw')
      const same = await Promise.all(
        originals.map(async (p) => {
          const original = await get(p.id, 'files')
          const hash = async (b) =>
            String(
              new Uint8Array(
                await crypto.subtle.digest('SHA-256', await b.arrayBuffer()),
              ),
            )
          return (
            original.type === 'image/png' &&
            (await hash(original)) === (await hash(draft.shots[p.index]))
          )
        }),
      )
      return {
        pending: (await list('queue')).length,
        synced: photos.filter((p) => p.status === 'Uploaded').length,
        same,
      }
    })
  await expect
    .poll(state)
    .toEqual({ pending: 4, synced: 0, same: [true, true, true] })
  expect(uploads.length).toBe(0)
  await context.setOffline(false)
  await expect
    .poll(state, { timeout: 25000 })
    .toEqual({ pending: 0, synced: 4, same: [true, true, true] })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  expect(uploads).toHaveLength(4)
  expect(new Set(uploads.map((p) => p.id)).size).toBe(4)
  expect(new Set(uploads.map((p) => p.session)).size).toBe(1)
  expect(
    uploads
      .filter((p) => p.photoType === 'raw')
      .map((p) => p.index)
      .sort(),
  ).toEqual([0, 1, 2])
  expect(uploads.filter((p) => p.photoType === 'framed')).toHaveLength(1)
})
test('activity resets the idle timeout but polling does not', async ({
  page,
}) => {
  let locks = 0
  await page.clock.install()
  await mock(page, (action) => {
    if (action === 'adminStatus') return { setup: false }
    if (action === 'adminUnlock') return { session: 'a'.repeat(64) }
    if (['public', 'config'].includes(action))
      return { revision: 'test', settings: {}, frames: [] }
    if (action === 'adminLock') locks++
  })
  await page.goto(origin + '/settings')
  await unlock(page)
  await page.clock.fastForward(14 * 60000)
  await page.keyboard.press('Tab')
  await page.clock.fastForward(14 * 60000)
  await expect(button(page, 'Lock management')).toBeVisible()
  await page.clock.fastForward(61000)
  await expect(page.getByLabel('Administrator password')).toBeVisible()
  await expect.poll(() => locks).toBe(1)
})

test('password rotation remains protected on a tablet without device registration', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  let rotated = false
  await mock(page, (action, data, headers) => {
    expect(headers['x-device']).toBeUndefined()
    if (action === 'adminStatus') return { setup: false }
    if (action === 'adminUnlock') return { session: 'a'.repeat(64) }
    if (['config', 'public'].includes(action))
      return { settings: {}, frames: [] }
    expect(headers['x-admin']).toBe('a'.repeat(64))
    if (action === 'changePassword')
      rotated = !!data.current && data.current !== data.password
  })
  await page.goto(origin + '/settings')
  await unlock(page)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(768)
  page.on('dialog', (d) => d.accept())
  await expect(page.getByLabel('Station name')).toHaveCount(0)
  await expect(button(page, 'Authorize this device')).toHaveCount(0)
  await page
    .getByLabel('Current password', { exact: true })
    .fill('test-only-kkc-operator')
  await page
    .getByLabel('New password', { exact: true })
    .fill('new-fixture-password')
  await page.getByLabel('Repeat new password').fill('new-fixture-password')
  await button(page, 'Change administrator password').click()
  await expect(page.getByLabel('Administrator password')).toBeVisible()
  expect(rotated).toBe(true)
})

test('501 remote photos use paged metadata, batched thumbnails and cached links', async ({
  page,
}) => {
  const photos = Array.from({ length: 501 }, (_, i) => ({
    id: crypto.randomUUID(),
    name: 'Photo ' + i,
    photoType: i % 2 ? 'raw' : 'framed',
    status: 'Uploaded',
    size: 512,
    created: Date.now() - i * 1000,
  }))
  let pages = 0,
    full = 0
  const batches = []
  await mock(page, (action, d) => {
    if (action === 'adminStatus') return { setup: false }
    if (action === 'adminUnlock') return { session: 'e'.repeat(64) }
    if (action === 'config' || action === 'public')
      return { settings: {}, frames: [] }
    if (action === 'gallery') {
      pages++
      const i = photos.findIndex((p) => p.id === d.after) + 1
      return { items: photos.slice(i, i + 200), thumbnails: true }
    }
    if (action === 'thumbnails') {
      batches.push(d.ids)
      return {
        files: Object.fromEntries(
          d.ids.map((id) => [id, 'https://kkc.invalid/thumb/' + id]),
        ),
      }
    }
    if (action === 'file') full++
  })
  await page.goto(origin + '/gallery')
  await unlock(page)
  await expect(button(page, 'All Photos 501')).toBeVisible()
  await expect(button(page, 'Raw Photos 250')).toBeVisible()
  await expect(page.locator('article')).toHaveCount(16)
  await expect(page.locator('article img').first()).toHaveAttribute(
    'src',
    /^blob:/,
  )
  await page.locator('article input[type=checkbox]').first().check()
  await button(page, 'Next').click()
  await expect(page.locator('article img').first()).toHaveAttribute(
    'src',
    /^blob:/,
  )
  await button(page, 'Previous').click()
  await expect(
    page.locator('article input[type=checkbox]').first(),
  ).toBeChecked()
  await expect(page.locator('article img').first()).toHaveAttribute(
    'src',
    /^blob:/,
  )
  expect(pages).toBe(3)
  expect(full).toBe(0)
  expect(batches.some((ids) => ids.length > 1)).toBe(true)
  expect(batches.flat().length).toBe(new Set(batches.flat()).size)
  console.log(
    'Gallery signing requests',
    batches.length,
    'for',
    batches.flat().length,
    'visible thumbnails',
  )
})

async function capture(page, framed = false) {
  await page.goto(origin)
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await (await import('/src/lib/store.js')).get('config'))?.settings
            .countdown,
      ),
    )
    .toBe(1)
  await button(page, 'Start Photo Booth').click()
  await page
    .locator(framed ? '.tile:not(.raw-tile)' : '.raw-tile')
    .first()
    .click()
  await button(page, 'Continue').click()
  await button(page, 'Take Photo').click()
  await expect(page.getByAltText('Final photo')).toBeVisible()
  await button(page, 'Finish & get QR code').click()
}

test('two guest browsers exchange raw and framed photos, resume offline, and poll without refreshing', async ({
  browser,
  page: a,
}) => {
  test.setTimeout(120000)
  const b = await browser.newPage()
  const expires = new Date(Date.now() + 3600000).toISOString()
  const rows = new Map(),
    objects = new Map()
  let unchanged = 0
  for (const [i, page] of [a, b].entries()) {
    const admin = (i ? 'c' : 'd').repeat(64)
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia =
        navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices, {
          video: { width: 640, height: 480 },
        })
      const interval = window.setInterval
      window.setInterval = (fn, ms, ...args) =>
        interval(fn, ms === 20000 ? 750 : ms, ...args)
    })
    await mock(page, async (action, d, h, form) => {
      if (action === 'adminStatus') return { setup: false }
      if (action === 'adminUnlock') {
        expect(d.password).toBe('test-only-kkc-operator')
        return { session: admin }
      }
      if (action === 'public' || action === 'config')
        return {
          settings: {
            countdown: 1,
            allowFilters: false,
            uploadRaw: true,
            upload: true,
          },
          frames: [],
        }
      if (action === 'upload') {
        expect(h['x-device']).toBeUndefined()
        expect(h['x-admin']).toBeUndefined()
        expect(d.sessionKey).toMatch(/^[a-f0-9]{64}$/)
        for (const p of rows.values())
          expect(d.sessionKey === p.sessionKey).toBe(d.session === p.session)
        expect(rows.has(d.id)).toBe(false)
        const file = Buffer.from(await form.get('photo').arrayBuffer())
        const thumb = Buffer.from(await form.get('thumb').arrayBuffer())
        expect(await sharp(file).metadata()).toMatchObject({
          width: d.width,
          height: d.height,
          format: 'jpeg',
        })
        expect((await sharp(thumb).metadata()).width).toBeLessThanOrEqual(380)
        objects.set(d.id, file)
        objects.set(d.id + '.thumb', thumb)
        rows.set(d.id, { ...d, token: undefined, status: 'Uploaded', expires })
        return { expires }
      }
      expect(h['x-admin']).toBe(admin)
      if (action === 'gallery') {
        const revision = 'rev' + rows.size
        if (d.revision === revision) {
          unchanged++
          return { unchanged: true }
        }
        return { revision, items: [...rows.values()] }
      }
      if (action === 'file') {
        expect(objects.has(d.id + (d.small ? '.thumb' : ''))).toBe(true)
        return { url: 'https://kkc.invalid/' + d.id }
      }
    })
  }
  for (const [from, to, total] of [
    [a, b, 3],
    [b, a, 6],
  ]) {
    await to.goto(origin + '/gallery')
    await unlock(to)
    await expect(button(to, 'All Photos ' + (total - 3))).toBeVisible()
    await capture(from)
    await expect(from.getByText('Scan to download').first()).toBeVisible()
    await capture(from, true)
    await expect(
      from
        .locator('[aria-label="Upload status"] small')
        .filter({ hasText: 'Synced' }),
    ).toHaveCount(2)
    await expect(button(to, 'All Photos ' + total)).toBeVisible()
    await button(to, 'Raw Photos ' + (total * 2) / 3).click()
    await expect(to.locator('article')).toHaveCount((total * 2) / 3)
    await button(to, 'Framed Photos ' + total / 3).click()
    await expect(to.locator('article')).toHaveCount(total / 3)
    const downloaded = to.waitForEvent('download')
    await to.getByTitle('Download photo').first().click()
    await downloaded
    expect(objects.size).toBe(total * 2)
  }
  // Stay in the same document so the dev server's lazy preview module
  // is already loaded, just as it is in the installed production PWA.
  await button(b, 'Start New Session').click()
  await b.locator('.raw-tile').click()
  await button(b, 'Continue').click()
  await expect(button(b, 'Take Photo')).toBeEnabled()
  await b.context().setOffline(true)
  await button(b, 'Take Photo').click()
  await expect(b.getByAltText('Final photo')).toBeVisible({ timeout: 20000 })
  await button(b, 'Finish & get QR code').click()
  await expect(b.locator('[aria-label="Upload status"]')).toContainText(
    'Pending',
  )
  expect(rows.size).toBe(6)
  await b.context().setOffline(false)
  await expect(button(a, 'All Photos 7')).toBeVisible()
  await expect(button(a, 'Raw Photos 5')).toBeVisible()
  expect(objects.size).toBe(14)
  expect(unchanged).toBeGreaterThan(0)
  await b.close()
})

test('guest upload survives a 500 and reload, then legacy pending work and approved local-only photos sync once', async ({
  page,
}) => {
  const expires = new Date(Date.now() + 3600000).toISOString()
  const attempts = [],
    rows = new Map()
  let fail = true
  await mock(page, (action, d, h) => {
    if (action === 'config' || action === 'public')
      return {
        settings: { countdown: 1, allowFilters: false, uploadRaw: true },
        frames: [],
      }
    if (action === 'adminStatus') return { setup: false }
    if (action === 'adminUnlock') return { session: 'd'.repeat(64) }
    if (action === 'gallery') return { items: [...rows.values()] }
    if (action === 'upload') {
      expect(h['x-admin']).toBeUndefined()
      expect(h['x-device']).toBeUndefined()
      attempts.push(d)
      if (fail) return { httpStatus: 500, error: 'Temporary storage failure' }
      rows.set(d.id, { ...d, status: 'Uploaded', expires })
      return { expires }
    }
  })
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia =
      navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices, {
        video: { width: 640, height: 480 },
      })
  })
  await capture(page)
  await expect(page.locator('[aria-label="Upload status"]')).toContainText(
    'Failed',
  )
  fail = false
  await page.evaluate(async () => {
    const { list, put, get, atomic } = await import('/src/lib/store.js')
    const [job] = await list('queue')
    await put(job.key, { ...job, next: Date.now() - 1 }, 'queue')
    const [p] = await list('photos')
    const file = await get(p.id, 'files')
    for (const status of ['Pending Sync', 'Local only', 'Upload Failed']) {
      const id = crypto.randomUUID()
      await atomic([
        ['photos', id, { ...p, id, session: id, status }],
        ['files', id, file],
      ])
      if (status === 'Upload Failed') {
        const key = 'upload:' + id
        await put(
          key,
          {
            ...job,
            id,
            key,
            paused: true,
            error: 'Station provisioning required.',
            httpStatus: undefined,
          },
          'queue',
        )
      }
    }
  })
  await page.reload()
  await expect.poll(() => rows.size).toBe(3)
  const repeat = attempts.filter((p) => p.id === attempts[0].id)
  expect(repeat).toHaveLength(2)
  expect(repeat[1].sessionKey).toBe(repeat[0].sessionKey)
  expect(repeat[1].token).toBe(repeat[0].token)
  await page.goto(origin + '/gallery')
  await unlock(page)
  await expect(button(page, 'All Photos 3')).toBeVisible()
  await expect(button(page, 'On this device only (1)')).toBeVisible()
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Sync Pending Photos').click()
  await expect(button(page, 'All Photos 4')).toBeVisible()
  await button(page, 'Sync Pending Photos').click()
  await expect(button(page, 'Sync Pending Photos')).toBeEnabled()
  expect(attempts).toHaveLength(5)
})
