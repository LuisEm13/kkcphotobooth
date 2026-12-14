import { unlock } from './admin'
import { test, expect } from '@playwright/test'
import sharp from 'sharp'

const layoutId = '00000000-0000-4000-8000-000000000000'
const setup = '/#setup=' + 'a'.repeat(64)
const group = (page, name) => page.getByRole('region', { name })
const card = (page, name) =>
  page
    .getByRole('article')
    .filter({ has: page.getByText(name, { exact: true }) })
const png = async (width, height) => ({
  name: 'Booth.png',
  mimeType: 'image/png',
  buffer: await sharp(
    Buffer.from(
      `<svg width="${width}" height="${height}"><rect width="100%" height="100%" fill="none" stroke="#b83420" stroke-width="40"/></svg>`,
    ),
  )
    .png()
    .toBuffer(),
})

test('raw is permanent and cannot be edited', async ({ page }) => {
  await page.goto(setup)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/frames/editor/' + layoutId.slice(0, -1) + 'e')
  await unlock(page)
  await expect(page.getByText(/Raw Photo is permanent/)).toBeVisible()
  await page.getByText('Return to Frame Manager').click()
  const raw = group(page, 'Raw Photo (No Frame)')
  await expect(raw.locator('article')).toHaveCount(1)
  await expect(raw.getByTitle('Duplicate')).toHaveCount(0)
  await expect(raw.getByTitle('Delete')).toHaveCount(0)
  await expect(raw.getByText('Disable')).toHaveCount(0)
  const seasonal = group(page, 'Custom Frames')
  await expect(seasonal.locator('article')).toHaveCount(7)
  await card(page, 'Pascua de Navidad').getByText('Disable').click()
  page.on('dialog', (dialog) => dialog.accept())
  await card(page, 'Pascua de Navidad · Square').getByTitle('Delete').click()
  await expect(seasonal.locator('article')).toHaveCount(6)
  await page.reload()
  await unlock(page)
  await expect(seasonal.locator('article')).toHaveCount(6)
  await page.getByText('Restore hidden Pascua de Navidad frames (2)').click()
  await expect(seasonal.getByText('Disable', { exact: true })).toHaveCount(7)
})

test('multiple same-name PNGs, preferred frame, disabling, duplication and deletion', async ({
  page,
}) => {
  await page.goto(setup)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/frames')
  await unlock(page)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add Custom Frame' }).click()
  await (await chooser).setFiles([await png(600, 300), await png(360, 640)])
  for (const [name, width] of [
    ['Red landscape', 600],
    ['Red portrait', 360],
  ]) {
    await expect(page.getByLabel('Output width')).toHaveValue(String(width))
    await page.getByLabel('Frame name').fill(name)
    await page.getByText('Save frame', { exact: true }).click()
  }
  await expect(card(page, 'Red landscape')).toContainText('1 photo · Landscape')
  await expect(card(page, 'Red portrait')).toContainText('1 photo · Portrait')
  for (const name of ['Red landscape', 'Red portrait']) {
    const image = card(page, name).getByRole('img')
    await expect(image).toBeVisible()
    await image.evaluate((el) => el.decode())
    expect((await image.boundingBox()).width).toBeGreaterThan(50)
  }
  await page.screenshot({ path: 'test-results/manager.png' })
  await card(page, 'Red portrait').getByTitle('Duplicate').click()
  await expect(card(page, 'Red portrait copy')).toBeVisible()
  await card(page, 'Red portrait').getByTitle('Set as preferred').click()
  await expect(card(page, 'Red portrait')).toHaveClass(/preferred/)
  await card(page, 'Red portrait').getByText('Disable').click()
  await expect(card(page, 'Raw Photo (No Frame)')).toHaveClass(/preferred/)
  await page.goto('/settings')
  await unlock(page)
  const select = page.getByLabel('Preferred capture mode')
  await expect(
    select.locator('optgroup[label="Raw Photo (No Frame)"] option'),
  ).toHaveCount(1)
  await select.selectOption({ label: 'Red landscape · 1 photo · Landscape' })
  await page.getByText('Save Settings', { exact: true }).click()
  await expect(page.getByText(/Saved on/)).toBeVisible()
  await page.goto('/')
  await page.getByText('Start Photo Booth').click()
  await expect(page.locator('.chosen')).toContainText('Red landscape')
  await expect(
    group(page, 'Raw Photo (No Frame)').locator('.tile'),
  ).toHaveCount(1)
  await expect(
    group(page, 'Custom Frames').getByText('Red portrait', { exact: true }),
  ).toHaveCount(0)
  await page.goto('/frames')
  await unlock(page)
  page.on('dialog', (d) => d.accept())
  await card(page, 'Red landscape').getByTitle('Delete').click()
  await expect(card(page, 'Raw Photo (No Frame)')).toHaveClass(/preferred/)
  await page.reload()
  await unlock(page)
  await expect(card(page, 'Red landscape')).toHaveCount(0)
  await expect(card(page, 'Red portrait copy')).toBeVisible()
  await card(page, 'Red portrait').getByText('Enable').click()
  await expect(card(page, 'Red portrait').getByText('Disable')).toBeVisible()
  await expect(card(page, 'Red portrait').getByRole('img')).toBeVisible()
})

test('cloud PNGs merge with layouts, reuse cached artwork and fall back when removed', async ({
  page,
}) => {
  const origin = 'http://localhost:5187'
  const headers = {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST,OPTIONS,GET',
    'access-control-allow-headers': 'apikey,x-device,x-admin,content-type',
  }
  const files = new Map()
  const records = new Map()
  let settings = {}
  let downloads = 0
  let unavailable = false
  await page.route('https://kkc.invalid/**', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS')
      return route.fulfill({ headers, status: 204 })
    if (req.method() === 'GET') {
      downloads++
      return route.fulfill({
        headers,
        contentType: 'image/png',
        body: files.get(req.url().split('/').pop()),
      })
    }
    const form = await new Request(req.url(), {
      method: 'POST',
      headers: req.headers(),
      body: req.postDataBuffer(),
    }).formData()
    const action = form.get('action'),
      data = JSON.parse(form.get('data'))
    let json = {}
    if (action === 'adminStatus') json = { setup: false }
    if (action === 'adminUnlock') json = { session: 'a'.repeat(64) }
    if (action === 'pair')
      json = {
        credential: 'd'.repeat(64),
        expires: new Date(Date.now() + 60000).toISOString(),
      }
    if (action === 'frame') {
      expect(req.headers()['x-device']).toBeUndefined()
      expect(req.headers()['x-admin']).toBe('a'.repeat(64))
      expect(data.id).not.toBe(layoutId)
      files.set(data.id, Buffer.from(await form.get('file').arrayBuffer()))
      records.set(data.id, data)
    }
    if (action === 'settings') settings = data
    if (action === 'config' || action === 'public') {
      const frames = [{ id: layoutId, active: false }]
      for (const frame of records.values()) {
        frames.push({
          ...frame,
          ...(unavailable
            ? { unavailable: true, version: 'missing' }
            : data.versions?.[frame.id] === frame.version
              ? { cached: true }
              : { url: 'https://kkc.invalid/' + frame.id }),
        })
      }
      json = { settings, frames }
    }
    await route.fulfill({ headers, json })
  })
  await page.goto(origin + setup)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto(origin + '/frames')
  await unlock(page)
  await page
    .locator('input[type=file]')
    .setInputFiles([await png(300, 600), await png(600, 300)])
  for (const [name, width] of [
    ['North', 300],
    ['South', 600],
  ]) {
    await expect(page.getByLabel('Output width')).toHaveValue(String(width))
    await page.getByLabel('Frame name').fill(name)
    await page.getByText('Save frame', { exact: true }).click()
  }
  await expect.poll(() => records.size).toBe(2)
  await card(page, 'South').getByTitle('Set as preferred').click()
  await expect.poll(() => records.get(settings.frame)?.name).toBe('South')
  await expect(page.getByText(/0 pending/)).toBeVisible()
  await page.evaluate(async () => {
    const { remove } = await import('/src/lib/store.js')
    await remove('config')
  })
  await page.reload()
  await unlock(page)
  await expect(card(page, 'South')).toHaveClass(/preferred/)
  expect(downloads).toBe(2)
  await expect(group(page, 'Custom Frames').locator('article')).toHaveCount(9)
  await page.reload()
  await unlock(page)
  await expect(card(page, 'North')).toBeVisible()
  await expect(
    group(page, 'Raw Photo (No Frame)').locator('article'),
  ).toHaveCount(1)
  await page.evaluate(async () => {
    const { loadConfig } = await import('/src/lib/cloud.js')
    await loadConfig(true)
  })
  expect(downloads).toBe(2)
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    }),
  )
  await page.reload()
  await unlock(page)
  await expect(card(page, 'South')).toHaveClass(/preferred/)
  await expect(page.getByText(/Offline/)).toBeVisible()
  unavailable = true
  await page.evaluate(async () => {
    Object.defineProperty(navigator, 'onLine', { value: true })
    const { loadConfig } = await import('/src/lib/cloud.js')
    const { catalog } = await import('/src/lib/frames.js')
    const { preferredFrame } = await import('/src/lib/model.js')
    const cfg = await loadConfig(true, () => {})
    if (
      preferredFrame(cfg.settings, catalog(cfg.frames)).name !==
      'Raw Photo (No Frame)'
    )
      throw Error('No layout fallback')
  })
})

test('large transparent PNG retains its size, file and separate frame ID', async ({
  page,
}) => {
  await page.goto(setup)
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/frames')
  await unlock(page)
  const path = 'public/frames/Pascua-de-Navidad-Square.png'
  const meta = await sharp(path).metadata()
  const count = await page.getByRole('article').count()
  await page.locator('input[type=file]').setInputFiles(path)
  await expect(page.getByLabel('Output width')).toHaveValue(String(meta.width))
  await expect(page.getByLabel('Output height')).toHaveValue(
    String(meta.height),
  )
  await page.getByLabel('Frame name').fill('Large PNG test')
  await page.getByText('Save frame', { exact: true }).click()
  await expect(page.getByRole('article')).toHaveCount(count + 1)
  expect(
    await page.evaluate(
      async (path) => {
        const { get } = await import('/src/lib/store.js')
        const original = await (await fetch(path)).blob()
        const frame = (await get('config')).frames.find(
          (f) => f.name === 'Large PNG test',
        )
        const digest = async (b) =>
          String(
            new Uint8Array(
              await crypto.subtle.digest('SHA-256', await b.arrayBuffer()),
            ),
          )
        return (
          frame.file.size > 4000000 &&
          frame.thumbnail.size < frame.file.size &&
          (await digest(original)) === (await digest(frame.file))
        )
      },
      path.replace('public', ''),
    ),
  ).toBe(true)
})
