import { useState } from 'react'
import { useBooth } from '../context'
import { api, cloud } from '../lib/cloud'

export default function Access() {
  const { online, tell, report } = useBooth()
  const [busy, setBusy] = useState(false)
  if (!cloud || !online) return null
  async function run(fn) {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      report(e)
    } finally {
      setBusy(false)
    }
  }
  function changePassword(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = form.get('password')
    if (password !== form.get('repeat')) return tell('Passwords do not match.')
    if (
      !confirm(
        'Change the shared password and lock all administrator sessions?',
      )
    )
      return
    run(async () => {
      await api('changePassword', { current: form.get('current'), password })
      window.dispatchEvent(new Event('admin-lock'))
      tell('Password updated. Unlock again on each device.')
    })
  }
  return (
    <>
      <section className="panel stack">
        <h3>Photo uploads</h3>
        <p>
          Any browser can upload completed sessions. Use Storage settings above
          to choose what is saved. The gallery and all management controls
          require the shared administrator password.
        </p>
      </section>
      <form className="panel stack" onSubmit={changePassword}>
        <h3>Administrator password</h3>
        <p>
          Management locks after 15 minutes of inactivity. Changing the shared
          password locks every administrator session.
        </p>
        <div className="fields">
          {[
            ['current', 'Current password'],
            ['password', 'New password'],
            ['repeat', 'Repeat new password'],
          ].map(([name, label]) => (
            <label key={name}>
              {label}
              <input
                type="password"
                name={name}
                autoComplete={
                  name === 'current' ? 'current-password' : 'new-password'
                }
                minLength={12}
                maxLength={128}
                required
              />
            </label>
          ))}
        </div>
        <button className="self-start" disabled={busy}>
          Change administrator password
        </button>
      </form>
    </>
  )
}
