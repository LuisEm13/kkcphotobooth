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

export function catalog(records) {
  const saved = new Map()
  for (const f of records) {
    if (isDefaultLayout(f.id)) continue
    if (
      !isBundled(f.id) &&
      (f.removed || !f.slots?.length || (!f.file && f.transparent))
    )
      continue
    saved.set(f.id, f)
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
  return frame
}
