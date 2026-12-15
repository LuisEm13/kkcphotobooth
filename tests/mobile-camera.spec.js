import { test, expect } from '@playwright/test'
import sharp from 'sharp'

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
})

const button = (page, name) => page.getByRole('button', { name, exact: true })
const back = 'Switch to back camera'
const front = 'Switch to front camera'

async function studio(page, mode = 'normal', framed = false) {
  await page.addInitScript((mode) => {
    const media = navigator.mediaDevices
    let last
    window.opened = []
    media.enumerateDevices = async () => [
      { kind: 'videoinput', deviceId: 'selfie', label: 'Front camera' },
      { kind: 'audioinput', deviceId: 'audio', label: 'Microphone' },
      ...(mode === 'single' || mode === 'limited'
        ? []
        : [{ kind: 'videoinput', deviceId: 'rear', label: 'Back camera' }]),
    ]
    media.getUserMedia = async ({ video, audio }) => {
      if (audio || last?.active)
        throw Error('Previous camera still active or microphone requested')
      const facing = video.facingMode?.exact
      const id =
        video.deviceId?.exact || (facing === 'environment' ? 'rear' : 'selfie')
      window.opened.push(id)
      if (mode === 'single' && facing === 'environment')
        throw new DOMException('No rear camera', 'OverconstrainedError')
      if (mode === 'id-only' && facing)
        throw new DOMException('Use deviceId', 'OverconstrainedError')
      if (mode === 'busy' && id === 'rear')
        throw new DOMException('Busy', 'NotReadableError')
      // Give the two lenses different colors and native aspect ratios.
      const c = document.createElement('canvas')
      c.width = id === 'rear' ? 360 : 480
      c.height = id === 'rear' ? 640 : 360
      const ctx = c.getContext('2d')
      const stream = c.captureStream(15)
      const track = stream.getVideoTracks()[0]
      track.getSettings = () => ({
        deviceId: id,
        facingMode:
          mode === 'id-only'
            ? undefined
            : id === 'rear'
              ? 'environment'
              : 'user',
      })
      const draw = () => {
        if (!stream.active) return
        ctx.fillStyle = id === 'rear' ? '#0044aa' : '#aa4400'
        ctx.fillRect(0, 0, c.width, c.height)
        requestAnimationFrame(draw)
      }
      draw()
      last = stream
      return stream
    }
  }, mode)
  await page.goto('/')
  await button(page, 'Start Photo Booth').click()
  if (framed)
    await page
      .locator('.tile')
      .filter({ hasText: 'Pascua de Navidad' })
      .first()
      .click()
  await button(page, 'Continue').click()
  await expect(page.getByText(/Connected/)).toBeVisible()
}

test('phone switches lenses, holds the rear lens for retakes and resets for the next guest', async ({
  page,
}) => {
  await studio(page)
  await button(page, back).click()
  await expect(button(page, front)).toBeInViewport({ ratio: 1 })
  await expect(page.getByText(/360 × 640/)).toBeVisible()
  await expect(button(page, 'Take Photo')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/phone-rear.png' })
  await button(page, 'Take Photo').click()
  await expect(button(page, front)).toBeDisabled()
  const photo = page.getByAltText('Final photo')
  await expect(photo).toBeVisible()
  const capture = await photo.evaluate(async (img) => {
    await img.decode()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(img, 0, 0)
    const [red, , blue] = ctx.getImageData(0, 0, 1, 1).data
    return [img.naturalWidth, img.naturalHeight, blue > red]
  })
  expect(capture).toEqual([360, 640, true])
  await button(page, 'Retake All Photos').click()
  await expect(button(page, front)).toBeVisible()
  await button(page, 'Back').click()
  await button(page, 'Start New Session').click()
  await button(page, 'Continue').click()
  await expect(button(page, back)).toBeVisible()
  expect(await page.evaluate(() => window.opened)).toEqual([
    'selfie',
    'rear',
    'rear',
    'selfie',
  ])
})

test('tablet uses camera IDs when facingMode fails and keeps mirror settings separate', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await studio(page, 'id-only', true)
  await expect(button(page, 'Mirror on')).toBeVisible()
  await button(page, back).click()
  await expect(button(page, front)).toBeVisible()
  await expect(button(page, 'Mirror off')).toBeVisible()
  await button(page, 'Continue').click()
  await expect(button(page, front)).toBeVisible()
  await page.screenshot({ path: 'test-results/tablet-rear.png' })
  await button(page, front).click()
  await expect(button(page, back)).toBeVisible()
  await expect(button(page, 'Mirror on')).toBeVisible()
  expect(await page.evaluate(() => window.opened)).toEqual([
    'selfie',
    'rear',
    'rear',
    'selfie',
    'selfie',
  ])
})

test('unavailable back camera recovers the working camera', async ({
  page,
}) => {
  await studio(page, 'busy')
  await button(page, back).click()
  await expect(page.getByText(/Back camera unavailable/)).toBeVisible()
  await expect(button(page, 'Take Photo')).toBeEnabled()
  await expect(button(page, back)).toBeVisible()
})

test('the filter screen can open an unlisted rear lens by facing mode', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await studio(page, 'limited', true)
  await expect(page.getByText('Choose a filter')).toBeVisible()
  await expect(button(page, back)).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.feed video')).toBeVisible()
  await expect(page.locator('.frame-art')).toBeVisible()
  const center = async () => {
    const shot = sharp(await page.locator('.feed').screenshot())
    const { width, height } = await shot.metadata()
    return shot
      .extract({
        left: Math.floor(width / 2),
        top: Math.floor(height / 2),
        width: 1,
        height: 1,
      })
      .raw()
      .toBuffer()
  }
  await expect
    .poll(async () => {
      const [r, g, b] = await center()
      return r > g && r > b
    })
    .toBe(true)
  await page.screenshot({ path: 'test-results/mobile-filter-switch.png' })
  await button(page, back).click()
  await expect(button(page, front)).toBeVisible()
  await expect
    .poll(async () => {
      const [r, g, b] = await center()
      return b > r && b > g
    })
    .toBe(true)
  await button(page, 'Continue').click()
  await expect(button(page, front)).toBeVisible()
  await expect(page.getByText(/360 × 640/)).toBeVisible()
  await button(page, front).click()
  await expect(button(page, back)).toBeVisible()
  expect(await page.evaluate(() => window.opened)).toEqual([
    'selfie',
    'rear',
    'selfie',
  ])
})

test('a single-camera phone explains why the back camera is unavailable', async ({
  page,
}) => {
  await studio(page, 'single')
  await button(page, back).click()
  await expect(page.getByText(/Back camera unavailable/)).toBeVisible()
  await expect(page.getByText(/480 × 360/)).toBeVisible()
  await expect(button(page, back)).toBeVisible()
  await expect(button(page, 'Take Photo')).toBeEnabled()
})
