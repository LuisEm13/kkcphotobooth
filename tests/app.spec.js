import { unlock } from './admin'
import { test, expect } from '@playwright/test'
import sharp from 'sharp'
import JSZip from 'jszip'
import { readFile } from 'node:fs/promises'
const pair = '/#setup=' + 'a'.repeat(64)
const button = (page, name) => page.getByRole('button', { name, exact: true })
async function checkLogo(image, src = '/kkcphotoboothlogo.png') {
  await expect(image).toHaveAttribute('src', src)
  await image.evaluate((img) => img.decode())
  await expect(image).toBeVisible()
}
test('guest landing, management guard and mobile', async ({ page }) => {
  await page.goto('/')
  await expect(button(page, 'Start Photo Booth')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(1300)
  await page.getByAltText('Pascua de Navidad').evaluate((img) => img.decode())
  await expect(page.getByText('KKC Worship Hall')).toBeVisible()
  await expect(page.getByText('Luke 2:10–11')).toBeVisible()
  await checkLogo(page.locator('.church-mark'), '/logokkc.png')
  await page.screenshot({ path: 'test-results/welcome.png' })
  await page.getByTitle('Settings').click()
  await expect(page.getByText(/trusted event station/)).toBeVisible()
  await page.goto('/gallery')
  await expect(page.getByText(/trusted event station/)).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await button(page, 'Start Photo Booth').waitFor()
  await page.waitForTimeout(1300)
  await expect(page.getByText('Luke 2:10–11')).toBeHidden()
  await checkLogo(page.locator('.church-mark'), '/logokkc.png')
  await expect(button(page, 'Start Photo Booth')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/mobile.png' })
  await button(page, 'Start Photo Booth').click()
  await expect(page.locator('.tile')).toHaveCount(8)
  await expect(page.locator('.chosen')).toContainText('Raw Photo (No Frame)')
  await checkLogo(page.locator('.booth-brand img'))
  const mark = await page.locator('.booth-brand img').boundingBox()
  expect(mark.x + mark.width / 2).toBeCloseTo(page.viewportSize().width / 2, 1)
  await button(page, 'Continue').click()
  await expect(button(page, 'Take Photo')).toBeVisible()
  await expect(button(page, 'Switch to back camera')).toBeInViewport({
    ratio: 1,
  })
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(390)
  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(page.getByTitle('Switch camera')).toHaveCount(0)
  await page.goto('/download/bad')
  await expect(page.getByText('Invalid download link.')).toBeVisible()
  await checkLogo(page.locator('.download-mark'))
})
test('Settings accepts a same-tab setup link and remembers this profile', async ({
  page,
  browser,
}) => {
  await page.goto('/settings')
  await expect(page.getByText(/trusted event station/)).toBeVisible()
  await page.evaluate(() => {
    location.hash = 'setup=' + 'a'.repeat(64)
  })
  await unlock(page)
  await expect(page).toHaveURL(/\/settings$/)
  await checkLogo(page.locator('.wordmark img'))
  await page.getByText('Lock management').click()
  await checkLogo(page.locator('.admin-gate img'))
  await page.getByLabel('Administrator password').fill('not-the-right-password')
  await page.getByText('Unlock management', { exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Incorrect')
  await unlock(page)
  await page.getByRole('link', { name: 'Frame Manager' }).click()
  await expect(button(page, 'Add Custom Frame')).toBeVisible()
  await page.goto('/')
  await page.getByTitle('Settings').click()
  await unlock(page)
  await expect(button(page, 'Save Settings')).toBeVisible()
  const guest = await browser.newPage()
  await guest.goto(page.url())
  await expect(guest.getByText(/trusted event station/)).toBeVisible()
  await guest.close()
})
test('station frame PNG and editor', async ({ page }) => {
  await page.goto(pair)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/frames')
  await unlock(page)
  const file = await sharp(
    Buffer.from(
      '<svg width="600" height="800"><rect width="600" height="800" fill="none" stroke="red" stroke-width="100"/></svg>',
    ),
  )
    .png()
    .toBuffer()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'Holly.png', mimeType: 'image/png', buffer: file })
  await expect(page.getByLabel('Frame name')).toHaveValue('Holly')
  await expect(page.getByLabel('Width', { exact: true })).toHaveValue('500')
  await button(page, 'Add').click()
  await page.getByTitle('Undo').click()
  await expect(page.locator('.area')).toHaveCount(1)
  await button(page, 'Sample preview').click()
  await expect(page.getByAltText('Composed preview')).toBeVisible()
  const pixels = await page
    .getByAltText('Composed preview')
    .evaluate(async (image) => {
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = 600
      canvas.height = 800
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      return [
        ctx.getImageData(5, 5, 1, 1).data[0],
        ctx.getImageData(300, 400, 1, 1).data[1],
      ]
    })
  expect(pixels[0]).toBeGreaterThan(240)
  expect(pixels[1]).toBeGreaterThan(15)
  await button(page, 'Save frame').click()
  await expect(page.getByText('Holly', { exact: true })).toBeVisible()
  await page.reload()
  await unlock(page)
  await expect(page.getByText('Holly', { exact: true })).toBeVisible()
})
test('capture, retake, download, gallery, print and export', async ({
  page,
}) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(pair)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/settings')
  await unlock(page)
  await page.getByLabel('Countdown (seconds)').fill('1')
  await button(page, 'Save Settings').click()
  await expect(page.getByText(/Saved on/)).toBeVisible()
  await page.goto('/')
  await button(page, 'Start Photo Booth').click()
  await page.locator('.tile').filter({ hasText: 'Double' }).click()
  await page.waitForTimeout(600)
  await page.screenshot({ path: 'test-results/frames.png' })
  await button(page, 'Continue').click()
  await button(page, 'Sepia').click()
  await expect(page.getByText(/Connected/)).toBeVisible()
  await page.waitForTimeout(700)
  await page.screenshot({ path: 'test-results/filter.png' })
  await button(page, 'Continue').click()
  await button(page, 'Take Photos').click()
  await expect(page.getByAltText('Final photo')).toBeVisible({
    timeout: 24000,
  })
  await page.screenshot({ path: 'test-results/preview.png' })
  await button(page, 'Photo 2').click()
  await button(page, 'Take Photo').click()
  await expect(page.getByAltText('Final photo')).toBeVisible()
  await page.reload()
  await expect(page.getByAltText('Final photo')).toBeVisible()
  await page.getByLabel('Download format').selectOption('PNG')
  const event = page.waitForEvent('download')
  await button(page, 'Download Photo').click()
  const meta = await sharp(await (await event).path()).metadata()
  expect([meta.width, meta.height, meta.format]).toEqual([1200, 1800, 'png'])
  await expect(button(page, 'Download Original 1')).toBeEnabled()
  const originalDownload = page.waitForEvent('download')
  await button(page, 'Download Original 1').click()
  const originalBytes = await readFile(await (await originalDownload).path())
  await button(page, 'Print Photo').click()
  await expect(page.getByText('Print preview')).toBeVisible()
  await page.getByTitle('Close').click()
  await button(page, 'Start New Session').click()
  await expect(
    page.getByRole('heading', { name: 'Choose your photo' }),
  ).toBeVisible()
  await expect(page.locator('.chosen')).toContainText('Raw Photo (No Frame)')
  await button(page, 'Continue').click()
  await expect(button(page, 'Take Photo')).toBeEnabled()
  await page.goto('/gallery')
  await unlock(page)
  await expect(page.getByText('Local only', { exact: true })).toHaveCount(3)
  await button(page, 'Select all').click()
  const zip = page.waitForEvent('download')
  await button(page, 'Download selected (3)').click()
  const contents = await JSZip.loadAsync(
    await readFile(await (await zip).path()),
  )
  expect(
    contents.file(/^KKC-Christmas-Photos\/Raw Photos\/.*\.png$/),
  ).toHaveLength(2)
  expect(contents.file(/\.jpg$/)).toHaveLength(1)
  const stored = await Promise.all(
    contents
      .file(/^KKC-Christmas-Photos\/Raw Photos\/.*\.png$/)
      .map((f) => f.async('nodebuffer')),
  )
  expect(stored.some((file) => file.equals(originalBytes))).toBe(true)
  expect(
    contents.file(/^KKC-Christmas-Photos\/Framed Photos\/.*\.jpg$/),
  ).toHaveLength(1)
  page.on('dialog', (d) => d.accept())
  await button(page, 'Delete selected').click()
  await expect(page.getByText('No photos to show.')).toBeVisible()
  expect(errors).toEqual([])
})
test('raw retention and guest permissions are independent of framed output', async ({
  page,
}) => {
  await page.goto(pair)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/settings')
  await unlock(page)
  await expect(page.getByLabel('Upload raw photos to Supabase')).toBeChecked()
  await expect(page.getByLabel('Save raw photos locally')).toBeChecked()
  await page.getByLabel('Countdown (seconds)').fill('1')
  await page
    .getByLabel('Default filter for custom frames')
    .selectOption('Sepia')
  await page.getByLabel('Allow guests to download originals').uncheck()
  await page.getByLabel('Save final framed photos').uncheck()
  await page.getByLabel('Skip frame selection at start').check()
  await button(page, 'Save Settings').click()
  await expect(page.getByText(/Saved on/)).toBeVisible()
  await page.goto('/')
  await button(page, 'Start Photo Booth').click()
  await expect(page.getByText(/Connected/)).toBeVisible()
  await button(page, 'Mirror preview off').click()
  await button(page, 'Take Photo').click()
  await expect(page.getByAltText('Final photo')).toBeVisible()
  await expect(page.getByLabel('Download format')).toHaveCount(0)
  await expect(button(page, 'Download Photo')).toHaveCount(0)
  await expect(page.getByLabel('Change Filter')).toHaveCount(0)
  const same = await page.evaluate(async () => {
    const { get } = await import('/src/lib/store.js')
    const id = sessionStorage.getItem('session')
    const draft = await get(id, 'drafts')
    const original = draft.shots[0]
    const preview = await (
      await fetch(document.querySelector('img.final').src)
    ).blob()
    const digest = async (file) =>
      String(
        new Uint8Array(
          await crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
        ),
      )
    return (
      original.type === 'image/png' &&
      draft.filter === 'Original' &&
      !draft.mirrors[0] &&
      (await digest(original)) === (await digest(preview))
    )
  })
  expect(same).toBe(true)
  await button(page, 'Start New Session').click()
  await expect(
    page.getByRole('heading', { name: 'Choose your photo' }),
  ).toBeVisible()
  await expect(page.locator('.chosen')).toContainText('Raw Photo (No Frame)')
  const saved = await page.evaluate(async () => {
    const { get, list } = await import('/src/lib/store.js')
    const photos = await list('photos')
    const drafts = await list('drafts')
    return {
      photos: photos.length,
      original: photos[0].original,
      shareable: photos[0].shareable,
      type: (await get(photos[0].id, 'files')).type,
      pending: (await list('queue')).length,
      draftIds: drafts.map((draft) => draft.id),
      photoId: photos[0].id,
      session: sessionStorage.getItem('session'),
      shots: drafts[0].shots,
    }
  })
  expect(saved).toMatchObject({
    photos: 1,
    original: true,
    shareable: false,
    type: 'image/png',
    pending: 0,
    draftIds: [saved.session],
    shots: [],
  })
  expect(saved.session).not.toBe(saved.photoId)
  await page.reload()
  await expect(
    page.getByRole('heading', { name: 'Choose your photo' }),
  ).toBeVisible()
  await button(page, 'Back').click()
  await expect(button(page, 'Start Photo Booth')).toBeVisible()
})
test('production offline single capture and reload', async ({
  page,
  context,
}) => {
  await context.route('https://*.supabase.co/**', (route) => route.abort())
  await page.goto('http://localhost:4186/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await context.setOffline(true)
  await page.reload()
  await checkLogo(page.locator('.church-mark'), '/logokkc.png')
  await page.getByAltText('Pascua de Navidad').evaluate((img) => img.decode())
  await button(page, 'Start Photo Booth').click()
  await expect(page.locator('.tile')).toHaveCount(8)
  await page
    .locator('.tile img')
    .evaluateAll((images) => Promise.all(images.map((img) => img.decode())))
  await button(page, 'Continue').click()
  await expect(page.getByText(/Connected/)).toBeVisible()
  const size = await page
    .locator('video')
    .evaluate((v) => [v.videoWidth, v.videoHeight])
  await button(page, 'Take Photo').click()
  await expect(page.getByAltText('Final photo')).toBeVisible({
    timeout: 18000,
  })
  await page.reload()
  await expect(page.getByAltText('Final photo')).toBeVisible()
  await expect(page.getByLabel('Change Filter')).toHaveCount(0)
  for (const format of ['PNG', 'JPEG']) {
    await page.getByLabel('Download format').selectOption(format)
    const pending = page.waitForEvent('download')
    await button(page, 'Download Photo').click()
    const meta = await sharp(await (await pending).path()).metadata()
    expect([meta.width, meta.height]).toEqual(size)
    expect(meta.format).toBe(format.toLowerCase())
  }
  await button(page, 'Start New Session').click()
  await expect(
    page.getByRole('heading', { name: 'Choose your photo' }),
  ).toBeVisible()
})
test('default camera stays on this station across sync, reload and temporary disconnection', async ({
  page,
}) => {
  const origin = 'http://localhost:5187'
  const headers = {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST,OPTIONS',
    'access-control-allow-headers': 'apikey,x-device,x-admin,content-type',
  }
  let synced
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
    if (action === 'settings') synced = JSON.parse(form.get('data'))
    const responses = {
      pair: {
        credential: 'b'.repeat(64),
        expires: new Date(Date.now() + 600000).toISOString(),
      },
      adminStatus: { setup: false },
      adminUnlock: { session: 'a'.repeat(64) },
      config: { settings: { lock: true, device: 'other-station' }, frames: [] },
    }
    await route.fulfill({ headers, json: responses[action] || {} })
  })
  await page.addInitScript(() => {
    const media = navigator.mediaDevices
    const open = media.getUserMedia.bind(media)
    window.camerasOpened = []
    media.enumerateDevices = async () =>
      window.camerasOpened.length
        ? [
            { kind: 'videoinput', deviceId: 'built-in', label: 'Built-in' },
            { kind: 'videoinput', deviceId: 'usb', label: 'USB camera' },
          ]
        : []
    media.getUserMedia = async ({ video }) => {
      const id = video.deviceId?.exact || 'built-in'
      window.camerasOpened.push(id)
      if (id === 'usb' && sessionStorage.getItem('unplugged'))
        throw new DOMException('Disconnected', 'OverconstrainedError')
      const stream = await open({ audio: false, video: true })
      stream.getVideoTracks()[0].getSettings = () => ({ deviceId: id })
      return stream
    }
  })
  await page.goto(origin + '/settings' + pair.slice(1))
  await unlock(page)
  const picker = page.getByRole('combobox', {
    name: 'Default camera',
    exact: true,
  })
  await expect(picker).toHaveValue('')
  expect(await page.evaluate(() => window.camerasOpened)).toEqual([])
  await button(page, 'Test camera').click()
  await picker.selectOption('usb')
  await expect
    .poll(() => page.evaluate(() => window.camerasOpened.at(-1)))
    .toBe('usb')
  await button(page, 'Stop camera').click()
  await button(page, 'Save Settings').click()
  await expect.poll(() => synced).toBeDefined()
  expect(synced).not.toHaveProperty('device')
  await expect(page.getByText(/0 pending/)).toBeVisible()
  await page.reload()
  await unlock(page)
  await expect(picker).toHaveValue('usb')
  for (const unplugged of [false, true, false]) {
    await page.evaluate((missing) => {
      if (missing) sessionStorage.setItem('unplugged', 'yes')
      else sessionStorage.removeItem('unplugged')
    }, unplugged)
    await page.goto(origin)
    await button(page, 'Start Photo Booth').click()
    await expect(button(page, 'Take Photo')).toBeEnabled()
    await expect(page.getByRole('combobox')).toHaveCount(0)
    await expect(page.getByTitle('Switch camera')).toHaveCount(0)
    expect(await page.evaluate(() => window.camerasOpened)).toEqual(
      unplugged ? ['usb', 'built-in'] : ['usb'],
    )
    await expect(page.getByText(/Default camera unavailable/)).toHaveCount(
      unplugged ? 1 : 0,
    )
  }
})
test('camera denial, retry, fullscreen and station locking', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const media = navigator.mediaDevices,
      original = media.getUserMedia.bind(media)
    let deny = true
    media.getUserMedia = (options) => {
      if (deny) {
        deny = false
        return Promise.reject(new DOMException('Denied', 'NotAllowedError'))
      }
      return original(options)
    }
  })
  await page.goto('/')
  await page.getByTitle('Fullscreen', { exact: true }).click()
  await expect(page.getByTitle('Settings')).toHaveCount(0)
  await page.getByTitle('Exit fullscreen').click()
  await button(page, 'Start Photo Booth').click()
  await button(page, 'Continue').click()
  await expect(page.getByRole('alert')).toContainText('permission denied')
  await button(page, 'Retry').click()
  await expect(page.getByText(/Connected/)).toBeVisible()
  await button(page, 'Mirror preview off').click()
  await expect(button(page, 'Mirror preview on')).toBeVisible()
})
test('simulated cloud pairs, queues offline, resumes once, and renders a QR download', async ({
  page,
  context,
}) => {
  let uploads = 0,
    token = ''
  const origin = 'http://localhost:5187'
  const headers = {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST,OPTIONS',
    'access-control-allow-headers': 'apikey,x-device,x-admin,content-type',
  }
  await page.route('https://kkc.invalid/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({ headers, status: 204 })
    if (req.url().endsWith('signed'))
      return route.fulfill({
        headers,
        contentType: 'image/jpeg',
        body: await sharp('public/village.webp').jpeg().toBuffer(),
      })
    const form = await new Request(req.url(), {
      method: 'POST',
      headers: req.headers(),
      body: req.postDataBuffer(),
    }).formData()
    const action = form.get('action'),
      data = JSON.parse(form.get('data'))
    const expires = new Date(Date.now() + 604800000).toISOString()
    let json = {}
    if (action === 'adminStatus') json = { setup: false }
    if (action === 'adminUnlock') json = { session: 'a'.repeat(64) }
    if (action === 'gallery') json = { items: [] }
    if (action === 'pair') json = { credential: 'b'.repeat(64), expires }
    if (action === 'config' || action === 'public')
      json = {
        settings: {
          lock: true,
          allowFilters: false,
          countdown: 1,
          uploadRaw: true,
          backup: false,
        },
        frames: [],
      }
    if (action === 'upload') {
      expect(req.headers()['x-device']).toBeUndefined()
      uploads++
      token = data.token
      expect(req.headers().apikey).toBe('sb_publishable_test')
      expect(form.get('capture0')).toBeNull()
      expect(form.get('photo').type).toBe('image/jpeg')
      expect(data.photoType).toBe('raw')
      expect(data.original).toBe(true)
      expect(form.get('thumb').size).toBeLessThan(1000000)
      json = { expires }
    }
    if (action === 'redeem') {
      expect(data.token).toBe(token)
      json = { url: 'https://kkc.invalid/signed' }
    }
    await route.fulfill({ headers, json })
  })
  await page.goto(origin + pair)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.waitForTimeout(800)
  await button(page, 'Start Photo Booth').click()
  await button(page, 'Take Photo').click()
  await expect(page.getByAltText('Final photo')).toBeVisible()
  await context.setOffline(true)
  await button(page, 'Finish & get QR code').click()
  await expect(page.getByText(/Offline · QR/)).toBeVisible()
  expect(uploads).toBe(0)
  await context.setOffline(false)
  await expect(page.getByText('Scan to download')).toBeVisible()
  expect(uploads).toBe(1)
  await page.goto(origin + '/gallery')
  await unlock(page)
  await button(page, 'Export').click()
  const exportButton = button(page, 'Download All Photos · ZIP')
  await expect(exportButton).toBeEnabled()
  // Load the on-demand ZIP module on the dev server before disconnecting.
  const warm = page.waitForEvent('download')
  await exportButton.click()
  await warm
  await context.setOffline(true)
  await unlock(page)
  await button(page, 'Export').click()
  const exportEvent = page.waitForEvent('download')
  await exportButton.click()
  const zip = await JSZip.loadAsync(
    await readFile(await (await exportEvent).path()),
  )
  expect(zip.file(/^KKC-Christmas-Photos\/Raw Photos\/.+\.png$/)).toHaveLength(
    1,
  )
  await context.setOffline(false)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(origin + '/download/share#' + token)
  await expect(page.getByAltText('Your photo')).toBeVisible()
  await page.getByAltText('Pascua de Navidad').evaluate((img) => img.decode())
  await expect(button(page, 'Download Photo')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/guest-download.png' })
  expect(uploads).toBe(1)
})
test('Pascua de Navidad fits one photo in a 4 x 6 print with the poster artwork intact', async ({
  page,
}) => {
  await page.goto('/')
  await button(page, 'Start Photo Booth').click()
  const frame = page
    .locator('.tile')
    .filter({ has: page.getByText('Pascua de Navidad', { exact: true }) })
  await expect(frame).toContainText('1 photo')
  await frame.click()
  await button(page, 'Continue').click()
  await button(page, 'Continue').click()
  await button(page, 'Take Photo').click()
  await expect(page.getByAltText('Final photo')).toBeVisible({
    timeout: 18000,
  })
  await page.getByLabel('Download format').selectOption('PNG')
  const result = page.waitForEvent('download')
  await button(page, 'Download Photo').click()
  const image = sharp(await (await result).path())
  const { data, info } = await image
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  expect([info.width, info.height]).toEqual([1200, 1800])
  const sample = (x, y) => [
    ...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3),
  ]
  // Chromium's fake camera is green. Only the middle should show it.
  expect(sample(600, 900)[1]).toBeGreaterThan(80)
  for (const [x, y] of [
    [25, 900],
    [1175, 900],
    [600, 1660],
  ]) {
    const [red, green] = sample(x, y)
    expect(red).toBeGreaterThan(green)
  }
})

test('all seven Navidad layouts show each capture in order with the print overlay', async ({
  page,
}) => {
  const frames = JSON.parse(await readFile('src/event-frame.json', 'utf8'))
  await page.goto('/')
  await button(page, 'Start Photo Booth').click()
  const tiles = page
    .getByRole('region', { name: 'Custom Frames' })
    .locator('.tile')
  await expect(tiles).toHaveCount(7)
  await expect(tiles.locator('strong')).toHaveText(frames.map((f) => f.name))
  await tiles.nth(5).click()
  await page
    .locator('.tile img')
    .evaluateAll((images) => Promise.all(images.map((img) => img.decode())))
  await page.screenshot({ path: 'test-results/navidad.png', fullPage: true })
  const rendered = await page.evaluate(async (frames) => {
    const { compose, canvas, encode, inspect } =
      await import('/src/lib/image.js')
    const samples = []
    for (const color of ['#478abb', '#39a869', '#a54d45', '#ddb151']) {
      const c = canvas(320, 240)
      const ctx = c.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, c.width, c.height)
      samples.push(await encode(c, 'image/png'))
    }
    const results = []
    for (const frame of frames) {
      const { slots } = await inspect(frame.artwork)
      const c = await compose(
        { ...frame, file: frame.artwork },
        samples,
        'Original',
        'KKC',
      )
      const colors = frame.slots.map((p) =>
        Array.from(
          c.getContext('2d').getImageData(p.x + p.w / 2, p.y + p.h / 2, 1, 1)
            .data,
        ),
      )
      // Every pixel of each generated opening must be filled by its
      // own capture all the way to the edges, including the corners.
      if (frame.slots.length > 1) {
        for (const [i, p] of frame.slots.entries()) {
          const pixels = c
            .getContext('2d')
            .getImageData(p.x, p.y, p.w, p.h).data
          if (pixels.some((v, index) => v !== colors[i][index % 4]))
            throw Error(frame.name + ' capture clipped in slot ' + (i + 1))
        }
      }
      results.push({ size: [c.width, c.height], colors, slots })
    }
    return results
  }, frames)
  const counts = [1, 1, 2, 3, 4, 4, 1]
  for (const [i, r] of rendered.entries()) {
    expect(r.slots).toHaveLength(counts[i])
    if (counts[i] > 1) expect(r.slots).toEqual(frames[i].slots)
    expect(r.size).toEqual([frames[i].width, frames[i].height])
    expect(r.colors).toEqual(
      [
        [71, 138, 187, 255],
        [57, 168, 105, 255],
        [165, 77, 69, 255],
        [221, 177, 81, 255],
      ].slice(0, counts[i]),
    )
  }
})
