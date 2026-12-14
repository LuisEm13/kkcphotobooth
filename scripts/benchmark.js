// Run after npm run build. No camera hardware, credentials or network required.
import { preview } from 'vite'
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const rounds = Number(process.argv[2] || 5)
const server = await preview({
  preview: { host: '127.0.0.1', port: 4289, strictPort: true },
})
const browser = await chromium.launch({
  executablePath: existsSync(edge) ? edge : undefined,
})
try {
  const page = await browser.newPage({
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 80))
  })
  await page.route('https://**/*', (r) =>
    r.fulfill({
      json: { settings: {}, frames: [] },
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': 'POST,OPTIONS',
      },
    }),
  )
  await page.addInitScript(() => {
    const orig = CanvasRenderingContext2D.prototype.drawImage
    window.draws = 0
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      if (args[0] instanceof HTMLVideoElement) window.draws++
      return orig.apply(this, args)
    }
    window.tracks = []
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement('canvas')
      c.width = 640
      c.height = 480
      const ctx = c.getContext('2d'),
        s = c.captureStream(30)
      const tick = () => {
        if (!s.active) return
        ctx.fillStyle = '#b85420'
        ctx.fillRect(0, 0, 640, 480)
        ctx.fillStyle = '#fff'
        ctx.fillText('Session ' + window.tracks.length, 30, 40)
        requestAnimationFrame(tick)
      }
      window.tracks.push(new WeakRef(s.getVideoTracks()[0]))
      tick()
      return s
    }
  })
  const cdp = await page.context().newCDPSession(page)
  const click = async (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const url = 'http://127.0.0.1:4289/'
  await page.goto(url)
  await page.locator('.start').waitFor()
  console.log(
    'start visible ms',
    Math.round(await page.evaluate(() => performance.now())),
  )
  await page.evaluate(async () => {
    const db = await new Promise((r) => {
      const q = indexedDB.open('kkc-booth-v1')
      q.onsuccess = () => r(q.result)
    })
    await new Promise((r) => {
      const tx = db.transaction('app', 'readwrite')
      tx.objectStore('app').put(
        {
          settings: {
            countdown: 0,
            resolution: 480,
            beep: false,
            shutter: false,
          },
          frames: [],
        },
        'config',
      )
      tx.oncomplete = r
    })
    db.close()
  })
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'onLine', { value: false }),
  )
  await page.reload()
  await click('Start Photo Booth')
  const stats = [],
    heap = [],
    ids = new Set()
  for (let i = 0; i < rounds; i++) {
    await page.locator('.chosen').waitFor()
    const start = Date.now()
    await click('Continue')
    await page.getByText(/Connected/).waitFor()
    const ready = Date.now()
    if (!i) {
      await page.waitForTimeout(1500)
      console.log(
        'draws during 1.5s raw preview',
        await page.evaluate(() => window.draws),
      )
    }
    const t = Date.now()
    await click('Take Photo')
    await page.getByAltText('Final photo').evaluate((img) => img.decode())
    stats.push([ready - start, Date.now() - t])
    const id = await page.evaluate(() => {
      const img = document.querySelector('.final')
      if (
        img.naturalWidth !== 640 ||
        img.naturalHeight !== 480 ||
        window.tracks.some((t) => t.deref()?.readyState === 'live')
      )
        throw Error('invalid resolution or unreleased camera')
      return sessionStorage.getItem('session')
    })
    assert(id && !ids.has(id))
    ids.add(id)
    await click('Start New Session')
    if ((i + 1) % 10 === 0 || i === rounds - 1) {
      await cdp.send('HeapProfiler.collectGarbage')
      heap.push(
        Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1024),
      )
      console.log('completed', i + 1, 'heap KiB', heap.at(-1))
    }
  }
  const median = (i) =>
    stats.map((s) => s[i]).sort((a, b) => a - b)[Math.floor(stats.length / 2)]
  console.log({
    sessions: ids.size,
    medianConnectMs: median(0),
    medianShutterToReviewMs: median(1),
    heap,
    errors: [...new Set(errors)],
  })
} finally {
  await browser.close()
  server.httpServer.close()
}
