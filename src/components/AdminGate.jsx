import { useEffect, useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useBooth } from '../context'
import { BoothLogo } from './UI'
import { api, cloud, setAdminToken, sync, managing } from '../lib/cloud'
import { get, put, remove } from '../lib/store'
import { token } from '../lib/model'
import {
  passwordDigest,
  sameDigest,
} from '../../supabase/functions/booth/password'

const idle = 15 * 60 * 1000
const key = cloud
  ? 'admin-offline:' + import.meta.env.VITE_SUPABASE_URL
  : 'admin-local'

export default function AdminGate({ children }) {
  const { online, report, trusted, refreshConfig } = useBooth()
  const [setup, setSetup] = useState(null)
  const [unlocked, setUnlocked] = useState(false)
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const stationOffline = !online && trusted
  useEffect(() => {
    const currentGeneration = generation
    let active = true
    function lock() {
      if (cloud) remove(key).catch(report)
      currentGeneration.current++
      if (cloud && online && managing()) api('adminLock').catch(() => {})
      setAdminToken('')
      setUnlocked(false)
      setBusy(false)
    }
    async function check() {
      const record = await get(key)
      const first = cloud && online ? (await api('adminStatus')).setup : !record
      if (
        cloud &&
        !online &&
        (!stationOffline || !record?.until || record.until <= Date.now())
      )
        throw Error('Connect to verify the shared administrator password.')
      if (active) setSetup(first)
    }
    fail('')
    setSetup(null)
    check().catch((e) => {
      if (active) fail(e.message)
    })
    window.addEventListener('admin-lock', lock)
    return () => {
      active = false
      currentGeneration.current++
      if (cloud && online && managing()) api('adminLock').catch(() => {})
      setAdminToken('')
      window.removeEventListener('admin-lock', lock)
    }
  }, [online, report, stationOffline])
  useEffect(() => {
    if (!unlocked) return
    let last = Date.now(),
      sent = last
    const lock = () => window.dispatchEvent(new Event('admin-lock'))
    let timer = setTimeout(lock, idle)
    function activity() {
      if (Date.now() - last >= idle) return lock()
      last = Date.now()
      clearTimeout(timer)
      timer = setTimeout(lock, idle)
      if (cloud && online && last - sent > 30000) {
        sent = last
        api('adminTouch').catch(report)
      }
    }
    const events = [
      'pointerdown',
      'pointermove',
      'keydown',
      'wheel',
      'touchstart',
    ]
    events.forEach((k) =>
      window.addEventListener(k, activity, { passive: true }),
    )
    const timerCheck = setInterval(() => {
      if (Date.now() - last >= idle) return lock()
      if (cloud && online) api('adminCheck').catch(report)
    }, 30000)
    return () => {
      clearTimeout(timer)
      clearInterval(timerCheck)
      events.forEach((k) => window.removeEventListener(k, activity))
    }
  }, [unlocked, online, report])
  async function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = form.get('password')
    const ticket = generation.current
    setBusy(true)
    fail('')
    try {
      if (setup && password !== form.get('confirm'))
        throw Error('Passwords do not match.')
      let session = ''
      if (cloud && online) {
        const result = await api('adminUnlock', {
          password,
          setup,
          invite: form.get('invite'),
        })
        if (!result.session) throw Error('Administrator verification failed.')
        session = result.session
      }
      const old = await get(key)
      if (
        !session &&
        cloud &&
        (!trusted || !old?.until || old.until <= Date.now())
      )
        throw Error('Connect to verify the administrator password.')
      if (!session && old) {
        if (!sameDigest(await passwordDigest(password, old.salt), old.digest))
          throw Error('Incorrect administrator password.')
      } else if (!cloud || trusted) {
        if (!session && (cloud || !setup))
          throw Error('Set up management online first.')
        const salt = token()
        await put(key, {
          salt,
          digest: await passwordDigest(password, salt),
          until: Date.now() + idle,
        })
      }
      if (ticket !== generation.current) return
      setAdminToken(session)
      if (session) {
        try {
          await refreshConfig(true)
        } catch (e) {
          report(e)
        }
        if (ticket !== generation.current) return
      }
      setSetup(false)
      setUnlocked(true)
      if (session) sync(true).catch(report)
    } catch (e) {
      fail(e.message)
    } finally {
      setBusy(false)
    }
  }
  if (unlocked) return children
  return (
    <main className="guest stack items-center justify-center admin-gate">
      <BoothLogo width="112" />
      <h2>{setup ? 'Set administrator password' : 'Administrator access'}</h2>
      {setup != null && (
        <form className="admin-access stack panel" onSubmit={submit}>
          <p>
            {setup
              ? (cloud
                  ? 'Create one shared password for all devices.'
                  : 'Create a password for this local browser.') +
                ' Use 12–128 characters.'
              : 'Unlock booth management.'}
          </p>
          <label>
            Administrator password
            <input
              type="password"
              name="password"
              minLength={12}
              maxLength={128}
              required
              autoComplete={setup ? 'new-password' : 'current-password'}
            />
          </label>
          {setup && cloud && !trusted && (
            <label>
              One-time organizer setup code
              <input
                name="invite"
                type="password"
                autoComplete="off"
                required
                pattern="[a-f0-9]{64}"
              />
            </label>
          )}
          {setup && (
            <label>
              Confirm password
              <input
                type="password"
                name="confirm"
                minLength={12}
                maxLength={128}
                required
                autoComplete="new-password"
              />
            </label>
          )}
          <button className="primary" disabled={busy}>
            {busy ? 'Checking…' : setup ? 'Set password' : 'Unlock management'}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {setup == null && !error && <p>Checking this station…</p>}
      <Link className="btn gate-back" to="/">
        Back to Photo Booth
      </Link>
    </main>
  )
}
