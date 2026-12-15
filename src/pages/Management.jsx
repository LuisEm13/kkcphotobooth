import { useEffect, useState, useMemo, useRef } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Camera,
  LockKeyhole,
  Save,
  ArrowLeft,
  Images,
  Settings,
  LayoutDashboard,
  HardDrive,
  Frame,
  Download,
  Trash2,
  RefreshCw,
  SlidersHorizontal,
  Link2,
  Check,
} from 'lucide-react'
import { useBooth } from '../context'
import { Field, useURL } from '../components/UI'
import { settleJob, fileKeys, list, get, put, remove } from '../lib/store'
import {
  api,
  cloud,
  getFile,
  progress,
  deletePhoto,
  refreshGallery,
  notify,
  sync,
} from '../lib/cloud'
import {
  frameLabel,
  photoKind,
  photoStats,
  mergePhotos,
  groupName,
} from '../lib/gallery'
import { bytes, token } from '../lib/model'
import { download, extension } from '../lib/image'
import { recoverPhotos } from '../lib/photos'
import { GalleryPhoto, photoLink, PhotoStatus } from './Preview'
import AdminGate from '../components/AdminGate'
import Access from './Access'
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
function PageHeader({ pathname }) {
  const editor = pathname.startsWith('/frames/editor/')
  return (
    <header className="page-heading">
      {editor && (
        <Link
          to="/frames"
          className="btn icon"
          title="Back to Frame Manager"
          aria-label="Back to Frame Manager"
        >
          <ArrowLeft />
        </Link>
      )}
      <h2>
        {links.find(([path]) => path === pathname)?.[1] || 'Frame Editor'}
      </h2>
      {pathname === '/settings' && (
        <button type="submit" form="booth-settings" className="primary">
          <Save /> Save Settings
        </button>
      )}
    </header>
  )
}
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
    <div className="row sync-status" role="status">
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
          <progress value={percent} max={100} />
        </>
      )}
    </div>
  )
}
export default function Management() {
  const { trusted, full, fullscreen, online, jobs } = useBooth(),
    { pathname } = useLocation()
  if ((!cloud && !trusted) || full)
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
              ? 'Connect to verify administrator access.'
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
        <nav aria-label="Management">
          <Link className="wordmark" to="/">
            <img width="56" src="/camera.svg" alt="" />
            <span>
              KKC
              <br />
              Photo Booth
            </span>
          </Link>
          <div className="nav-links">
            {links.map(([path, name, Icon]) => (
              <NavLink
                key={path}
                end={path === '/'}
                to={path}
                aria-label={name}
              >
                <Icon />
                <span>{name}</span>
                <span className="nav-short">
                  {{
                    '/': 'Booth',
                    '/frames': 'Frames',
                    '/gallery': 'Gallery',
                    '/storage': 'Storage',
                  }[path] || name}
                </span>
              </NavLink>
            ))}
          </div>
          <div className="nav-footer">
            <button
              onClick={() => window.dispatchEvent(new Event('admin-lock'))}
            >
              <LockKeyhole /> Lock management
            </button>
            <small>
              {online ? '● Online' : '○ Offline'} ·{' '}
              {cloud ? jobs.length + ' pending' : 'Local station'}
            </small>
          </div>
        </nav>
        <main key={pathname} className="stack">
          <PageHeader pathname={pathname} />
          <Activity jobs={jobs} />
          {pathname === '/settings' ? (
            <>
              <SettingsPage />
              <Access />
            </>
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
function metrics(photos, frames, s, local) {
  const uploaded = photos.filter((p) => p.status === 'Uploaded'),
    pending = local.filter((p) => p.status === 'Pending Sync'),
    failed = local.filter((p) => p.status === 'Upload Failed')
  const { counts, storage } = photoStats(photos)
  const photoBytes = storage.raw + storage.framed + storage.unknown,
    frameBytes = cloud
      ? frames.reduce(
          (n, f) =>
            n +
            (f.storageBytes ?? (f.file?.size || 0) + (f.thumbnail?.size || 0)),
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
      'Total Photos': photos.length,
      'Total Raw Photos': counts.raw,
      'Total Framed Photos': counts.framed,
      'Available Frames': frames.filter((f) => f.active).length,
      'Successful Uploads': uploaded.length,
      'Pending Uploads': pending.length,
      'Failed Uploads': failed.length,
      'Estimated Storage Used': bytes(total),
      'Estimated Remaining Storage': bytes(left),
    },
    detail: {
      'Raw photo storage': bytes(storage.raw),
      'Framed photo storage': bytes(storage.framed),
      'Unclassified storage': bytes(storage.unknown),
      'Custom frame storage': bytes(frameBytes),
      'Total estimated storage': bytes(total),
      'Asset storage': bytes(assetBytes),
      'Remaining capacity': bytes(left),
      'Stored photos': uploaded.length,
      'Average file size': bytes(average),
      'Estimated photos remaining': average ? Math.floor(left / average) : '—',
      'Pending Uploads': pending.length,
      'Local only': local.filter((p) => p.status === 'Local only').length,
    },
  }
}
function LocalStorageStatus() {
  const [space, setSpace] = useState(null)
  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then(({ quota, usage }) => {
        if (quota) setSpace({ quota, usage })
      })
      .catch(() => {})
  }, [])
  if (!space) return null
  const { quota, usage } = space
  return (
    <small role="status" className={usage >= quota * 0.8 ? 'danger' : ''}>
      Browser storage · {bytes(usage)} of {bytes(quota)} estimated.{' '}
      {usage >= quota * 0.8 ? 'Export a backup now.' : ''}
    </small>
  )
}
function Library({ page }) {
  const { frames, s, report, jobs, online, tell, change, refreshConfig } =
    useBooth()
  async function resolveConflict(job) {
    if (
      !confirm(
        'Discard the pending event settings from this device and load the latest shared settings? Saved photos and frames are kept.',
      )
    )
      return
    try {
      await settleJob(job)
      notify()
      await refreshConfig(true)
    } catch (e) {
      report(e)
    }
  }
  const nav = useNavigate()
  const [local, set] = useState([]),
    [remote, setRemote] = useState([]),
    [hasCloud, setHasCloud] = useState(false),
    [cloudError, setCloudError] = useState(''),
    [deviceOnly, showDevice] = useState(false),
    [missing, setMissing] = useState(new Map()),
    [loading, loadRemote] = useState(false),
    [drafts, setDrafts] = useState([]),
    [busy, work] = useState(''),
    [camera, status] = useState('Checking…'),
    [refresh, update] = useState(0)
  const merged = useMemo(
    () => mergePhotos(local, remote, missing),
    [local, remote, missing],
  )
  const central = cloud && online && hasCloud
  const { shared, localOnly } = useMemo(() => {
    const ids = new Set(remote.map((p) => p.id))
    return {
      shared: merged.filter((p) => ids.has(p.id)),
      localOnly: merged.filter((p) => !ids.has(p.id)),
    }
  }, [merged, remote])
  const viewingLocal = central && deviceOnly && localOnly.length > 0
  const photos = !central ? merged : viewingLocal ? localOnly : shared
  useEffect(() => {
    let active = true,
      timer
    const read = async () => {
      const rows = await list('photos')
      if (active) set(rows)
      if (page !== '/gallery') {
        const drafts = await list('drafts')
        if (active)
          setDrafts(drafts.filter((x) => !x.saved && x.shots.some(Boolean)))
      }
      return rows
    }
    const load = () => {
      clearTimeout(timer)
      timer = setTimeout(() => read().catch(report), 120)
    }
    read().catch(report)
    window.addEventListener('booth-data', load)
    let revision,
      interval,
      debounce,
      fetching = false,
      again = false
    const poll = async (initial = false) => {
      if (!active || !navigator.onLine || (!initial && document.hidden)) return
      if (fetching) {
        again = true
        return
      }
      fetching = true
      if (initial) loadRemote(true)
      try {
        const result = await refreshGallery(revision)
        if (!active) return
        setCloudError('')
        if (!result) return
        const { rows } = result
        const present = new Set(rows.map((p) => p.id))
        const [prior, keys] = await Promise.all([list('photos'), fileKeys()])
        if (!active) return
        revision = result.revision
        setMissing(
          new Map(
            prior
              .filter((p) => p.status === 'Uploaded' && !present.has(p.id))
              .map((p) => [p.id, keys.has(p.id)]),
          ),
        )
        setRemote(rows)
        setHasCloud(true)
      } catch (e) {
        if (active) setCloudError(e.message)
      } finally {
        fetching = false
        if (active && initial) loadRemote(false)
        if (active && again) {
          again = false
          schedule()
        }
      }
    }
    function schedule() {
      clearTimeout(debounce)
      debounce = setTimeout(() => poll(), 450)
    }
    if (cloud && online) {
      poll(true)
      interval = setInterval(() => poll(), 20000)
      document.addEventListener('visibilitychange', schedule)
      window.addEventListener('focus', schedule)
      window.addEventListener('gallery-changed', schedule)
    }
    if (page === '/dashboard')
      navigator.mediaDevices
        ?.enumerateDevices()
        .then((d) =>
          status(
            d.some((x) => x.kind === 'videoinput')
              ? 'Detected'
              : 'Not detected',
          ),
        )
        .catch(() => status('Check permissions'))
    return () => {
      active = false
      clearTimeout(timer)
      clearTimeout(debounce)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', schedule)
      window.removeEventListener('focus', schedule)
      window.removeEventListener('gallery-changed', schedule)
      window.removeEventListener('booth-data', load)
    }
  }, [report, online, refresh, page])
  const exporting = useRef(null)
  useEffect(() => () => exporting.current?.abort(), [])
  const { total, capacity, summary, detail } = useMemo(
    () => metrics(central ? remote : merged, frames, s, merged),
    [central, remote, merged, frames, s],
  )
  const gallery = page === '/gallery',
    storage = page === '/storage',
    percent = Math.floor((100 * total) / capacity)
  async function bulk(items, action) {
    if (!items.length || busy) return
    try {
      if (action === 'delete') {
        if (
          !confirm(
            'Delete ' +
              items.length +
              ' photo(s) from this browser and cloud storage? Backups on other devices are unaffected. This cannot be undone.',
          )
        )
          return
        if (
          items.some((p) => !['Uploaded', 'Local backup'].includes(p.status)) &&
          !confirm(
            'This selection contains unsynchronized photos. Permanently delete those local copies too?',
          )
        )
          return
        work('Deleting…')
        for (const p of items) {
          await deletePhoto(p)
          setRemote((rows) => rows.filter((x) => x.id !== p.id))
        }
        await sync(true)
        update((n) => n + 1)
      } else {
        work('Preparing export…')
        const controller = new AbortController()
        exporting.current = controller
        const { exportPhotos } = await import('../lib/export')
        const parts = await exportPhotos(items, controller.signal, work)
        if (parts > 1)
          tell(
            'Prepared ' +
              parts +
              ' ZIP files. Check that your browser allowed every download.',
          )
      }
    } catch (e) {
      if (e.name !== 'AbortError') report(e)
    } finally {
      exporting.current = null
      work('')
      if (action === 'delete') notify()
    }
  }
  async function upload() {
    if (busy) return
    work('Syncing photos…')
    try {
      const remaining = await recoverPhotos(s)
      tell(
        remaining
          ? remaining +
              ' pending or failed uploads. Check this device and Storage settings.'
          : 'No pending uploads. Photos with upload disabled remain local.',
      )
      update((n) => n + 1)
    } catch (e) {
      report(e)
    } finally {
      work('')
    }
  }
  const exportItems = photos.length ? photos : localOnly
  const exportAll = (
    <button
      disabled={!exportItems.length || !!busy || loading}
      onClick={() => bulk(exportItems, 'zip')}
    >
      <Download /> Download All Photos · ZIP
    </button>
  )
  return (
    <>
      {loading && <p role="status">Refreshing cloud photos…</p>}
      {cloudError && (
        <p role="alert">
          Gallery may be outdated. {cloudError} Retrying automatically.
        </p>
      )}
      {cloud && (
        <div className="row justify-between">
          <small>
            {central
              ? 'All devices · Cloud totals'
              : 'This device · Cloud totals unavailable'}
          </small>
          {(!s.uploadRaw || !s.upload || !s.saveFramed || !s.sync) && (
            <Link to="/settings">
              {!s.uploadRaw
                ? 'Raw uploads are off.'
                : 'Automatic sync is incomplete.'}{' '}
              Review Storage settings
            </Link>
          )}
          {(gallery || storage) && (
            <button onClick={upload} disabled={!online || !!busy || loading}>
              <RefreshCw /> Sync Pending Photos
            </button>
          )}
        </div>
      )}
      <section
        className={
          gallery
            ? 'metrics gallery-metrics'
            : storage
              ? 'metrics storage-metrics'
              : 'metrics dashboard-metrics'
        }
      >
        {Object.entries(storage ? detail : summary)
          .filter(
            ([name]) =>
              !gallery ||
              [
                'Total Photos',
                'Total Raw Photos',
                'Total Framed Photos',
                'Pending Uploads',
                'Estimated Storage Used',
              ].includes(name),
          )
          .map(([name, v]) => (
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
          <LocalStorageStatus />
          <p>
            Application-level estimate including uploaded photos, thumbnails,
            event assets and frames. Pending frame and asset changes may affect
            the estimate.
          </p>
          <div className="row">
            {exportAll}
            <Link className="btn" to="/gallery">
              Manage photos
            </Link>
          </div>
        </section>
      ) : (
        !gallery && (
          <section className="panel stack">
            <h3>Quick actions</h3>
            <div className="quick-actions">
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
          {[...jobs]
            .sort((a, b) => Number(!!b.conflict) - Number(!!a.conflict))
            .slice(0, 12)
            .map((j) => (
              <p key={j.key}>
                {j.action} · {j.id.slice(0, 8)} · {j.error || 'Pending Sync'}{' '}
                {j.conflict && (
                  <button disabled={!online} onClick={() => resolveConflict(j)}>
                    Use latest shared settings
                  </button>
                )}
              </p>
            ))}
          {drafts.map((d) => (
            <div className="row draft-actions" key={d.id}>
              <span>
                Unfinished · {d.frame.name} ·{' '}
                {new Date(d.created).toLocaleString()}
              </span>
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
      {busy && (
        <div className="row">
          <b role="status">{busy}</b>
          {exporting.current && (
            <button onClick={() => exporting.current?.abort()}>
              Cancel export
            </button>
          )}
        </div>
      )}
      {!storage && central && localOnly.length > 0 && (
        <div className="row">
          <button
            aria-pressed={!viewingLocal}
            onClick={() => showDevice(false)}
          >
            Cloud gallery ({shared.length})
          </button>
          <button aria-pressed={viewingLocal} onClick={() => showDevice(true)}>
            On this device only ({localOnly.length})
          </button>
        </div>
      )}
      {!storage && (
        <Gallery
          key={viewingLocal ? 'local' : 'gallery'}
          {...{
            photos,
            bulk,
            busy: busy || loading,
            exportAll,
            gallery,
            setRemote,
          }}
          refresh={() => update(refresh + 1)}
        />
      )}
    </>
  )
}
function Gallery({
  photos,
  bulk,
  busy,
  exportAll,
  gallery,
  refresh,
  setRemote,
}) {
  const cards = useRef(null)
  function paginate(n) {
    go(n)
    cards.current?.scrollIntoView({ block: 'start' })
  }
  const [tab, setTab] = useState('all')
  const [filterOpen, showFilters] = useState(false)
  const [exportOpen, showExports] = useState(false)
  const { counts } = useMemo(() => photoStats(photos), [photos])
  const [q, query] = useState(''),
    [date, day] = useState(''),
    [frame, choose] = useState(''),
    [order, sort] = useState('Newest'),
    [page, go] = useState(0),
    [ids, select] = useState([]),
    [preview, view] = useState(null)
  const { report, tell, s } = useBooth()
  const items = useMemo(() => {
    const search = q.trim().toLowerCase()
    const filtered = photos.filter(
      (p) =>
        (tab === 'all' || photoKind(p) === tab) &&
        (!date || new Date(p.created).toLocaleDateString('sv-SE') === date) &&
        (!frame || frame === frameLabel(p)) &&
        (p.id + ' ' + p.name + ' ' + p.status).toLowerCase().includes(search),
    )
    if (order === 'Oldest') filtered.reverse()
    if (order === 'Largest') filtered.sort((a, b) => b.size - a.size)
    return filtered
  }, [photos, tab, q, date, frame, order])
  const selected = new Set(ids)
  const chosen = items.filter((p) => selected.has(p.id))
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
        if (await get(p.id, 'photos')) await put(p.id, p, 'photos')
        setRemote((rows) => rows.map((x) => (x.id === p.id ? p : x)))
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
          <div className="gallery-tabs" role="group" aria-label="Photo type">
            {['all', 'raw', 'framed'].map((k) => (
              <button
                key={k}
                aria-pressed={tab === k}
                onClick={() => {
                  setTab(k)
                  go(0)
                  select([])
                }}
              >
                {k === 'all' ? 'All Photos' : groupName[k]}{' '}
                <span>{k === 'all' ? photos.length : counts[k]}</span>
              </button>
            ))}
          </div>
          <div className="gallery-toolbar row">
            <button
              aria-expanded={filterOpen}
              aria-controls="gallery-filters"
              onClick={() => showFilters(!filterOpen)}
            >
              <SlidersHorizontal /> Filters
              {q || frame || date || order !== 'Newest' ? ' •' : ''}
            </button>
            <button
              onClick={() => select(ids.length ? [] : items.map((p) => p.id))}
              disabled={!items.length}
            >
              {ids.length ? 'Clear selection' : 'Select all'}
            </button>
            <button
              aria-expanded={exportOpen}
              aria-controls="gallery-exports"
              onClick={() => showExports(!exportOpen)}
            >
              <Download /> Export
            </button>
            <button
              title="Refresh gallery"
              aria-label="Refresh gallery"
              onClick={refresh}
            >
              <RefreshCw />
            </button>
          </div>
          <div
            className="gallery-filters"
            id="gallery-filters"
            hidden={!filterOpen}
          >
            <Field
              label="Search"
              placeholder="Frame, status or code"
              value={q}
              onChange={(v) => {
                query(v)
                select([])
                go(0)
              }}
            />
            <Field
              type="date"
              label="Capture date"
              value={date}
              onChange={(v) => {
                day(v)
                go(0)
                select([])
              }}
            />
            <Field
              label="Frame"
              options={[['', 'All frames'], ...new Set(photos.map(frameLabel))]}
              value={frame}
              onChange={(v) => {
                choose(v)
                go(0)
                select([])
              }}
            />
            <Field
              label="Sort"
              value={order}
              onChange={sort}
              options={['Newest', 'Oldest', 'Largest']}
            />
          </div>
          {chosen.length > 0 && (
            <div className="row">
              <button
                disabled={!!busy || !chosen.length}
                onClick={() => bulk(chosen, 'zip')}
              >
                Download selected ({chosen.length})
              </button>
              {chosen.length === items.length && (
                <span>{items.length} matching photos</span>
              )}
              <button
                className="danger"
                disabled={!!busy || !chosen.length}
                onClick={() => bulk(chosen, 'delete')}
              >
                Delete selected
              </button>
            </div>
          )}
          <div
            className="gallery-exports"
            id="gallery-exports"
            hidden={!exportOpen}
          >
            {['raw', 'framed'].map((k) => (
              <button
                key={k}
                disabled={!!busy || !counts[k]}
                onClick={() =>
                  bulk(
                    photos.filter((p) => photoKind(p) === k),
                    'zip',
                  )
                }
              >
                <Download /> Download All {groupName[k]} · ZIP
              </button>
            ))}
            {exportAll}
          </div>
        </>
      )}
      {!busy && !items.length && <p>No photos to show.</p>}
      <div ref={cards} className="cards gallery-cards">
        {items
          .slice(current * 16, current * 16 + (gallery ? 16 : 4))
          .map((p) => (
            <article className="panel stack" key={p.id}>
              <button className="photo" onClick={() => view(p.id)}>
                <Thumbnail photo={p} />
                <span className={'photo-kind ' + photoKind(p)}>
                  {
                    { raw: 'Raw', framed: 'Framed', unknown: 'Unclassified' }[
                      photoKind(p)
                    ]
                  }
                </span>
              </button>
              <label>
                {gallery && (
                  <input
                    type="checkbox"
                    checked={selected.has(p.id)}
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
              <div className="row upload-status">
                {p.status === 'Uploaded' && <Check />}
                <PhotoStatus photo={p} />
              </div>
              {gallery && (
                <div className="row photo-actions">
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
        <div className="row pagination">
          <button disabled={!current} onClick={() => paginate(current - 1)}>
            Previous
          </button>
          {current + 1} / {Math.ceil(items.length / 16)}
          <button
            disabled={(current + 1) * 16 >= items.length}
            onClick={() => paginate(current + 1)}
          >
            Next
          </button>
        </div>
      )}
      {photos.some((p) => p.id === preview) && (
        <GalleryPhoto
          key={preview}
          photo={photos.find((p) => p.id === preview)}
          photos={photos}
          view={view}
          close={() => view(null)}
        />
      )}
    </section>
  )
}
function Thumbnail({ photo }) {
  const node = useRef(null)
  const [file, set] = useState(photo.thumb),
    url = useURL(file),
    { report } = useBooth()
  useEffect(() => {
    if (file) return
    let active = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        observer.disconnect()
        getFile(photo, true)
          .then((thumb) => {
            if (active) set(thumb)
          })
          .catch(report)
      },
      { rootMargin: '250px' },
    )
    observer.observe(node.current)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [photo, file, report])
  return <img ref={node} loading="lazy" src={url} alt={photo.name} />
}
