import Zip from 'jszip'
import { blob, api, exportFiles } from './cloud'
import { get } from './store'
import { zipPath } from './gallery'
import { download, extension } from './image'

// Bound the working set even when the browser cannot stream to disk.
// One large original always gets its own part and is never resized.
const maxPart = 64 * 1024 * 1024
const root = 'KKC-Christmas-Photos/'
function pack(zip, signal, report) {
  return new Promise((resolve, reject) => {
    const chunks = []
    const stream = zip.generateInternalStream({
      type: 'uint8array',
      streamFiles: true,
      compression: 'STORE',
    })
    const abort = () => {
      stream.pause()
      chunks.length = 0
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    let last = -1
    stream
      .on('data', (chunk, meta) => {
        chunks.push(chunk)
        const percent = Math.floor(meta.percent)
        if (last !== percent) report(percent)
        last = percent
      })
      .on('end', () => {
        signal.removeEventListener('abort', abort)
        resolve(new Blob(chunks, { type: 'application/zip' }))
      })
      .on('error', (e) => {
        signal.removeEventListener('abort', abort)
        reject(e)
      })
      .resume()
  })
}
export async function exportPhotos(photos, signal, progress) {
  const items = [...new Map(photos.map((p) => [p.id, p])).values()]
  let zip = new Zip(),
    size = 0,
    part = 1,
    i = 0
  async function flush(final) {
    signal.throwIfAborted()
    const file = await pack(zip, signal, (p) =>
      progress('Building ZIP ' + part + ' · ' + p + '%'),
    )
    signal.throwIfAborted()
    download(
      file,
      'KKC-Christmas-Photos' + (final && part === 1 ? '' : '-' + part) + '.zip',
    )
    zip = new Zip()
    size = 0
    part++
  }
  async function add(path, file) {
    signal.throwIfAborted()
    if (size && size + file.size > maxPart) await flush(false)
    zip.file(root + path, file)
    size += file.size
  }
  for await (const [p, image] of exportFiles(items, signal)) {
    progress('Exporting ' + ++i + ' / ' + items.length)
    await add(zipPath(p, extension(image)), image)
    if (!p.captureCount) continue
    const local = await get('captures:' + p.id, 'files')
    for (let index = 0; index < p.captureCount; index++) {
      signal.throwIfAborted()
      const capture =
        local?.[index] ||
        (await blob(
          (await api('file', { id: p.id, capture: index })).url,
          signal,
        ))
      await add(
        'Raw Photos/' + p.id + '/capture-' + (index + 1) + '.jpg',
        capture,
      )
    }
  }
  if (size) await flush(true)
  return part - 1
}
