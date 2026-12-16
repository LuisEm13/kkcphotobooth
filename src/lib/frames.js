import legacy from '../legacy-frame-slots.json'
import artwork from '../event-frame.json'
import { isDefaultLayout, rawPhoto } from './model'

const bundled = new Map(artwork.map((f) => [f.id, f]))
export const isBundled = (id) => bundled.has(id)
function sameDesign(frame, base) {
  // The former manual importer assigned a new ID. Cloud records may
  // contain only the name and slot geometry, without the local artwork URL.
  return (
    frame.name === base.name &&
    frame.width === base.width &&
    frame.height === base.height &&
    frame.slots.length === base.slots.length &&
    frame.slots.every((slot, i) =>
      Object.keys(base.slots[i]).every(
        (key) => slot[key] === base.slots[i][key],
      ),
    )
  )
}

// IndexedDB clones objects and saving regenerates the thumbnail and version.
// Compare the editable values of this ID, never just the name or version.
export function matchesSavedFrame(draft, saved) {
  if (!draft || !saved || draft.id !== saved.id || saved.removed || saved.raw)
    return false
  const current = repairGeneratedFrame(draft)
  const file = current.file
  const sameArtwork =
    file === saved.file ||
    (file instanceof Blob &&
      saved.file instanceof Blob &&
      file.size === saved.file.size &&
      file.type === saved.file.type)
  return (
    sameArtwork &&
    current.layout === saved.layout &&
    !!current.brand === !!saved.brand &&
    (current.color || '') === (saved.color || '') &&
    sameDesign({ ...current, name: current.name.trim() }, saved)
  )
}

// Old stations saved full copies of the generated geometry, even for a
// simple enable/disable. Match every coordinate so edits survive an upgrade.
export function repairGeneratedFrame(frame) {
  if (!frame?.slots?.length || frame.raw) return frame
  const base =
    bundled.get(frame.id) || artwork.find((f) => f.name === frame.name)
  const versions = legacy[base?.id]
  if (
    !versions ||
    // User uploads remain independent, even when the filename matches.
    (frame.file && frame.file !== base.artwork && !isBundled(frame.id)) ||
    frame.width !== base.width ||
    frame.height !== base.height ||
    !versions.some(
      (rects) =>
        frame.slots.length === rects.length &&
        frame.slots.every(({ x, y, w, h, angle, radius }, i) => {
          const [left, top, width, height] = rects[i]
          return (
            x === left &&
            y === top &&
            w === width &&
            h === height &&
            !angle &&
            !radius
          )
        }),
    )
  )
    return frame
  return {
    ...frame,
    slots: base.slots,
    version: base.version,
    file: base.artwork,
    preview: base.preview,
    thumbnail: undefined,
  }
}

export function repairSession(draft) {
  // Resolve the display geometry even for a reloaded review screen.
  // The saved photo files and original camera captures are never rewritten.
  if (!draft) return draft
  return {
    ...draft,
    frame: repairGeneratedFrame(draft.frame),
    ...(draft.editing && {
      editing: {
        ...draft.editing,
        frame: repairGeneratedFrame(draft.editing.frame),
      },
    }),
  }
}

export function catalog(records) {
  const saved = new Map()
  for (const f of records) {
    if (isDefaultLayout(f.id)) continue
    if (
      !isBundled(f.id) &&
      (f.removed || !f.slots?.length || (!f.file && f.transparent))
    )
      continue
    saved.set(f.id, repairGeneratedFrame(f))
  }
  const custom = [...saved.values()].filter((f) => !isBundled(f.id))
  const seasonal = []
  for (const base of artwork) {
    const override = saved.get(base.id)
    if (!override && custom.some((f) => sameDesign(f, base))) continue
    seasonal.push({
      ...base,
      ...override,
      file: override?.file || base.artwork,
      raw: false,
    })
  }
  return [rawPhoto, ...custom, ...seasonal]
}

export function migrateLocalFrame(frame) {
  if (
    isDefaultLayout(frame.id) &&
    frame.file &&
    frame.version &&
    !isDefaultLayout(frame.version)
  )
    return { ...frame, id: frame.version }
  return repairGeneratedFrame(frame)
}
