export const filters = {
  Original: 'none',
  'Black and White': 'grayscale(1)',
  Sepia: 'sepia(.9)',
  Vintage: 'sepia(.42) contrast(.87) saturate(1.2)',
  Warm: 'sepia(.24) saturate(1.35)',
  Cool: 'hue-rotate(15deg) saturate(.92) brightness(1.07)',
  'Soft Glow': 'contrast(.87) brightness(1.18) saturate(.94)',
  'Christmas Warmth': 'sepia(.3) saturate(1.55) contrast(1.09)',
  'High Contrast': 'contrast(1.45)',
}
export const papers = {
  '2 × 6': [600, 1800],
  '4 × 6': [1200, 1800],
  '6 × 4': [1800, 1200],
  Square: [1800, 1800],
}
export const slot = (x, y, w, h) => ({ x, y, w, h, angle: 0, radius: 0 })
// Raw has one shutter release. Its pixel dimensions come from the camera.
export const rawPhoto = {
  id: '00000000-0000-4000-8000-00000000000e',
  name: 'Raw Photo (No Frame)',
  layout: 'Raw',
  slots: [null],
  raw: true,
  active: true,
}
export const isDefaultLayout = (id) =>
  id === rawPhoto.id || /^00000000-0000-4000-8000-00000000000[0-6]$/.test(id)
export const frameGroups = (frames) => [
  [rawPhoto.name, frames.filter((f) => f.raw)],
  ['Custom Frames', frames.filter((f) => !f.raw)],
]
export function frameDetails({ slots, width, height, raw }) {
  if (raw) return '1 photo · Original camera size'
  const orientation =
    width === height ? 'Square' : width > height ? 'Landscape' : 'Portrait'
  return (
    slots.length +
    (slots.length === 1 ? ' photo' : ' photos') +
    ' · ' +
    orientation
  )
}
export function preferredFrame(settings, frames) {
  return (
    frames.find((f) => f.id === settings.frame && f.active && !f.removed) ||
    rawPhoto
  )
}
export function createSession(
  settings,
  enabled,
  { skipSelection = false } = {},
) {
  const frame = preferredFrame(settings, enabled)
  const choose = settings.change && enabled.length > 1 && !skipSelection
  return {
    id: crypto.randomUUID(),
    frame,
    shots: [],
    filter: frame.raw ? 'Original' : settings.filter,
    stage: choose
      ? 'frame'
      : frame.raw || !settings.allowFilters
        ? 'camera'
        : 'filter',
    created: Date.now(),
  }
}
export const defaults = {
  event: 'KKC Christmas Party',
  date: '',
  title: 'KKC Photo Booth',
  message: 'Capture moments, create memories.',
  greeting: 'Merry Christmas!',
  theme: 'Christmas',
  frame: rawPhoto.id,
  layout: 'Raw',
  lock: false,
  change: true,
  device: '',
  resolution: 2160,
  cameraAspect: 'Auto',
  cameraOrientation: 'Auto',
  mirror: true,
  countdown: 5,
  delay: 1.5,
  retake: true,
  allowFilters: true,
  filter: 'Original',
  flash: true,
  animations: true,
  beep: true,
  shutter: true,
  music: false,
  volume: 0.55,
  upload: true,
  quality: 0.92,
  backup: true,
  saveRaw: true,
  uploadRaw: true,
  saveFramed: true,
  downloadRaw: true,
  downloadFramed: true,
  sync: true,
  limit: 1000,
  days: 7,
  paper: 'Auto',
  orientation: 'Auto',
  duplicate: false,
  printing: true,
  kiosk: false,
  autoReturn: true,
  timeout: 120,
}
export function crop(sw, sh, w, h) {
  const scale = Math.max(w / sw, h / sh)
  return [(sw - w / scale) / 2, (sh - h / scale) / 2, w / scale, h / scale]
}
export const validSize = (w, h) =>
  Number.isInteger(w) &&
  Number.isInteger(h) &&
  Math.min(w, h) >= 100 &&
  Math.max(w, h) <= 8192 &&
  w * h <= 24000000
export const bytes = (n) =>
  n >= 1e6 ? (n / 1e6).toFixed(2) + ' MB' : Math.ceil(n / 1000) + ' KB'
export const missing = (frame, shots) =>
  frame.slots.flatMap((_, i) => (shots[i] ? [] : [i]))
export function regions(data, width, height) {
  const result = [],
    seen = new Uint8Array(width * height),
    queue = new Int32Array(seen.length)
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] || data[i * 4 + 3] > 64) continue
    let left = width,
      top = height,
      right = 0,
      bottom = 0,
      end = 1
    queue[0] = i
    seen[i] = 1
    for (let j = 0; j < end; j++) {
      const p = queue[j],
        x = p % width,
        y = Math.floor(p / width)
      left = Math.min(x, left)
      right = Math.max(x, right)
      top = Math.min(y, top)
      bottom = Math.max(y, bottom)
      for (const q of [
        x ? p - 1 : -1,
        x < width - 1 ? p + 1 : -1,
        p - width,
        p + width,
      ]) {
        if (q >= 0 && q < seen.length && !seen[q] && data[q * 4 + 3] <= 64) {
          seen[q] = 1
          queue[end++] = q
        }
      }
    }
    if (end > seen.length * 0.012)
      result.push(slot(left, top, right - left + 1, bottom - top + 1))
  }
  return result.slice(0, 16)
}
export function scaleFrame(f, width, height) {
  const a = width / f.width,
    b = height / f.height
  return {
    ...f,
    width,
    height,
    slots: f.slots.map((s) => ({
      ...s,
      x: s.x * a,
      y: s.y * b,
      w: s.w * a,
      h: s.h * b,
      radius: s.radius * Math.min(a, b),
    })),
  }
}
export const token = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
