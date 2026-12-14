import { test, expect } from '@playwright/test'
import sharp from 'sharp'
const pair = '/#setup=' + 'a'.repeat(64)
const button = (page, name) => page.getByRole('button', { name, exact: true })
test('guest landing, management guard and mobile', async ({ page }) => {
  await page.goto('/')
  await expect(button(page, 'Start Photo Booth')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(1300)
  await page.screenshot({ path: 'test-results/welcome.png' })
  await page.getByTitle('Settings').click()
  await expect(page.getByText(/trusted event station/)).toBeVisible()
  await page.goto('/gallery')
  await expect(page.getByText(/trusted event station/)).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await button(page, 'Start Photo Booth').waitFor()
  await page.waitForTimeout(1300)
  await page.screenshot({ path: 'test-results/mobile.png' })
  await button(page, 'Start Photo Booth').click()
  await expect(page.getByText('Choose your frame')).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(390)
  const landscape = await page.locator('.tile').filter({hasText:'Single Landscape'}).locator('.mini').boundingBox()
  expect(landscape.width / landscape.height).toBeCloseTo(1.5, 2)
  await page.goto('/download/bad')
  await expect(page.getByText('Invalid download link.')).toBeVisible()
})
test('station frame PNG and editor', async ({ page }) => {
  await page.goto(pair)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/frames')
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
  const pixels = await page.getByAltText('Composed preview').evaluate(async image => {
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width=600
    canvas.height=800
    const ctx=canvas.getContext('2d')
    ctx.drawImage(image,0,0)
    return [ctx.getImageData(5,5,1,1).data[0], ctx.getImageData(300,400,1,1).data[1]]
  })
  expect(pixels[0]).toBeGreaterThan(240)
  expect(pixels[1]).toBeGreaterThan(15)
  await button(page, 'Save frame').click()
  await expect(page.getByText('Holly', { exact: true })).toBeVisible()
  await page.reload()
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
  await page.getByLabel('Countdown (seconds)').fill('1')
  await button(page, 'Save Settings').click()
  await expect(page.getByText(/Saved on/)).toBeVisible()
  await page.goto('/')
  await button(page, 'Start Photo Booth').click()
  await page.getByText('Double Photo').first().click()
  await page.waitForTimeout(600)
  await page.screenshot({ path: 'test-results/frames.png' })
  await button(page, 'Continue').click()
  await button(page, 'Sepia').click()
  await expect(page.getByText(/Connected/)).toBeVisible()
  await page.waitForTimeout(700)
  await page.screenshot({ path: 'test-results/filter.png' })
  await button(page, 'Continue').click()
  await button(page, 'Take Photos').click()
  await expect(page.getByAltText('Final photo')).toBeVisible({ timeout: 24000 })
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
  await button(page, 'Print Photo').click()
  await expect(page.getByText('Print preview')).toBeVisible()
  await page.getByTitle('Close').click()
  await button(page, 'Start New Session').click()
  await expect(button(page, 'Start Photo Booth')).toBeVisible()
  await page.goto('/gallery')
  await expect(page.getByText('Local only', { exact: true })).toBeVisible()
  await button(page, 'Select all').click()
  const zip = page.waitForEvent('download')
  await button(page, 'Download selected (1)').click()
  expect((await zip).suggestedFilename()).toMatch(/zip$/)
  page.on('dialog', (d) => d.accept())
  await button(page, 'Delete selected').click()
  await expect(page.getByText('No photos to show.')).toBeVisible()
  expect(errors).toEqual([])
})
test('production offline single capture and reload', async ({
  page,
  context,
}) => {
  await page.goto('http://localhost:4186/')
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await context.setOffline(true)
  await button(page, 'Start Photo Booth').click()
  await button(page, 'Continue').click()
  await button(page, 'Continue').click()
  await button(page, 'Take Photo').click()
  await expect(page.getByAltText('Final photo')).toBeVisible({ timeout: 18000 })
  await page.reload()
  await expect(page.getByAltText('Final photo')).toBeVisible()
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
  await button(page, 'Mirror on').click()
  await expect(button(page, 'Mirror off')).toBeVisible()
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
    'access-control-allow-headers': 'apikey,x-device,content-type',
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
    if (action === 'pair') json = { credential: 'b'.repeat(64), expires }
    if (action === 'config' || action === 'public')
      json = {
        settings: { lock: true, allowFilters: false, countdown: 1 },
        frames: [],
      }
    if (action === 'upload') {
      expect(req.headers()['x-device']).toBe('b'.repeat(64))
      uploads++
      token = data.token
      expect(form.get('photo').type).toBe('image/jpeg')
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
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(origin + '/download/' + token)
  await expect(page.getByAltText('Your photo')).toBeVisible()
  expect(uploads).toBe(1)
})
