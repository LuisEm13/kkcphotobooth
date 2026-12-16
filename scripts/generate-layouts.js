// npm run generate-layouts — only the four derivatives are output targets.
// Coordinates in the art descriptions are source crops, never photo positions.
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import JSZip from 'jszip'
import { regions, slot } from '../src/lib/model.js'

const print = (name) => 'public/frames/Pascua-de-Navidad-' + name + '.png'
const template = (name) =>
  'scripts/templates/Pascua-de-Navidad-' + name + '.png'

// The title, flags and lanterns are painted together. Crop intact compositions
// that suit each paper shape. The landscape footer has the date beside the
// hats, so its full width can sit directly below the last row.
const wide = print('Landscape')
const layouts = {
  Double: { rows: 2, cols: 1, header: print('Square'), headerDepth: 411 },
  'Strip-3': {
    rows: 3,
    cols: 1,
    header: template('Strip-3'),
    headerDepth: 230,
  },
  'Strip-4': {
    rows: 4,
    cols: 1,
    header: template('Strip-4'),
    headerDepth: 226,
  },
  'Grid-2x2': { rows: 2, cols: 2, header: wide, headerDepth: 270 },
}

async function band(source, depth, width, bottom = false) {
  const image = sharp(source)
  const meta = await image.metadata()
  const { data, info } = await image
    .extract({
      left: 0,
      top: bottom ? meta.height - depth : 0,
      width: meta.width,
      height: depth,
    })
    .resize({ width })
    .png()
    .toBuffer({ resolveWithObject: true })
  return { input: data, height: info.height }
}

// The long one-line sign would make the parish name too small on 2×6 paper.
// Keep the calendar and hats in the two lower corners. Use the original
// two-line wooden sign and its ribbon at their native aspect ratio.
async function stripFooter(width) {
  const { input } = await band(wide, 450, 600, true)
  const mask =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="336" height="145">
    <rect x="15" y="2" width="304" height="104" rx="6"/>
    <rect x="2" y="102" width="329" height="34" rx="16"/>
    <rect x="11" y="119" width="314" height="26"/>
  </svg>`)
  const plaque = await sharp(template('Strip-4'))
    .extract({ left: 132, top: 1644, width: 336, height: 145 })
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer()
  const accents = [81, 519].flatMap((center) =>
    [-1, 0, 1].map((i) => {
      const size = i === 0 ? 42 : 16
      return {
        input:
          Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 50 50">
        <path d="M25 0L26.4 22 38 12 28 23.6 50 25 28 26.4 38 38 26.4 28 25 50 23.6 28 12 38 22 26.4 0 25 22 23.6 12 12 23.6 22Z" fill="#ffd377"/>
      </svg>`),
        top: 30 - size / 2,
        left: center + 38 * i - size / 2,
      }
    }),
  )
  const composed = await sharp(input)
    .composite([{ input: plaque, left: 133, top: 5 }, ...accents])
    .png()
    .toBuffer()
  return band(composed, 150, width)
}

function layout({ width, height }, { rows, cols }, header, footer) {
  // Even origins, dimensions and pitches give a pixel-aligned half-size thumbnail.
  const strip = width * 3 === height
  const edge = strip ? 28 : 42
  const gap = strip ? 18 : 24
  const trim = gap / 3
  const top = header + trim,
    bottom = footer + trim
  const available = height - top - bottom - (rows - 1) * gap
  const h = 2 * Math.floor(available / (2 * rows))
  const w = (width - 2 * edge - (cols - 1) * gap) / cols
  if (h <= 0 || w <= 0 || w % 2) throw Error('Invalid print dimensions')
  const start = 2 * Math.round((top + (available - rows * h) / 2) / 2)
  const slots = Array.from({ length: rows * cols }, (_, i) =>
    slot(
      edge + (i % cols) * (w + gap),
      start + Math.floor(i / cols) * (h + gap),
      w,
      h,
    ),
  )
  return { slots, gap, trim }
}

// Each post has independent evergreen end caps and a run of gold stars.
// Size the motifs by rail width only, adapting their count to its length.
async function side(source, right, width, height) {
  const original = sharp(source)
  const meta = await original.metadata()
  const left = right ? meta.width - 66 : 0
  async function motif(top, depth) {
    const { data, info } = await original
      .clone()
      .extract({ left, top, width: 66, height: depth })
      .resize({ width })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    // Feather the plain velvet at the ends of each motif into the rail.
    for (let y = 0; y < info.height; y++) {
      const alpha = Math.round(
        255 *
          Math.min(1, (Math.min(y, info.height - 1 - y) * 10) / info.height),
      )
      for (let x = 0; x < width; x++) data[(y * width + x) * 4 + 3] = alpha
    }
    return {
      input: data,
      raw: { width, height: info.height, channels: 4 },
      left: 0,
    }
  }
  const cap = await motif(476, 208)
  const star = await motif(675, 136)
  const padding = Math.round(width / 3)
  const start = padding + cap.raw.height
  const length = height - 2 * start
  const count = Math.max(1, Math.round(length / (width * 5)))
  const input = await original
    .extract({ left, top: 798, width: 66, height: 76 })
    .resize({ width })
    .png()
    .toBuffer()
  return sharp({
    create: { width, height, channels: 3, background: '#570908' },
  })
    .composite([
      { input, tile: true },
      { ...cap, top: padding },
      { ...cap, top: height - start },
      ...Array.from({ length: count }, (_, i) => ({
        ...star,
        top: Math.round(
          start + ((i + 0.5) * length) / count - star.raw.height / 2,
        ),
      })),
    ])
    .png()
    .toBuffer()
}

async function generate(frame, design) {
  const { width, height } = frame
  const header = await band(design.header, design.headerDepth, width)
  const footer =
    width * 3 === height
      ? await stripFooter(width)
      : await band(wide, 270, width, true)
  const { slots, gap, trim } = layout(
    frame,
    design,
    header.height,
    footer.height,
  )
  frame.slots = slots
  const first = slots[0],
    last = slots.at(-1)
  const railWidth = first.x - trim,
    railHeight = last.y + last.h - first.y + 2 * trim
  const source = template(design.cols === 2 ? 'Grid-2x2' : 'Double')
  const borders = await Promise.all(
    [false, true].map(async (right) => ({
      input: await side(source, right, railWidth, railHeight),
      left: right ? width - railWidth : 0,
      top: first.y - trim,
    })),
  )
  const raw = { width, height, channels: 4 }
  const pixels = await sharp({ create: { ...raw, background: frame.color } })
    .composite([
      { input: header.input, left: 0, top: 0 },
      { input: footer.input, left: 0, top: height - footer.height },
      ...borders,
    ])
    .raw()
    .toBuffer()
  function fill(x, y, w, h, color) {
    for (let j = y; j < y + h; j++)
      pixels.fill(color, 4 * (j * width + x), 4 * (j * width + x + w))
  }
  // Identical gold moulding on the outside, both sides of each divider
  // and all four inner grid edges. Cut alpha last, in the print pixel grid.
  const gold = [
    '360605',
    '994608',
    'f6b53b',
    'fff0a3',
    'f1a335',
    'b55a16',
    '732607',
    '3a0603',
  ]
  for (const { x, y, w, h } of slots) {
    for (let i = trim; i > 0; i--) {
      const color =
        gold[Math.round(((trim - i) * (gold.length - 1)) / (trim - 1))]
      fill(x - i, y - i, w + 2 * i, h + 2 * i, Buffer.from(color + 'ff', 'hex'))
    }
    fill(x, y, w, h, 0)
  }
  if (JSON.stringify(regions(pixels, width, height)) !== JSON.stringify(slots))
    throw Error('PNG openings do not match ' + frame.name)
  const png = await sharp(pixels, { raw })
    .withMetadata({ density: 300 })
    .png({ compressionLevel: 9 })
    .toBuffer()
  await writeFile('public' + frame.artwork, png)
  // Resample the decoration but never soften or shift the cutouts.
  const preview = await sharp(pixels, { raw })
    .resize({ width: width / 2 })
    .raw()
    .toBuffer()
  for (let y = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 2)
      preview[y * width + 2 * x + 3] = pixels[4 * (y * width + x) + 3]
  await sharp(preview, {
    raw: { width: width / 2, height: height / 2, channels: 4 },
  })
    .webp({ quality: 90 })
    .toFile('public' + frame.preview)
  // Stable revision for identical output, retaining the existing frame ID.
  const hash = createHash('sha256').update(png).digest('hex')
  frame.version = [
    hash.slice(0, 8),
    hash.slice(8, 12),
    '4' + hash.slice(13, 16),
    '8' + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join('-')
  console.log(frame.name, frame.slots[0].w, '×', frame.slots[0].h, 'gap', gap)
}

const file = 'src/event-frame.json'
const frames = JSON.parse(await readFile(file, 'utf8'))
const zip = new JSZip()
for (const [index, frame] of frames.entries()) {
  const name = basename(frame.artwork, '.png').replace('Pascua-de-Navidad-', '')
  if (layouts[name]) await generate(frame, layouts[name])
  zip.file(
    'KKC-' + (index + 1) + '-' + (index === 0 ? 'Portrait' : name) + '.png',
    await readFile('public' + frame.artwork),
    { date: new Date('2026-12-20T00:00:00Z') },
  )
}
await writeFile(file, JSON.stringify(frames, null, 2) + '\n')
await writeFile(
  'KKC-Pascua-de-Navidad-Frames.zip',
  await zip.generateAsync({ type: 'nodebuffer' }),
)
