import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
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
import { defaults, presets } from './lib/model'
const Context = createContext(null)
export const useBooth = () => useContext(Context)
export function Provider({ children }) {
  const [{ settings: s, frames }, setConfig] = useState({
    settings: defaults,
    frames: presets,
  })
  const [trusted, setTrust] = useState(false),
    [ready, setReady] = useState(false),
    [online, setOnline] = useState(navigator.onLine),
    [notice, tell] = useState(''),
    [jobs, setJobs] = useState([]),
    [full, setFull] = useState(!!document.fullscreenElement)
  const report = useCallback((e) => tell(explain(e)), [])
  const [draft, setDraft] = useState(null)
  useEffect(() => {
    let allowed = false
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
    const events = {
      online: check,
      offline: check,
      'booth-data': update,
      revoked: revoked,
      fullscreenchange: fullscreen,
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
      const code = location.hash.match(/^#setup=([a-f0-9]{64})$/)?.[1]
      if (code) {
        history.replaceState(null, '', location.pathname)
        await pair(code)
        tell('This station is ready. Open Settings to manage your event.')
      }
      allowed = cloud
        ? !!(await credential())
        : import.meta.env.DEV && !!(await get('localStation'))
      setTrust(allowed)
      const config = await get('config')
      if (config) setConfig(config)
      const id = sessionStorage.getItem('session')
      if (id) setDraft((await get(id, 'drafts')) || null)
      setReady(true)
      update()
      if (
        cloud &&
        navigator.onLine &&
        !location.pathname.startsWith('/download/')
      ) {
        const remote = await loadConfig(allowed)
        if (!(await list('queue')).length) setConfig(remote)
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
    const config = { settings, frames: next }
    const entries = [['app', 'config', config]]
    if (cloud) {
      for (const frame of updates)
        entries.push(enqueue('frame', frame.id, { frame }))
      entries.push(enqueue('settings', 'event', { settings }))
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
    (d) => {
      setDraft(d)
      if (!d) {
        sessionStorage.removeItem('session')
        return
      }
      sessionStorage.setItem('session', d.id)
      return put(d.id, d, 'drafts').catch(report)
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
  const enabled = frames.filter((f) => f.active)
  const preferred =
    enabled.find((f) => f.id === s.frame) ||
    enabled.find((f) => f.layout === s.layout) ||
    enabled[0] ||
    presets[0]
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
