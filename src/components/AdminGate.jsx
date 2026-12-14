import { useEffect, useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useBooth } from '../context'
import { api, cloud, setAdminToken, sync } from '../lib/cloud'
import { get, put } from '../lib/store'
import { token } from '../lib/model'
import {
  passwordDigest,
  sameDigest,
} from '../../supabase/functions/booth/password'

const key = cloud
  ? 'admin-offline:' + import.meta.env.VITE_SUPABASE_URL
  : 'admin-local'

export default function AdminGate({ children }) {
  const { online, report } = useBooth()
  const [setup, setSetup] = useState(null)
  const [unlocked, setUnlocked] = useState(false)
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  useEffect(() => {
    const currentGeneration = generation
    let active = true
    function lock() {
      currentGeneration.current++
      setAdminToken('')
      setUnlocked(false)
      setBusy(false)
    }
    async function check() {
      const record = await get(key)
      const first = cloud && online ? (await api('adminStatus')).setup : !record
      if (cloud && !online && first)
        throw Error(
          'Connect once to verify the shared password on this station.',
        )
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
      setAdminToken('')
      window.removeEventListener('admin-lock', lock)
    }
  }, [online])
  useEffect(() => {
    if (!unlocked) return
    const timer = setTimeout(
      () => window.dispatchEvent(new Event('admin-lock')),
      30 * 60 * 1000,
    )
    return () => clearTimeout(timer)
  }, [unlocked])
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
        const result = await api('adminUnlock', { password, setup })
        if (!result.session) throw Error('Administrator verification failed.')
        session = result.session
      }
      const old = await get(key)
      if (!session && old) {
        if (!sameDigest(await passwordDigest(password, old.salt), old.digest))
          throw Error('Incorrect administrator password.')
      } else {
        if (!session && (cloud || !setup))
          throw Error('Set up management online first.')
        const salt = token()
        await put(key, { salt, digest: await passwordDigest(password, salt) })
      }
      if (ticket !== generation.current) return
      setAdminToken(session)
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
    <main className="guest stack items-center justify-center">
      <img src="/camera.svg" width="110" alt="" />
      <h2>{setup ? 'Set administrator password' : 'Administrator access'}</h2>
      {setup != null && (
        <form className="admin-access stack panel" onSubmit={submit}>
          <p>
            {setup
              ? (cloud
                  ? 'Create one shared password for paired stations.'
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
      <Link className="btn" to="/">
        Back to Photo Booth
      </Link>
    </main>
  )
}
