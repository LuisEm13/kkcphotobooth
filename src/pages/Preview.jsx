import { useState, useEffect, useRef } from 'react'
import { Navigate, useNavigate, useParams, useLocation } from 'react-router-dom'
import {
  Download,
  Printer,
  RotateCcw,
  Check,
  Camera,
  QrCode,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { Head, Field, useURL } from '../components/UI'
import Print from '../components/Print'
import { photoKind } from '../lib/gallery'
import { useBooth } from '../context'
import { createSession, filters, token } from '../lib/model'
import {
  compose,
  decode,
  download,
  encode,
  optimize,
  thumb,
  originalFile,
  extension,
} from '../lib/image'
import { catalog } from '../lib/frames'
import { atomic, get, remove } from '../lib/store'
import {
  api,
  blob,
  cloud,
  enqueue,
  notify,
  sync,
  progress,
  getFile,
} from '../lib/cloud'
export const photoLink = (token) => location.origin + '/download/share#' + token
export function Share({ p }) {
  const { online, report } = useBooth()
  const [, redraw] = useState(0)
  useEffect(() => {
    const update = () => redraw((x) => x + 1)
    window.addEventListener('progress', update)
    return () => window.removeEventListener('progress', update)
  }, [])
  if (!online) return <p>Offline · QR download is temporarily unavailable.</p>
  if (!p || p.status === 'Local only')
    return <p>Saved locally. QR download requires cloud upload.</p>
  if (p.status === 'Uploaded' && p.token && Date.parse(p.expires) > Date.now())
    return (
      <div className="stack items-center">
        <QRCodeSVG value={photoLink(p.token)} size={208} marginSize={4} />
        <strong>Scan to download</strong>
        <small>
          Available until {new Date(p.expires).toLocaleDateString()}
        </small>
      </div>
    )
  if (progress.has(p.id))
    return (
      <div role="status">
        Uploading · {progress.get(p.id)}%
        <progress
          className="block mx-auto"
          max="100"
          value={progress.get(p.id)}
        />
      </div>
    )
  return (
    <div>
      {p.error ||
        (p.status === 'Uploaded'
          ? 'Link unavailable. Ask the organizer to renew it.'
          : p.status)}
      {p.status !== 'Uploaded' && (
        <button onClick={() => sync(true).catch(report)}>Retry upload</button>
      )}
    </div>
  )
}
export function Preview() {
  const { draft: d } = useBooth()
  return d?.stage === 'preview' ? (
    <Review key={d.id} />
  ) : (
    <Navigate to={d ? '/photobooth' : '/'} replace />
  )
}
function Review() {
  const {
      draft: d,
      change,
      s,
      report,
      trusted,
      tell,
      enabled,
      nextConfig,
    } = useBooth(),
    nav = useNavigate(),
    f = d.frame
  const [result, setResult] = useState(),
    [file, setFile] = useState(),
    [p, setP] = useState(),
    [originals, setOriginals] = useState([]),
    [busy, setBusy] = useState(false),
    [printing, setPrint] = useState(false),
    [format, setFormat] = useState('JPEG'),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0)
  const url = useURL(file),
    guard = useRef(false)
  const canDownload = f.raw ? s.downloadRaw : s.downloadFramed
  const canShare =
    trusted &&
    cloud &&
    canDownload &&
    (f.raw ? s.uploadRaw : s.saveFramed && s.upload)
  useEffect(() => {
    let cancelled = false
    setFile(null)
    setResult(null)
    setError('')
    async function prepare() {
      const c = await compose(f, d.shots, d.filter, s.event, d.mirrors)
      const blob = f.raw ? d.shots[0] : await optimize(c, s.quality)
      if (!cancelled) {
        setResult(c)
        setFile(blob)
      }
    }
    prepare().catch((e) => setError('Image processing failed. ' + e.message))
    return () => {
      cancelled = true
    }
  }, [f, d.shots, d.mirrors, d.filter, s.event, s.quality, retry])
  useEffect(() => {
    const update = () => {
      get(d.id, 'photos').then(setP).catch(report)
      Promise.all((d.originalIds || []).map((id) => get(id, 'photos')))
        .then(setOriginals)
        .catch(report)
    }
    update()
    window.addEventListener('booth-data', update)
    return () => window.removeEventListener('booth-data', update)
  }, [d.id, d.originalIds, report])
  async function finish(action) {
    if (guard.current || !file) return
    guard.current = true
    setBusy(true)
    try {
      if (!d.saved) {
        const entries = []
        const originalIds = []
        const savePhoto = async (id, image, source, original, index) => {
          const upload = cloud && (original ? s.uploadRaw : s.upload)
          const thumbnail = await thumb(source)
          const photo = {
            id,
            original,
            photoType: original ? 'raw' : 'framed',
            frameName: f.name,
            session: d.id,
            index,
            name:
              original && !f.raw
                ? 'Original ' + (index + 1) + ' · ' + f.name.slice(0, 100)
                : f.name,
            frameId: f.id,
            count: original ? 1 : f.slots.length,
            created: d.created,
            size: image.size,
            width: source.naturalWidth || source.width,
            height: source.naturalHeight || source.height,
            thumb: thumbnail,
            thumbSize: thumbnail.size,
            status: upload ? 'Pending Sync' : 'Local only',
            token: token(),
            days: s.days,
            keepOriginal: original && s.saveRaw,
            shareable: original ? s.downloadRaw : s.downloadFramed,
          }
          entries.push(['files', id, image], ['photos', id, photo])
          if (upload) entries.push(enqueue('upload', id))
        }
        if (trusted && !f.raw && s.saveFramed)
          await savePhoto(d.id, file, result, false)
        if (trusted && (s.saveRaw || (cloud && s.uploadRaw))) {
          for (const [index, shot] of d.shots
            .slice(0, f.slots.length)
            .entries()) {
            const id = f.raw ? d.id : crypto.randomUUID()
            const source = f.raw ? result : await decode(shot)
            await savePhoto(id, shot, source, true, index)
            if (!f.raw) originalIds.push(id)
          }
        }
        const saved = { ...d, saved: true, originalIds }
        await atomic([...entries, ['drafts', d.id, saved]])
        change(saved, { alreadySaved: true })
        notify()
        sync().catch(report)
      }
      if (action === 'new') {
        const next = createSession(
          nextConfig.settings,
          catalog(nextConfig.frames).filter((f) => f.active && !f.removed),
        )
        await atomic([
          ['drafts', d.id],
          ['drafts', next.id, next],
        ])
        change(next, { alreadySaved: true })
        nav('/photobooth', { replace: true })
      } else if (action === 'home') {
        await remove(d.id, 'drafts')
        change(null)
        nav('/', { replace: true })
      }
    } catch (e) {
      report(e)
    } finally {
      guard.current = false
      setBusy(false)
    }
  }
  function edit(stage, retake = null, all = false) {
    if (busy) return
    const editing = { frame: f, shots: d.shots, filter: d.filter }
    change({ ...d, stage, editing, retake, shots: all ? [] : d.shots })
    nav('/photobooth', { replace: true })
  }
  async function saveFile(index) {
    try {
      const shot = index != null ? d.shots[index] : f.raw ? file : null
      if (shot ? !s.downloadRaw : !s.downloadFramed) return
      const output = shot
        ? await originalFile(shot, format)
        : format === 'PNG'
          ? await encode(result, 'image/png')
          : file
      download(
        output,
        'KKC-' +
          d.id +
          (index == null ? '' : '-original-' + (index + 1)) +
          extension(output),
      )
      await finish()
    } catch (e) {
      report(e)
    }
  }
  useEffect(() => {
    if (!s.autoReturn || !d.saved || printing) return
    let timer
    const reset = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        remove(d.id, 'drafts').catch(report)
        change(null)
        nav('/', { replace: true })
      }, s.timeout * 1000)
    }
    const events = ['pointerdown', 'keydown', 'pointermove']
    events.forEach((k) => window.addEventListener(k, reset))
    reset()
    return () => {
      clearTimeout(timer)
      events.forEach((k) => window.removeEventListener(k, reset))
    }
  }, [d.id, d.saved, s.autoReturn, s.timeout, printing, nav, change, report])
  return (
    <main className="guest">
      <Head
        disabled={busy}
        back={() =>
          d.saved
            ? finish('home')
            : edit('camera', s.retake ? 0 : null, !s.retake)
        }
      />
      <h2>Your Photos Are Ready!</h2>
      <p>{s.greeting}</p>
      <div className="review">
        <div>
          {url ? (
            <img src={url} alt="Final photo" className="final" />
          ) : error ? (
            <button onClick={() => setRetry((x) => x + 1)}>
              {error} Retry
            </button>
          ) : (
            'Preparing…'
          )}
        </div>
        <aside className="stack">
          {!d.saved ? (
            <>
              {!f.raw && s.allowFilters && (
                <Field
                  label="Change Filter"
                  value={d.filter}
                  disabled={busy}
                  options={Object.keys(filters)}
                  onChange={(filter) => {
                    setFile(null)
                    change({ ...d, filter })
                  }}
                />
              )}
              <div className="row">
                {s.change && enabled.length > 1 && (
                  <button onClick={() => edit('frame')}>Change Frame</button>
                )}
                <button onClick={() => edit('camera', null, true)}>
                  <RotateCcw /> Retake All Photos
                </button>
              </div>
              {s.retake && f.slots.length > 1 && (
                <div className="row">
                  Retake{' '}
                  {f.slots.map((_, i) => (
                    <button key={i} onClick={() => edit('camera', i)}>
                      Photo {i + 1}
                    </button>
                  ))}
                </div>
              )}
              <button
                disabled={busy || !file}
                className="primary"
                onClick={() => finish()}
              >
                {busy ? (
                  'Preparing…'
                ) : canShare ? (
                  <>
                    <QrCode /> Finish &amp; get QR code
                  </>
                ) : (
                  <>
                    <Check /> Finish
                  </>
                )}
              </button>
              <small>Finish, download or print to complete this session.</small>
            </>
          ) : (
            <>
              {canDownload && p && <Share p={p} />}
              {s.downloadRaw &&
                s.uploadRaw &&
                originals.map(
                  (photo, i) =>
                    photo && (
                      <details key={photo.id}>
                        <summary>Original {i + 1} QR</summary>
                        <Share p={photo} />
                      </details>
                    ),
                )}
            </>
          )}
          {(canDownload || (!f.raw && s.downloadRaw)) && (
            <div className="row justify-center">
              <select
                aria-label="Download format"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                <option>JPEG</option>
                <option>PNG</option>
              </select>
              {canDownload && (
                <button disabled={busy || !file} onClick={() => saveFile()}>
                  <Download /> Download Photo
                </button>
              )}
              {!f.raw &&
                s.downloadRaw &&
                f.slots.map((_, i) => (
                  <button
                    key={i}
                    disabled={busy || !file}
                    onClick={() => saveFile(i)}
                  >
                    Download Original {i + 1}
                  </button>
                ))}
            </div>
          )}
          {s.printing && (
            <button
              disabled={!file || busy}
              onClick={() => {
                finish()
                setPrint(true)
              }}
            >
              <Printer /> Print Photo
            </button>
          )}
          <button
            disabled={busy || !file}
            className={d.saved ? 'primary' : ''}
            onClick={() => finish('new')}
          >
            <Camera /> Start New Session
          </button>
          {!trusted && canDownload && (
            <small>
              Download a copy before leaving this device. Cloud sharing is
              available at the event station.
            </small>
          )}
        </aside>
      </div>
      {printing && (
        <Print
          file={file}
          width={result.width}
          height={result.height}
          close={() => {
            setPrint(false)
            tell('Print preview closed.')
          }}
        />
      )}
    </main>
  )
}
export function GuestDownload() {
  const { s } = useBooth()
  const { token: path } = useParams(),
    { hash } = useLocation(),
    token = path === 'share' ? hash.slice(1) : path,
    [file, set] = useState(),
    [error, fail] = useState(''),
    url = useURL(file)
  useEffect(() => {
    let current = true
    set(null)
    fail('')
    if (!/^[a-f0-9]{64}$/.test(token)) {
      fail('Invalid download link.')
      return
    }
    api('redeem', { token })
      .then((r) => blob(r.url))
      .then((file) => {
        if (current) set(file)
      })
      .catch((e) => {
        if (current) fail(e.message)
      })
    return () => {
      current = false
    }
  }, [token])
  return (
    <main className="guest guest-download stack items-center justify-center">
      {s.theme === 'Christmas' ? (
        <img
          className="download-mark"
          width="120"
          src="/navidad/pascua.webp"
          alt="Pascua de Navidad"
        />
      ) : (
        <img width="120" src="/camera.svg" alt="" />
      )}
      <h2>KKC Photo Booth</h2>
      <h3>Merry Christmas!</h3>
      {file ? (
        <>
          <img className="final" src={url} alt="Your photo" />
          <button
            className="primary"
            onClick={() => download(file, 'KKC-Christmas' + extension(file))}
          >
            <Download /> Download Photo
          </button>
        </>
      ) : error ? (
        <>
          <p>{error}</p>
          <button onClick={() => location.reload()}>Try again</button>
        </>
      ) : (
        'Preparing your download…'
      )}
    </main>
  )
}
export function GalleryPhoto({ photo, close, photos, view }) {
  const associated = photos.filter(
    (p) => p.id !== photo.id && photo.session && p.session === photo.session,
  )
  const raws = associated
    .filter((p) => photoKind(p) === 'raw')
    .sort((a, b) => a.index - b.index)
  const final = associated.find((p) => photoKind(p) === 'framed')
  const [showOriginals, show] = useState(false)
  const [loadError, fail] = useState('')
  const [file, set] = useState(),
    url = useURL(file),
    { s } = useBooth(),
    [printing, print] = useState(false)
  useEffect(() => {
    let current = true
    const exit = (e) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', exit)
    if (!file && !loadError)
      getFile(photo)
        .then((value) => {
          if (current) set(value)
        })
        .catch((e) => {
          if (current) fail(e.message)
        })
    return () => {
      current = false
      window.removeEventListener('keydown', exit)
    }
  }, [photo, close, file, loadError])
  return (
    <div
      className="modal gallery-preview"
      role="dialog"
      aria-modal="true"
      aria-label="Photo preview"
    >
      <div className="dialog stack">
        <div className="row justify-center">
          <button autoFocus onClick={close}>
            Close preview
          </button>
          {photoKind(photo) === 'framed' && raws.length > 0 && (
            <button
              aria-expanded={showOriginals}
              onClick={() =>
                raws.length === 1 ? view(raws[0].id) : show(!showOriginals)
              }
            >
              View Original Photos
            </button>
          )}
          {photoKind(photo) === 'raw' && final && (
            <button onClick={() => view(final.id)}>View Framed Photo</button>
          )}
        </div>
        {showOriginals && (
          <div className="row">
            {raws.map((p) => (
              <button key={p.id} onClick={() => view(p.id)}>
                Original {p.index + 1}
              </button>
            ))}
          </div>
        )}
        <small>
          {photo.name} · {photo.width} × {photo.height}
        </small>
        {loadError ? (
          <button onClick={() => fail('')}>{loadError} Retry</button>
        ) : (
          !url && <p role="status">Loading photo…</p>
        )}
        <img className="final" src={url} alt={photo.name} />
        <div className="row">
          <button
            disabled={!file}
            onClick={() => download(file, 'KKC-' + photo.id + extension(file))}
          >
            Download Photo
          </button>
          {s.printing && (
            <button disabled={!file} onClick={() => print(true)}>
              Print Photo
            </button>
          )}
        </div>
        {photo.token &&
          photo.shareable !== false &&
          (photo.original ? s.downloadRaw : s.downloadFramed) && (
            <Share p={photo} />
          )}
      </div>
      {printing && (
        <Print
          file={file}
          width={photo.width}
          height={photo.height}
          close={() => print(false)}
        />
      )}
    </div>
  )
}
