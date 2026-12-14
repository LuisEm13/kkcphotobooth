import { useEffect, useState } from 'react'
import { useBooth } from '../context'
import { api, cloud } from '../lib/cloud'

export default function Access() {
  const { online, trusted, tell, report } = useBooth()
  const [devices, setDevices] = useState([]),
    [link, setLink] = useState(''),
    [busy, setBusy] = useState(false)
  const available = cloud && online
  useEffect(() => {
    if (!available) return
    api('devices')
      .then(({ devices }) => setDevices(devices || []))
      .catch(report)
  }, [available, report])
  if (!available) return null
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
  function invite(event) {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('name')
    run(async () => {
      const { code } = await api('invite', { name })
      setLink(location.origin + '/#setup=' + code)
    })
  }
  return (
    <>
      <section className="panel stack">
        <h3>Trusted photobooth devices</h3>
        <p>
          {trusted
            ? 'This browser is a trusted upload station.'
            : 'This browser has management access only.'}{' '}
          Pair only the devices that should save guest sessions and
          automatically upload photos.
        </p>
        <form className="station-form" onSubmit={invite}>
          <label>
            Station name
            <input name="name" maxLength={80} required />
          </label>
          <button disabled={busy}>Create one-time station link</button>
        </form>
        {link && (
          <div className="stack">
            <label>
              Private station link · valid for 10 minutes
              <input value={link} readOnly onFocus={(e) => e.target.select()} />
            </label>
            <div className="row">
              <button
                onClick={() =>
                  navigator.clipboard
                    .writeText(link)
                    .then(() => tell('Station link copied.'))
                    .catch(report)
                }
              >
                Copy station link
              </button>
              <button onClick={() => setLink('')}>Hide link</button>
            </div>
          </div>
        )}
        <button
          className="self-start"
          disabled={busy}
          onClick={() =>
            run(async () => setDevices((await api('devices')).devices || []))
          }
        >
          Refresh devices
        </button>
        {devices.map((d) => (
          <div className="row station-record" key={d.id}>
            <span>
              <b>{d.device_name}</b> · expires{' '}
              {new Date(d.expires_at).toLocaleDateString()}
              <br />
              <small>
                Last active{' '}
                {d.last_used_at
                  ? new Date(d.last_used_at).toLocaleString()
                  : 'Never'}
              </small>
            </span>
            <button
              className="danger"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    'Revoke photo upload access for ' + d.device_name + '?',
                  )
                )
                  run(async () => {
                    await api('revoke', { id: d.id })
                    setDevices((old) => old.filter((x) => x.id !== d.id))
                    if (trusted) await api('verify')
                  })
              }}
            >
              Revoke
            </button>
          </div>
        ))}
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
