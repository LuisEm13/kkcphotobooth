import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Camera,
  Images,
  Settings,
  LayoutDashboard,
  HardDrive,
  Frame,
  Download,
  Trash2,
  RefreshCw,
  Link2,
  Check,
} from 'lucide-react'
import { useBooth } from '../context'
import { Field, useURL } from '../components/UI'
import { list, get, put, remove, atomic } from '../lib/store'
import {
  api,
  cloud,
  getFile,
  progress,
  blob,
  deletePhoto,
  refreshGallery,
  notify,
  sync,
  enqueue,
} from '../lib/cloud'
import { bytes, token } from '../lib/model'
import { download, extension } from '../lib/image'
import { GalleryPhoto, photoLink } from './Preview'
import AdminGate from '../components/AdminGate'
import SettingsPage from './Settings'
import { Frames, Editor } from './Frames'
import './manage.css'
const links = [
  ['/dashboard', 'Dashboard', LayoutDashboard],
  ['/', 'Photo Booth', Camera],
  ['/frames', 'Frame Manager', Frame],
  ['/gallery', 'Photo Gallery', Images],
  ['/storage', 'Storage Management', HardDrive],
  ['/settings', 'Settings', Settings],
]
function Activity({ jobs }) {
  const [, redraw] = useState(0)
  const { report } = useBooth()
  useEffect(() => {
    const update = () => redraw((n) => n + 1)
    window.addEventListener('progress', update)
    return () => window.removeEventListener('progress', update)
  }, [])
  const job = jobs.find((j) => progress.has(j.id)) || jobs.find((j) => j.error)
  if (!job) return null
  const percent = progress.get(job.id)
  return (
    <div className="row" role="status">
      {percent == null ? (
        <>
          <span>
            {job.action} · {job.error}
          </span>
          <button onClick={() => sync(true).catch(report)}>Retry sync</button>
        </>
      ) : (
        <>
          <span>
            Syncing {job.action} · {percent}%
          </span>
          <progress value={percent} max={100} style={{ width: 150 }} />
        </>
      )}
    </div>
  )
}
export default function Management() {
  const { trusted, full, fullscreen, online, jobs } = useBooth(),
    { pathname } = useLocation()
  if (!trusted || full)
    return (
      <main className="guest stack items-center justify-center">
        <img src="/camera.svg" width="132" alt="" />
        <h2>KKC Photo Booth</h2>
        <p>
          {full
            ? 'Exit fullscreen to manage the booth.'
            : 'Management is available on the trusted event station.'}
        </p>
        {!full && import.meta.env.DEV && (
          <p className="max-w-lg">
            {cloud
              ? 'This browser needs a Supabase station invite. For local settings only, stop the dev server and run npm run station.'
              : 'Open the latest one-time Settings link from the npm run station terminal in this browser. If it was already used in another profile, restart the station for a new link.'}
          </p>
        )}
        {full && <button onClick={fullscreen}>Exit fullscreen</button>}
        <Link className="btn primary" to="/">
          Back to Photo Booth
        </Link>
      </main>
    )
  return (
    <AdminGate key={cloud && online ? 'online' : 'offline'}>
      <div className="manage">
        <nav>
          <Link className="wordmark" to="/">
            <img width="66" src="/camera.svg" alt="" />
            KKC Photo Booth
          </Link>
          {links.map(([path, name, Icon]) => (
            <NavLink key={path} end={path === '/'} to={path}>
              <Icon />
              {name}
            </NavLink>
          ))}
          <button onClick={() => window.dispatchEvent(new Event('admin-lock'))}>
            Lock management
          </button>
          <small>
            {online ? '● Online' : '○ Offline'} ·{' '}
            {cloud ? jobs.length + ' pending' : 'Local station'}
          </small>
        </nav>
        <main key={pathname} className="stack">
          <h2>
            {links.find(([path]) => path === pathname)?.[1] || 'Frame Editor'}
          </h2>
          <Activity jobs={jobs} />
          {pathname === '/settings' ? (
            <SettingsPage />
          ) : pathname === '/frames' ? (
            <Frames />
          ) : pathname.startsWith('/frames/editor/') ? (
            <Editor />
          ) : (
            <Library page={pathname} />
          )}
        </main>
      </div>
    </AdminGate>
  )
}
function metrics(photos, frames, s) {
  const uploaded = photos.filter((p) => p.status === 'Uploaded'),
    pending = photos.filter((p) => p.status === 'Pending Sync'),
    failed = photos.filter((p) => p.status === 'Upload Failed')
  const photoBytes = uploaded.reduce(
      (n, p) => n + p.size + p.thumbSize + (p.captureBytes || 0),
      0,
    ),
    frameBytes = cloud
      ? frames.reduce(
          (n, f) => n + (f.file?.size || 0) + (f.thumbnail?.size || 0),
          0,
        )
      : 0,
    assetBytes = cloud ? (s.logo?.size || 0) + (s.background?.size || 0) : 0
  const total = photoBytes + frameBytes + assetBytes,
    capacity = s.limit * 1e6,
    left = Math.max(0, capacity - total),
    average = photoBytes / (uploaded.length || 1)
  return {
    total,
    capacity,
    summary: {
      'Total Photo Sessions': new Set(photos.map((p) => p.session || p.id))
        .size,
      'Total Photos': photos.reduce((n, p) => n + p.count, 0),
      'Available Frames': frames.filter((f) => f.active).length,
      'Successful Uploads': uploaded.length,
      'Pending Uploads': pending.length,
      'Failed Uploads': failed.length,
      'Estimated Storage Used': bytes(total),
      'Estimated Remaining Storage': bytes(left),
    },
    detail: {
      'Photo storage': bytes(photoBytes),
      'Frame storage': bytes(frameBytes),
      'Asset storage': bytes(assetBytes),
      'Remaining capacity': bytes(left),
      'Stored photos': uploaded.length,
      'Average file size': bytes(average),
      'Estimated photos remaining': average ? Math.floor(left / average) : '—',
      'Local only': photos.filter((p) => p.status === 'Local only').length,
    },
  }
}
function Library({ page }) {
  const { frames, s, report, jobs, online, tell, change } = useBooth(),
    nav = useNavigate()
  const [photos, set] = useState([]),
    [drafts, setDrafts] = useState([]),
    [busy, work] = useState(''),
    [camera, status] = useState('Checking…'),
    [refresh, update] = useState(0)
  useEffect(() => {
    const read = async () => {
      set((await list('photos')).sort((a, b) => b.created - a.created))
      setDrafts(
        (await list('drafts')).filter((x) => !x.saved && x.shots.some(Boolean)),
      )
    }
    const load = () => read().catch(report)
    load()
    window.addEventListener('booth-data', load)
    if (cloud && online) refreshGallery().catch(report)
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((d) =>
        status(
          d.some((x) => x.kind === 'videoinput') ? 'Detected' : 'Not detected',
        ),
      )
      .catch(() => status('Check permissions'))
    return () => window.removeEventListener('booth-data', load)
  }, [report, online, refresh])
  const { total, capacity, summary, detail } = metrics(photos, frames, s)
  const gallery = page === '/gallery',
    storage = page === '/storage',
    percent = Math.round((100 * total) / capacity)
  async function bulk(items, action) {
    if (!items.length || busy) return
    try {
      if (action === 'delete') {
        if (
          !confirm(
            'Delete ' +
              items.length +
              ' photo(s) from the station and cloud? This cannot be undone.',
          )
        )
          return
        if (
          items.some((p) => p.status !== 'Uploaded') &&
          !confirm(
            'This selection contains unsynchronized photos. Permanently delete those local copies too?',
          )
        )
          return
        work('Deleting…')
        for (const p of items) await deletePhoto(p)
        await sync(true)
      } else {
        work('Preparing export…')
        const { default: Zip } = await import('jszip'),
          zip = new Zip()
        let i = 0
        for (const p of items) {
          work('Exporting ' + ++i + ' / ' + items.length)
          const image = await getFile(p)
          zip.file(
            (p.original ? 'originals/' : '') +
              'KKC-' +
              (p.session || p.id) +
              (p.original ? '-' + (p.index + 1) : '') +
              extension(image),
            image,
          )
          if (p.captureCount) {
            const local = await get('captures:' + p.id, 'files')
            for (let index = 0; index < p.captureCount; index++) {
              const capture =
                local?.[index] ||
                (await blob(
                  (await api('file', { id: p.id, capture: index })).url,
                ))
              zip.file('captures/' + p.id + '/' + (index + 1) + '.jpg', capture)
            }
          }
        }
        download(
          await zip.generateAsync({
            type: 'blob',
            streamFiles: true,
            compression: 'STORE',
          }),
          'KKC-photos.zip',
        )
      }
    } catch (e) {
      report(e)
    } finally {
      work('')
      notify()
    }
  }
  async function upload() {
    try {
      const local = photos.filter(
        (p) => p.status === 'Local only' && (!p.original || s.uploadRaw),
      )
      if (
        local.length &&
        confirm('Upload ' + local.length + ' local-only photos to Supabase?')
      ) {
        for (const p of local)
          await atomic([
            ['photos', p.id, { ...p, status: 'Pending Sync' }],
            enqueue('upload', p.id),
          ])
      }
      notify()
      await sync(true)
      tell('Sync finished. Check pending jobs below.')
    } catch (e) {
      report(e)
    }
  }
  const exportAll = (
    <button
      disabled={!photos.length || !!busy}
      onClick={() => bulk(photos, 'zip')}
    >
      <Download /> Download All Photos · ZIP
    </button>
  )
  return (
    <>
      <section className="metrics">
        {Object.entries(storage ? detail : summary).map(([name, v]) => (
          <div key={name}>
            <small>{name}</small>
            <h3>{v}</h3>
          </div>
        ))}
      </section>
      {percent >= 80 && (
        <strong className="danger">
          {percent >= 90 ? 'Critical' : 'Warning'} · {percent}% of estimated
          storage used. Export photos before deleting.
        </strong>
      )}
      {storage ? (
        <section className="panel stack">
          <h3>
            {bytes(total)} of {bytes(capacity)}
          </h3>
          <progress value={Math.min(total, capacity)} max={capacity} />
          <p>
            Application-level estimate including uploaded photos, thumbnails,
            event assets and frames. Pending frame and asset changes may affect
            the estimate.
          </p>
          <div className="row">
            {exportAll}
            {cloud && (
              <button onClick={upload} disabled={!online}>
                Sync local photos
              </button>
            )}
            <Link className="btn" to="/gallery">
              Manage photos
            </Link>
          </div>
        </section>
      ) : (
        !gallery && (
          <section className="panel stack">
            <h3>Quick actions</h3>
            <div className="row">
              {[
                ['/', 'Launch Photo Booth'],
                ['/frames#upload', 'Upload New Frame'],
                ['/frames', 'Manage Frames'],
                ['/gallery', 'View Photo Gallery'],
                ['/settings', 'Open Settings'],
              ].map(([path, label]) => (
                <Link key={path} to={path} className="btn">
                  {label}
                </Link>
              ))}
              {exportAll}
            </div>
            <p>
              Camera · {camera} &nbsp; / &nbsp; {online ? 'Online' : 'Offline'}
            </p>
          </section>
        )
      )}
      {!gallery && (
        <section className="panel stack">
          <div className="row justify-between">
            <h3>Synchronization · {jobs.length} pending</h3>
            {cloud ? (
              <button
                disabled={!online}
                onClick={() => sync(true).catch(report)}
              >
                <RefreshCw /> Retry sync
              </button>
            ) : (
              <small>Local backups only · Supabase not configured</small>
            )}
          </div>
          {jobs.slice(0, 12).map((j) => (
            <p key={j.key}>
              {j.action} · {j.id.slice(0, 8)} · {j.error || 'Pending Sync'}
            </p>
          ))}
          {drafts.map((d) => (
            <div className="row" key={d.id}>
              Unfinished · {d.frame.name} ·{' '}
              {new Date(d.created).toLocaleString()}
              <button
                onClick={() => {
                  change(d)
                  nav(d.stage === 'preview' ? '/preview' : '/photobooth')
                }}
              >
                Resume
              </button>
              <button
                onClick={async () => {
                  if (confirm('Delete these unfinished local captures?')) {
                    await remove(d.id, 'drafts')
                    notify()
                  }
                }}
              >
                Discard
              </button>
            </div>
          ))}
        </section>
      )}
      {busy && <b role="status">{busy}</b>}
      {!storage && (
        <Gallery
          {...{ photos, bulk, busy, exportAll, gallery }}
          refresh={() => update(refresh + 1)}
        />
      )}
    </>
  )
}
function Gallery({ photos, bulk, busy, exportAll, gallery, refresh }) {
  const [q, query] = useState(''),
    [date, day] = useState(''),
    [frame, choose] = useState(''),
    [order, sort] = useState('Newest'),
    [page, go] = useState(0),
    [ids, select] = useState([]),
    [preview, view] = useState(null)
  const { report, tell, s } = useBooth()
  const items = photos.filter(
    (p) =>
      (!date || new Date(p.created).toLocaleDateString('sv-SE') === date) &&
      (!frame || frame === p.name) &&
      (p.id + ' ' + p.name + ' ' + p.status)
        .toLowerCase()
        .includes(q.toLowerCase()),
  )
  if (order === 'Oldest') items.reverse()
  if (order === 'Largest') items.sort((a, b) => b.size - a.size)
  const chosen = photos.filter((p) => ids.includes(p.id))
  const current = Math.min(page, Math.max(0, Math.ceil(items.length / 16) - 1))
  async function share(p, regenerate) {
    try {
      if (regenerate) {
        if (!confirm('Replace the previous download link?')) return
        const code = token(),
          { expires } = await api('renew', {
            id: p.id,
            token: code,
            days: s.days,
          })
        p = { ...p, token: code, expires }
        await put(p.id, p, 'photos')
        notify()
        view(p.id)
      } else {
        await navigator.clipboard.writeText(photoLink(p.token))
        tell('Link copied.')
      }
    } catch (e) {
      report(e)
    }
  }
  return (
    <section className="stack">
      {!gallery ? (
        <div className="row justify-between">
          <h3>Recent sessions</h3>
          <Link to="/gallery">View gallery →</Link>
        </div>
      ) : (
        <>
          <div className="row">
            <Field
              label="Search"
              placeholder="Frame, status or code"
              value={q}
              onChange={(v) => {
                query(v)
                go(0)
              }}
            />
            <Field
              type="date"
              label="Capture date"
              value={date}
              onChange={day}
            />
            <Field
              label="Frame"
              options={[
                ['', 'All frames'],
                ...new Set(photos.map((p) => p.name)),
              ]}
              value={frame}
              onChange={choose}
            />
            <Field
              label="Sort"
              value={order}
              onChange={sort}
              options={['Newest', 'Oldest', 'Largest']}
            />
            <button title="Refresh gallery" onClick={refresh}>
              <RefreshCw />
            </button>
          </div>
          <div className="row">
            <button
              onClick={() => select(ids.length ? [] : items.map((p) => p.id))}
            >
              {ids.length ? 'Clear selection' : 'Select all'}
            </button>
            <button
              disabled={!!busy || !chosen.length}
              onClick={() => bulk(chosen, 'zip')}
            >
              Download selected ({chosen.length})
            </button>
            {exportAll}
            <button
              className="danger"
              disabled={!!busy || !chosen.length}
              onClick={() => bulk(chosen, 'delete')}
            >
              Delete selected
            </button>
            <button
              disabled={!!busy || !photos.length}
              className="danger"
              onClick={() => bulk(photos, 'delete')}
            >
              Delete all
            </button>
          </div>
        </>
      )}
      {!items.length && <p>No photos to show.</p>}
      <div className="cards">
        {items
          .slice(current * 16, current * 16 + (gallery ? 16 : 4))
          .map((p) => (
            <article className="panel stack" key={p.id}>
              <button className="photo" onClick={() => view(p.id)}>
                <Thumbnail photo={p} />
              </button>
              <label>
                {gallery && (
                  <input
                    type="checkbox"
                    checked={ids.includes(p.id)}
                    onChange={(e) =>
                      select(
                        e.target.checked
                          ? [...ids, p.id]
                          : ids.filter((x) => x !== p.id),
                      )
                    }
                  />
                )}
                {p.name}
              </label>
              <small>
                {new Date(p.created).toLocaleString()} · {bytes(p.size)} ·{' '}
                {p.id.slice(0, 8)}
              </small>
              <div className="row">
                {p.status === 'Uploaded' && <Check />}
                {p.status}
                {p.error && <small>{p.error}</small>}
              </div>
              {gallery && (
                <div className="row">
                  <button
                    title="Download photo"
                    onClick={() =>
                      getFile(p)
                        .then((file) => download(file, p.id + extension(file)))
                        .catch(report)
                    }
                  >
                    <Download />
                  </button>
                  {p.status === 'Uploaded' &&
                    p.shareable !== false &&
                    (p.original ? s.downloadRaw : s.downloadFramed) && (
                      <>
                        {p.token && Date.parse(p.expires) > Date.now() && (
                          <button
                            title="Copy link"
                            onClick={() => share(p, false)}
                          >
                            <Link2 />
                          </button>
                        )}
                        <button onClick={() => share(p, true)}>Renew QR</button>
                      </>
                    )}
                  <button
                    title="Delete photo"
                    disabled={!!busy}
                    onClick={() => bulk([p], 'delete')}
                  >
                    <Trash2 />
                  </button>
                </div>
              )}
            </article>
          ))}
      </div>
      {gallery && items.length > 16 && (
        <div className="row">
          <button disabled={!current} onClick={() => go(current - 1)}>
            Previous
          </button>
          {current + 1} / {Math.ceil(items.length / 16)}
          <button
            disabled={(current + 1) * 16 >= items.length}
            onClick={() => go(current + 1)}
          >
            Next
          </button>
        </div>
      )}
      {photos.some((p) => p.id === preview) && (
        <GalleryPhoto
          photo={photos.find((p) => p.id === preview)}
          close={() => view(null)}
        />
      )}
    </section>
  )
}
function Thumbnail({ photo }) {
  const [file, set] = useState(photo.thumb),
    url = useURL(file),
    { report } = useBooth()
  useEffect(() => {
    if (!file)
      getFile(photo, true)
        .then(async (thumb) => {
          set(thumb)
          const p = await get(photo.id, 'photos')
          if (p) await put(photo.id, { ...p, thumb }, 'photos')
        })
        .catch(report)
  }, [photo, file, report])
  return <img loading="lazy" src={url} alt={photo.name} />
}
