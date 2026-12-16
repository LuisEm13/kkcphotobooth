import { test, expect } from '@playwright/test'
import sharp from 'sharp'
import { filters } from '../src/lib/model.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })

async function openFilters(page, resolution, frame = 'Pascua de Navidad') {
  await page.addInitScript(() => {
    window.opens = 0
    const media = navigator.mediaDevices
    const open = media.getUserMedia.bind(media)
    media.getUserMedia = (constraints) => {
      window.opens++
      return open(constraints)
    }
    window.draws = 0
    const draw = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      window.draws++
      return draw.apply(this, args)
    }
  })
  await page.goto('/')
  await page.evaluate(async (resolution) => {
    const { put } = await import('/src/lib/store.js')
    await put('config', { settings: { resolution, countdown: 1 }, frames: [] })
  }, resolution)
  await page.reload()
  await button(page, 'Start Photo Booth').click()
  await page
    .locator('.tile')
    .filter({ has: page.getByText(frame, { exact: true }) })
    .click()
  await button(page, 'Continue').click()
  await expect(page.getByText(/Connected/)).toBeVisible()
}

for (const resolution of [1080, 2160]) {
  test('live filter performance at ' + resolution + 'p', async ({ page }) => {
    await openFilters(page, resolution)
    await button(page, 'Black and White').click()
    await expect(page.locator('.filterbar .chosen')).toHaveText(
      'Black and White',
    )
    await page.waitForTimeout(600)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const taskTime = async () =>
      (await cdp.send('Performance.getMetrics')).metrics.find(
        (m) => m.name === 'TaskDuration',
      ).value
    const start = await taskTime()
    const sample = await page.locator('video').evaluate(async (video) => {
      window.draws = 0
      let frames = 0
      const count = () => {
        frames++
        callback = video.requestVideoFrameCallback(count)
      }
      let callback = video.requestVideoFrameCallback(count)
      const start = performance.now()
      await new Promise((resolve) => setTimeout(resolve, 3000))
      video.cancelVideoFrameCallback(callback)
      const seconds = (performance.now() - start) / 1000
      return {
        width: video.videoWidth,
        height: video.videoHeight,
        seconds,
        frameCallbacksPerSecond: Math.round((frames / seconds) * 10) / 10,
        canvases: document.querySelectorAll('.studio canvas').length,
        draws: window.draws,
        drawsPerSecond: Math.round((window.draws / seconds) * 10) / 10,
      }
    })
    console.log(
      'Preview measurement',
      JSON.stringify({
        ...sample,
        mainThreadMsPerSecond: Math.round(
          (((await taskTime()) - start) * 1000) / sample.seconds,
        ),
      }),
    )
    expect(sample.height).toBe(resolution)
    expect(sample.canvases).toBe(0)
    expect(sample.draws).toBe(0)
    expect(sample.frameCallbacksPerSecond).toBeGreaterThan(0)
    await expect(page.locator('video')).toHaveCount(1)
    await expect(page.locator('.filterbar button > *')).toHaveCount(0)
    await expect(page.locator('video')).toHaveCSS('filter', 'grayscale(1)')
    await expect(page.locator('.frame-art')).toHaveCSS('filter', 'none')
    await page.evaluate(() => {
      window.initialTrack = document
        .querySelector('video')
        .srcObject.getVideoTracks()[0]
    })
    if (resolution === 1080)
      await page.screenshot({ path: 'test-results/filter-desktop.png' })
    await expect(page.locator('.filterbar button')).toHaveText(
      Object.keys(filters),
    )
    for (const name of Object.keys(filters)) {
      await button(page, name).click()
      await expect(page.locator('.filterbar .chosen')).toHaveText(name)
      await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true')
      expect(
        await page.locator('video').evaluate((v, filter) => {
          const ref = document.createElement('div')
          ref.style.filter = filter
          return (
            v.style.filter === ref.style.filter &&
            v.srcObject.getVideoTracks()[0] === window.initialTrack
          )
        }, filters[name]),
      ).toBe(true)
    }
    await button(page, 'Continue').click()
    await expect(button(page, 'Take Photo')).toBeEnabled()
    expect(await page.evaluate(() => window.opens)).toBe(1)
  })
}

test('all nine filters fit beside a single framed preview on phones and tablets', async ({
  page,
}) => {
  await openFilters(page, 720, 'Pascua de Navidad · Double')
  await button(page, 'Sepia').click()
  await expect(page.locator('.frame-art')).toBeVisible()
  await page.locator('.frame-art').evaluate((image) => image.decode())
  await expect(page.locator('.studio canvas')).toHaveCount(0)
  await expect(page.locator('.feed video')).toHaveCSS('filter', 'sepia(0.9)')
  for (const [width, height] of [
    [375, 812],
    [360, 640],
    [320, 568],
    [768, 1024],
    [812, 375],
    [667, 375],
    [1024, 768],
    [1366, 768],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(button(page, 'Continue')).toBeInViewport({ ratio: 1 })
    const metrics = await page.evaluate(() => {
      const options = [...document.querySelectorAll('.filterbar button')]
      const [mirror, next] = [
        ...document.querySelectorAll('.camera-status + .row button'),
      ].map((b) => b.getBoundingClientRect())
      const feed = document.querySelector('.feed').getBoundingClientRect()
      return {
        widthsFit:
          document.body.scrollWidth <= innerWidth &&
          options.every((b) => b.scrollWidth <= b.clientWidth),
        sameHeight: new Set(options.map((b) => b.offsetHeight)).size === 1,
        aligned: next.y === mirror.y && next.height === mirror.height,
        ratio: feed.width / feed.height,
      }
    })
    expect(metrics.widthsFit, width + 'px').toBe(true)
    expect(metrics.sameHeight, width + 'px').toBe(true)
    expect(metrics.aligned, width + 'px').toBe(true)
    expect(metrics.ratio).toBeCloseTo(2 / 3, 2)
    if (width === 812 || width === 375)
      await page.screenshot({ path: 'test-results/filter-' + width + '.png' })
  }
})

test('chosen filter changes the composition while the frame and original retain their colors', async ({
  page,
}) => {
  await openFilters(page, 1080)
  await button(page, 'Black and White').click()
  await button(page, 'Continue').click()
  await expect(page.locator('video')).toHaveCSS('filter', 'grayscale(1)')
  await button(page, 'Take Photo').click()
  await expect(page.getByAltText('Final photo')).toBeVisible()
  await page.getByLabel('Download format').selectOption('PNG')
  async function download(name) {
    const download = page.waitForEvent('download')
    await button(page, name).click()
    return sharp(await (await download).path())
  }
  const final = await download('Download Photo')
  const original = await download('Download Original 1')
  expect(await original.metadata()).toMatchObject({
    width: 1920,
    height: 1080,
    format: 'png',
  })
  expect(await final.metadata()).toMatchObject({
    width: 1200,
    height: 1800,
    format: 'png',
  })
  async function pixel(image, x, y) {
    return image
      .clone()
      .extract({ left: x, top: y, width: 1, height: 1 })
      .removeAlpha()
      .raw()
      .toBuffer()
  }
  const [r, g, b] = await pixel(final, 600, 900)
  expect([r, g]).toEqual([b, b])
  const [red, green] = await pixel(final, 25, 900)
  expect(red).toBeGreaterThan(green)
  const [rawRed, rawGreen] = await pixel(original, 960, 540)
  expect(rawGreen).toBeGreaterThan(rawRed)
})
