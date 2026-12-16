import { crop, filters, validSize, regions, scaleFrame } from './model'
export function canvas(w, h) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
export function encode(c, type = 'image/jpeg', quality = 0.95) {
  return new Promise((resolve, reject) =>
    c.toBlob(
      (b) =>
        b
          ? resolve(b)
          : reject(Error('Image processing failed. Try a smaller output.')),
      type,
      quality,
    ),
  )
}
// Reuse decoded shots while their Blob is reachable (retakes and filter changes).
// Do not pin high-resolution images after a session ends.
const images = new WeakMap()
export function decode(file) {
  if (!(file instanceof Blob)) return readImage(file)
  if (!images.has(file))
    images.set(
      file,
      readImage(file).catch((e) => {
        images.delete(file)
        throw e
      }),
    )
  return images.get(file)
}
async function readImage(file) {
  if (!file) return null
  const image = new Image(),
    url = typeof file === 'string' ? file : URL.createObjectURL(file)
  image.src = url
  try {
    await image.decode()
    return image
  } finally {
    if (typeof file !== 'string') URL.revokeObjectURL(url)
  }
}
export async function check(file, png = false) {
  if (
    !file ||
    !(png
      ? file.type === 'image/png'
      : ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) ||
    file.size > 12e6
  )
    throw Error(
      png
        ? 'Choose a PNG up to 12 MB.'
        : 'Choose a PNG, JPEG or WebP up to 12 MB.',
    )
  if (png) {
    const header = new DataView(await file.slice(0, 24).arrayBuffer())
    if (
      header.byteLength !== 24 ||
      header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(12) !== 0x49484452
    )
      throw Error('Invalid PNG.')
    if (!validSize(header.getUint32(16), header.getUint32(20)))
      throw Error('PNG exceeds the allowed dimensions or 24 megapixels.')
  }
  const image = await decode(file)
  if (!validSize(image.naturalWidth, image.naturalHeight))
    throw Error(
      'Images must be 100–8192 px per side and at most 24 megapixels.',
    )
  return image
}
export async function frameBlob(file) {
  if (typeof file !== 'string') return file
  if (!/^\/frames\/[a-zA-Z0-9-]+\.png$/.test(file))
    throw Error('Invalid frame artwork.')
  const response = await fetch(file)
  const image = await response.blob()
  if (!response.ok || image.type !== 'image/png')
    throw Error('Frame artwork unavailable. Reconnect and try again.')
  return image
}
export async function inspect(file) {
  file = await frameBlob(file)
  const img = await check(file, true),
    width = img.naturalWidth,
    height = img.naturalHeight,
    // Keep print-size openings pixel-exact when re-detecting or importing
    // the frame pack. Bound the flood-fill memory for larger custom files.
    r =
      width * height <= 1200 * 1800
        ? 1
        : Math.min(1, 800 / Math.max(width, height))
  const c = canvas(Math.round(width * r), Math.round(height * r)),
    ctx = c.getContext('2d')
  ctx.drawImage(img, 0, 0, c.width, c.height)
  const data = ctx.getImageData(0, 0, c.width, c.height).data
  const slots = regions(data, c.width, c.height)
  return {
    ...scaleFrame({ slots, width: c.width, height: c.height }, width, height),
    transparent: data.some((a, i) => i % 4 === 3 && a < 255),
  }
}
export function drawPhoto(ctx, img, s, filter, mirror) {
  ctx.save()
  ctx.translate(s.x + s.w / 2, s.y + s.h / 2)
  ctx.rotate((s.angle * Math.PI) / 180)
  ctx.beginPath()
  ctx.roundRect(-s.w / 2, -s.h / 2, s.w, s.h, Math.max(0, s.radius))
  ctx.clip()
  if (img && (img.videoWidth || img.width)) {
    if (mirror) ctx.scale(-1, 1)
    ctx.filter = filters[filter] || 'none'
    ctx.drawImage(
      img,
      ...crop(
        img.videoWidth || img.naturalWidth || img.width,
        img.videoHeight || img.naturalHeight || img.height,
        s.w,
        s.h,
      ),
      -s.w / 2,
      -s.h / 2,
      s.w,
      s.h,
    )
  } else {
    ctx.fillStyle = '#c8d5cd'
    ctx.fillRect(-s.w / 2, -s.h / 2, s.w, s.h)
  }
  ctx.restore()
}
export function paint(
  c,
  f,
  photos,
  overlay,
  filter,
  event,
  live,
  active = -1,
  mirror = false,
  mirrors = [],
) {
  const ctx = c.getContext('2d')
  ctx.save()
  ctx.scale(c.width / f.width, c.height / f.height)
  ctx.fillStyle = f.color || '#fff'
  ctx.fillRect(0, 0, f.width, f.height)
  f.slots.forEach((s, i) =>
    drawPhoto(
      ctx,
      i === active ? live : photos[i],
      s,
      filter,
      i === active ? mirror : mirrors[i],
    ),
  )
  if (overlay) ctx.drawImage(overlay, 0, 0, f.width, f.height)
  if (f.brand) {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = f.color?.startsWith('#f') ? '#933123' : '#ffeabc'
    ctx.font = 'bold ' + f.width * 0.059 + 'px Georgia'
    ctx.fillText(
      '✦   ' + event + '   ✦',
      f.width / 2,
      f.height - f.width * 0.087,
      f.width * 0.93,
    )
  }
  if (active >= 0 && f.slots.length > 1) {
    const s = f.slots[active]
    ctx.translate(s.x + s.w / 2, s.y + s.h / 2)
    ctx.rotate((s.angle * Math.PI) / 180)
    ctx.strokeStyle = '#ffbd35'
    // Keep the progress highlight outside the actual photo opening.
    const line = Math.max(2, f.width * 0.006)
    ctx.lineWidth = line
    ctx.strokeRect(-(s.w + line) / 2, -(s.h + line) / 2, s.w + line, s.h + line)
  }
  ctx.restore()
}
export async function compose(f, shots, filter, event, mirrors) {
  if (f.raw) {
    const photo = await decode(shots[0])
    const original = canvas(photo.naturalWidth, photo.naturalHeight)
    original.getContext('2d').drawImage(photo, 0, 0)
    return original
  }
  const [photos, overlay] = await Promise.all([
    Promise.all(shots.slice(0, f.slots.length).map(decode)),
    decode(f.file),
  ])
  const c = canvas(f.width, f.height)
  paint(c, f, photos, overlay, filter, event, null, -1, false, mirrors)
  return c
}
export async function thumb(img, png = false) {
  const r = Math.min(1, 380 / Math.max(img.width, img.height)),
    c = canvas(Math.round(img.width * r), Math.round(img.height * r))
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return encode(c, png ? 'image/png' : 'image/jpeg', 0.78)
}
export async function optimize(c, quality) {
  let blob = await encode(c, 'image/jpeg', quality)
  while (blob.size > 800000 && quality > 0.8) {
    quality -= 0.045
    blob = await encode(c, 'image/jpeg', quality)
  }
  return blob
}
export const extension = (file) => (file.type === 'image/png' ? '.png' : '.jpg')
export async function originalFile(file, format) {
  if (file.type === (format === 'PNG' ? 'image/png' : 'image/jpeg')) return file
  const c = await compose({ raw: true }, [file])
  try {
    return await encode(c, format === 'PNG' ? 'image/png' : 'image/jpeg', 0.98)
  } finally {
    c.width = 0
  }
}
export function download(file, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
