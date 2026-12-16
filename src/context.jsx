import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from 'react'
import {
  get,
  put,
  list,
  credential,
  atomic,
  explain,
  restoreUploads,
} from './lib/store'
import {
  api,
  cloud,
  loadConfig,
  managing,
  notify,
  pair,
  sync,
  enqueue,
} from './lib/cloud'
import { useLocation } from 'react-router-dom'
import { defaults, isDefaultLayout, preferredFrame } from './lib/model'
import { catalog, migrateLocalFrame, repairSession } from './lib/frames'
const Context = createContext(null)
export const useBooth = () => useContext(Context)
export function Provider({ children }) {
  const [config, setConfig] = useState({
    settings: defaults,
    frames: [],
  })
  const [trusted, setTrust] = useState(false),
    [ready, setReady] = useState(false),
    [online, setOnline] = useState(navigator.onLine),
    [notice, tell] = useState(''),
    [jobs, setJobs] = useState([]),
    [full, setFull] = useState(!!document.fullscreenElement)
  const report = useCallback((e) => tell(explain(e)), [])
  const [draft, setDraft] = useState(null)
  const revision = useRef(0)
  const applied = useRef(null)
  const refreshing = useRef(false)
  const { pathname } = useLocation()
  const [snapshot, pin] = useState(null)
  const sessionActive = draft && ['/preview', '/photobooth'].includes(pathname)
  const { settings: s, frames: configuredFrames } =
    sessionActive && snapshot ? snapshot : config
  const refreshConfig = useCallback(
    async (force = false) => {
      if (
        !cloud ||
        !navigator.onLine ||
        location.pathname.startsWith('/download/')
      )
        return
      if (refreshing.current && !force) return
      const start = ++revision.current
      refreshing.current = true
      try {
        const privateConfig = managing() || !!(await credential())
        const known =
          !force && applied.current?.privateConfig === privateConfig
            ? applied.current.revision
            : undefined
        const remote = await loadConfig(privateConfig, report, known)
        if (
          !remote ||
          start !== revision.current ||
          (await list('queue')).some((j) =>
            ['frame', 'removeFrame', 'settings'].includes(j.action),
          )
        )
          return
        if (start !== revision.current) return
        const next = { ...remote, privateConfig }
        await atomic([
          ['app', 'config', next],
          ['app', 'settingsVersion', next.settingsVersion],
        ])
        if (start === revision.current) {
          applied.current = { privateConfig, revision: remote.revision }
          setConfig(next)
        }
      } finally {
        if (start === revision.current) refreshing.current = false
      }
    },
    [report],
  )
  const frames = useMemo(() => catalog(configuredFrames), [configuredFrames])
  useEffect(() => {
    let allowed = false
    let checked = false
    const update = () =>
      list('queue')
        .then((next) =>
          setJobs((prev) => (!prev.length && !next.length ? prev : next)),
        )
        .catch(report)
    const revoked = () => {
      setTrust(false)
      allowed = false
      tell('Offline management access expired. Unlock management online.')
    }
    const check = () => {
      setOnline(navigator.onLine)
      if (navigator.onLine)
        refreshConfig()
          .catch(report)
          .then(() => sync())
          .catch(report)
    }
    const fullscreen = () => setFull(!!document.fullscreenElement)
    const setupCode = () => location.hash.match(/^#setup=([a-f0-9]{64})$/)?.[1]
    // Opening a setup link on the current route only changes the fragment.
    const onHashChange = () => {
      if (setupCode()) location.reload()
    }
    const checkStation = async () => {
      if (!checked) return
      const paired = cloud
        ? !!(await credential())
        : import.meta.env.DEV && !!(await get('localStation'))
      if (allowed && !paired) revoked()
      if (!allowed && paired) {
        allowed = true
        setTrust(true)
        await refreshConfig(true)
        await sync()
      }
    }
    const events = {
      online: check,
      offline: check,
      'booth-data': update,
      revoked: revoked,
      fullscreenchange: fullscreen,
      hashchange: onHashChange,
      focus: () => checkStation().catch(report),
    }
    Object.entries(events).forEach(([k, v]) => window.addEventListener(k, v))
    const timer = setInterval(async () => {
      if (
        cloud &&
        navigator.onLine &&
        !location.pathname.startsWith('/download/')
      ) {
        try {
          if (allowed && !(await credential())) {
            revoked()
            return
          }
          if (!document.hidden) await refreshConfig().catch(report)
          await sync()
        } catch (e) {
          report(e)
        }
      }
    }, 30000)
    async function boot() {
      if (location.pathname.startsWith('/download/')) return
      const code = setupCode()
      if (code) {
        history.replaceState(
          history.state,
          '',
          location.pathname + location.search,
        )
        try {
          await pair(code)
          tell('This station is ready.')
        } catch (error) {
          // A spent invite must not hide an existing valid station or its data.
          if (cloud || !import.meta.env.DEV || !(await get('localStation')))
            report(error)
        }
      }
      allowed = cloud
        ? !!(await credential())
        : import.meta.env.DEV && !!(await get('localStation'))
      checked = true
      setTrust(allowed)
      const config = await get('config')
      if (config)
        setConfig({
          frames: config.frames.map(migrateLocalFrame),
          settings: { ...defaults, ...config.settings },
        })
      const id = sessionStorage.getItem('session')
      if (id) setDraft(repairSession(await get(id, 'drafts')) || null)
      if (id && config)
        pin({
          settings: { ...defaults, ...config.settings },
          frames: config.frames.map(migrateLocalFrame),
        })
      setReady(true)
      if (cloud)
        await restoreUploads((id) => enqueue('upload', id)).catch(report)
      update()
      if (
        cloud &&
        navigator.onLine &&
        !location.pathname.startsWith('/download/')
      ) {
        await refreshConfig(true).catch(report)
        sync().catch(report)
      }
    }
    boot()
      .catch(report)
      .finally(() => setReady(true))
    return () => {
      clearInterval(timer)
      Object.entries(events).forEach(([k, v]) =>
        window.removeEventListener(k, v),
      )
    }
  }, [report, refreshConfig])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => tell(''), 7000)
    return () => clearTimeout(t)
  }, [notice])
  const save = async (settings, next = frames, updates = [], deleted = []) => {
    if (cloud ? !managing() && !(trusted && !online) : !trusted)
      throw Error('Unlock management again.')
    if (
      updates.some((f) => isDefaultLayout(f.id)) ||
      deleted.some(isDefaultLayout)
    )
      throw Error('Raw Photo is read-only.')
    const preferred = preferredFrame(settings, next)
    const config = {
      settings: {
        ...defaults,
        ...settings,
        frame: preferred.id,
        layout: preferred.layout,
      },
      frames: next.filter((f) => !isDefaultLayout(f.id)),
    }
    revision.current++
    applied.current = null
    refreshing.current = false
    const entries = [['app', 'config', config]]
    if (cloud) {
      for (const frame of updates)
        entries.push(enqueue('frame', frame.id, { frame }))
      if ((!updates.length && !deleted.length) || preferred.id !== s.frame) {
        const pending = await get('settings:event', 'queue')
        if (pending?.conflict)
          throw Error(
            'Resolve the pending event settings in Storage before saving.',
          )
        entries.push(
          enqueue('settings', 'event', {
            settings: config.settings,
            settingsVersion: await get('settingsVersion'),
          }),
        )
      }
      for (const id of deleted) entries.push(enqueue('removeFrame', id))
    }
    await atomic(entries)
    setConfig(config)
    notify()
    sync().catch(report)
    tell(
      cloud
        ? 'Saved locally. Check Storage for sync status.'
        : 'Saved on this station.',
    )
  }
  const change = useCallback(
    (d, { requireStorage, alreadySaved } = {}) => {
      if (requireStorage) {
        // Keep the in-memory capture for review/download on quota failure.
        return put(d.id, d, 'drafts')
          .catch(report)
          .then(() => setDraft((prev) => (prev?.id === d.id ? d : prev)))
      }
      if (!d || d.id !== draft?.id) pin(d ? config : null)
      if (d && d.id !== draft?.id) d = repairSession(d)
      setDraft(d)
      if (!d) {
        sessionStorage.removeItem('session')
        return
      }
      sessionStorage.setItem('session', d.id)
      if (!alreadySaved) return put(d.id, d, 'drafts').catch(report)
    },
    [report, config, draft?.id],
  )
  const fullscreen = () => {
    try {
      const p = document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen()
      p.catch(report)
    } catch {
      tell('Fullscreen is unavailable in this browser.')
    }
  }
  const enabled = useMemo(
    () => frames.filter((f) => f.active && !f.removed),
    [frames],
  )
  const preferred = preferredFrame(s, enabled)
  return (
    <Context.Provider
      value={{
        s,
        frames,
        enabled,
        preferred,
        refreshConfig,
        nextConfig: config,
        trusted,
        online,
        save,
        tell,
        report,
        draft,
        change,
        jobs,
        full,
        fullscreen,
        api,
      }}
    >
      <div data-theme={s.theme} className={s.animations ? '' : 'still'}>
        {ready && children}
        {notice && (
          <button className="toast" role="status" onClick={() => tell('')}>
            {notice} ×
          </button>
        )}
      </div>
    </Context.Provider>
  )
}
