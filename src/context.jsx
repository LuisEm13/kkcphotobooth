import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from 'react'
import { get, put, list, credential, atomic, explain } from './lib/store'
import {
  api,
  cloud,
  loadConfig,
  notify,
  pair,
  sync,
  enqueue,
} from './lib/cloud'
import { defaults, isDefaultLayout, preferredFrame } from './lib/model'
import { catalog, migrateLocalFrame } from './lib/frames'
const Context = createContext(null)
export const useBooth = () => useContext(Context)
export function Provider({ children }) {
  const [{ settings: s, frames: configuredFrames }, setConfig] = useState({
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
  const frames = useMemo(() => catalog(configuredFrames), [configuredFrames])
  useEffect(() => {
    let allowed = false
    let checked = false
    const update = () => list('queue').then(setJobs).catch(report)
    const revoked = () => {
      setTrust(false)
      allowed = false
      tell(
        'Station access expired or was revoked. Ask the operator to provision this device.',
      )
    }
    const check = () => {
      setOnline(navigator.onLine)
      if (navigator.onLine && allowed) sync().catch(report)
    }
    const fullscreen = () => setFull(!!document.fullscreenElement)
    const setupCode = () => location.hash.match(/^#setup=([a-f0-9]{64})$/)?.[1]
    // Opening a setup link on the current route only changes the fragment.
    const onHashChange = () => {
      if (setupCode()) location.reload()
    }
    const onFocus = async () => {
      // The station launcher may have paired another tab in this profile.
      if (
        checked &&
        !allowed &&
        /^\/(settings|dashboard)\/?$/.test(location.pathname)
      ) {
        const paired = cloud
          ? await credential()
          : import.meta.env.DEV && (await get('localStation'))
        if (paired) location.reload()
      }
    }
    const events = {
      online: check,
      offline: check,
      'booth-data': update,
      revoked: revoked,
      fullscreenchange: fullscreen,
      hashchange: onHashChange,
      focus: () => onFocus().catch(report),
    }
    Object.entries(events).forEach(([k, v]) => window.addEventListener(k, v))
    const timer = setInterval(async () => {
      if (allowed && cloud) {
        try {
          if (!(await credential())) {
            revoked()
            return
          }
          await sync()
        } catch (e) {
          report(e)
        }
      }
    }, 15000)
    async function boot() {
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
      if (id) setDraft((await get(id, 'drafts')) || null)
      const startRevision = revision.current
      setReady(true)
      update()
      if (
        cloud &&
        navigator.onLine &&
        !location.pathname.startsWith('/download/')
      ) {
        const remote = await loadConfig(allowed, report)
        if (
          !(await list('queue')).length &&
          revision.current === startRevision
        ) {
          setConfig(remote)
          await put('config', remote)
        }
        if (allowed) sync().catch(report)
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
  }, [report])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => tell(''), 7000)
    return () => clearTimeout(t)
  }, [notice])
  const save = async (settings, next = frames, updates = [], deleted = []) => {
    if (!trusted) throw Error('Station setup required.')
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
    const entries = [['app', 'config', config]]
    if (cloud) {
      for (const frame of updates)
        entries.push(enqueue('frame', frame.id, { frame }))
      entries.push(enqueue('settings', 'event', { settings: config.settings }))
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
      if (requireStorage) return put(d.id, d, 'drafts').then(() => setDraft(d))
      setDraft(d)
      if (!d) {
        sessionStorage.removeItem('session')
        return
      }
      sessionStorage.setItem('session', d.id)
      if (!alreadySaved) return put(d.id, d, 'drafts').catch(report)
    },
    [report],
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
  const enabled = frames.filter((f) => f.active && !f.removed)
  const preferred = preferredFrame(s, enabled)
  return (
    <Context.Provider
      value={{
        s,
        frames,
        enabled,
        preferred,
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
