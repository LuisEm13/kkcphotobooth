import { useState, useEffect, useRef } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  Download,
  Printer,
  RotateCcw,
  Check,
  House,
  QrCode,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { Head, Field, useURL } from '../components/UI'
import Print from '../components/Print'
import { useBooth } from '../context'
import { filters, token } from '../lib/model'
import { compose, download, encode, optimize, thumb } from '../lib/image'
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
export const photoLink = (token) => location.origin + '/download/' + token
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
  if (progress.has(p.id)) return <p>Uploading · {progress.get(p.id)}%</p>
  return (
    <div>
      {p.error || p.status}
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
  const { draft: d, change, s, report, trusted, tell } = useBooth(),
    nav = useNavigate(),
    f = d.frame
  const [result, setResult] = useState(),
    [file, setFile] = useState(),
    [p, setP] = useState(),
    [busy, setBusy] = useState(false),
    [printing, setPrint] = useState(false),
    [format, setFormat] = useState('JPEG'),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0)
  const url = useURL(file),
    guard = useRef(false)
  useEffect(() => {
    let cancelled = false
    setFile(null)
    setResult(null)
    setError('')
    async function prepare() {
      const c = await compose(f, d.shots, d.filter, s.event)
      const blob = await optimize(c, s.quality)
      if (!cancelled) {
        setResult(c)
        setFile(blob)
      }
    }
    prepare().catch((e) => setError('Image processing failed. ' + e.message))
    return () => {
      cancelled = true
    }
  }, [f, d.shots, d.filter, s.event, s.quality, retry])
  useEffect(() => {
    const update = () => get(d.id, 'photos').then(setP).catch(report)
    update()
    window.addEventListener('booth-data', update)
    return () => window.removeEventListener('booth-data', update)
  }, [d.id, report])
  async function finish(action) {
    if (guard.current || !file) return
    guard.current = true
    setBusy(true)
    try {
      if (!d.saved) {
        const upload = cloud && trusted && s.upload
        const thumbnail = await thumb(result)
        const photo = {
          id: d.id,
          name: f.name,
          frameId: f.id,
          count: f.slots.length,
          created: d.created,
          size: file.size,
          width: f.width,
          height: f.height,
          thumb: thumbnail,
          thumbSize: thumbnail.size,
          status: upload ? 'Pending Sync' : 'Local only',
          token: token(),
          days: s.days,
        }
        await atomic([
          ['files', d.id, file],
          ['photos', d.id, photo],
          ['drafts', d.id, { ...d, saved: true }],
          ...(upload ? [enqueue('upload', d.id)] : []),
        ])
        setP(photo)
        await change({ ...d, saved: true })
        notify()
        if (upload) sync().catch(report)
      }
      if (action === 'new') {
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
  async function saveFile() {
    try {
      download(
        format === 'PNG' ? await encode(result, 'image/png') : file,
        'KKC-' + d.id + (format === 'PNG' ? '.png' : '.jpg'),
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
            ? finish('new')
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
              {s.allowFilters && (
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
                {s.change && !s.lock && (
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
                {trusted && cloud && s.upload ? (
                  <>
                    <QrCode /> Finish &amp; get QR code
                  </>
                ) : (
                  <>
                    <Check /> Finish &amp; save
                  </>
                )}
              </button>
              <small>
                Finishing, downloading or printing saves this version.
              </small>
            </>
          ) : (
            <Share p={p} />
          )}
          <div className="row justify-center">
            <select
              aria-label="Download format"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
            >
              <option>JPEG</option>
              <option>PNG</option>
            </select>
            <button disabled={busy || !file} onClick={saveFile}>
              <Download /> Download Photo
            </button>
          </div>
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
            <House /> Start New Session
          </button>
          {!trusted && (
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
          width={f.width}
          height={f.height}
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
  const { token } = useParams(),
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
    <main className="guest stack items-center justify-center">
      <img width="120" src="/camera.svg" alt="" />
      <h2>KKC Photo Booth</h2>
      <h3>Merry Christmas!</h3>
      {file ? (
        <>
          <img className="final" src={url} alt="Your photo" />
          <button
            className="primary"
            onClick={() => download(file, 'KKC-Christmas.jpg')}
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
export function GalleryPhoto({ photo, close }) {
  const [file, set] = useState(),
    url = useURL(file),
    { report, s } = useBooth(),
    [printing, print] = useState(false)
  useEffect(() => {
    getFile(photo).then(set).catch(report)
  }, [photo, report])
  return (
    <div className="modal">
      <div className="dialog stack">
        <button onClick={close}>Close preview</button>
        <img className="final" src={url} alt={photo.name} />
        <div className="row">
          <button
            disabled={!file}
            onClick={() => download(file, 'KKC-' + photo.id + '.jpg')}
          >
            Download Photo
          </button>
          {s.printing && (
            <button disabled={!file} onClick={() => print(true)}>
              Print Photo
            </button>
          )}
        </div>
        {photo.token && <Share p={photo} />}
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
