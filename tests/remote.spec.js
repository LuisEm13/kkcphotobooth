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
    await route.fulfill({ headers, json: json || {} })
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
  await expect(page.getByText(/management access only/)).toBeVisible()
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
      expect(headers['x-device']).toBe('b'.repeat(64))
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

test('station authorization and password changes are separate controls on an unpaired tablet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  const station = crypto.randomUUID()
  let revoked = false,
    invited = false,
    rotated = false
  await mock(page, (action, data, headers) => {
    expect(headers['x-device']).toBeUndefined()
    if (action === 'adminStatus') return { setup: false }
    if (action === 'adminUnlock') return { session: 'a'.repeat(64) }
    if (['config', 'public'].includes(action))
      return { settings: {}, frames: [] }
    expect(headers['x-admin']).toBe('a'.repeat(64))
    if (action === 'devices')
      return {
        devices: [
          { id: station, device_name: 'West desk', expires_at: '2027-01-01' },
        ],
      }
    if (action === 'invite') {
      invited = data.name === 'North desk'
      return { code: 'c'.repeat(64) }
    }
    if (action === 'revoke') revoked = data.id === station
    if (action === 'changePassword')
      rotated = !!data.current && data.current !== data.password
  })
  await page.goto(origin + '/settings')
  await unlock(page)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(768)
  page.on('dialog', (d) => d.accept())
  await page.getByLabel('Station name').fill('North desk')
  await button(page, 'Create one-time station link').click()
  await expect(page.getByLabel(/Private station link/)).toHaveValue(
    origin + '/#setup=' + 'c'.repeat(64),
  )
  expect(invited).toBe(true)
  await button(page, 'Revoke').click()
  await expect(page.getByText('West desk')).toHaveCount(0)
  expect(revoked).toBe(true)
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
