import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Save } from 'lucide-react'
import { useBooth } from '../context'
import { Field, useURL, Fullscreen } from '../components/UI'
import { TestCamera, Resolution } from '../components/Camera'
import { check } from '../lib/image'
import { filters, papers } from '../lib/model'
import { unlock, tone } from '../lib/audio'
const groups = [
  [
    'Event',
    ['event', 'Event name'],
    ['date', 'Event date', 'date'],
    ['title', 'Welcome title'],
    ['message', 'Welcome message'],
    ['greeting', 'Greeting'],
    ['theme', 'Theme', ['Christmas', 'Minimalist', 'Classic']],
  ],
  [
    'Frames',
    ['layout', 'Default layout', Object.keys(papers)],
    ['change', 'Allow frame changes'],
    ['lock', 'Lock default frame'],
  ],
  ['Camera', ['mirror', 'Mirror camera']],
  [
    'Capture',
    ['countdown', 'Countdown (seconds)', 1, 60],
    ['delay', 'Delay between shots (seconds)', 0.2, 30, 0.1],
    ['retake', 'Individual retakes'],
    ['allowFilters', 'Allow filter selection'],
    ['filter', 'Default filter', Object.keys(filters)],
    ['flash', 'Camera flash'],
    ['animations', 'Animations'],
  ],
  [
    'Sound',
    ['beep', 'Countdown beeps'],
    ['shutter', 'Shutter sound'],
    ['music', 'Christmas music'],
    ['volume', 'Volume', 0, 1, 0.05],
  ],
  [
    'Storage',
    ['upload', 'Automatic cloud upload'],
    ['quality', 'JPEG quality', 0.6, 1, 0.01],
    ['backup', 'Keep local backup after sync'],
    ['sync', 'Automatically retry uploads'],
    ['limit', 'Estimated storage limit (MB)', 1, 100000],
    ['days', 'QR expiration (days)', 1, 365],
  ],
  [
    'Printing',
    ['printing', 'Offer printing'],
    ['paper', 'Default paper', ['Auto', ...Object.keys(papers)]],
    ['orientation', 'Orientation', ['Auto', 'Portrait', 'Landscape']],
    ['duplicate', 'Duplicate 2 × 6 strips'],
  ],
  [
    'Kiosk',
    ['kiosk', 'Request fullscreen on start'],
    ['autoReturn', 'Return after finished session'],
    ['timeout', 'Inactivity (seconds)', 10, 3600],
  ],
]
function Asset({ name, file, set }) {
  const url = useURL(file),
    { report } = useBooth()
  async function upload(e) {
    const file = e.target.files[0]
    if (!file) return
    try {
      await check(file)
      set(file)
    } catch (e) {
      report(e)
    }
  }
  return (
    <div className="stack">
      <label>
        Event {name}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={upload}
        />
      </label>
      {file && (
        <div className="row">
          <img className="h-14" src={url} alt={name} />
          <button type="button" onClick={() => set(null)}>
            Remove
          </button>
        </div>
      )}
    </div>
  )
}
export default function SettingsPage() {
  const { s, enabled, save, report, preferred } = useBooth(),
    [values, edit] = useState({ ...s, frame: preferred.id }),
    [test, show] = useState(false)
  function set(k, v) {
    edit((prev) => ({
      ...prev,
      [k]: v,
      ...(k === 'layout'
        ? { frame: enabled.find((f) => f.layout === v)?.id || prev.frame }
        : {}),
    }))
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save(values).catch(report)
      }}
      className="stack"
    >
      {groups.map(([title, ...fields]) => (
        <section key={title} className="panel stack">
          <h3>{title}</h3>
          <div className="fields">
            {fields.map(([k, label, type, max, step]) =>
              typeof values[k] === 'boolean' ? (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={values[k]}
                    onChange={(e) => set(k, e.target.checked)}
                  />
                  {label}
                </label>
              ) : (
                <Field
                  key={k}
                  label={label}
                  type={
                    typeof type === 'number'
                      ? 'number'
                      : Array.isArray(type)
                        ? 'text'
                        : type
                  }
                  required={k !== 'date'}
                  min={typeof type === 'number' ? type : undefined}
                  max={max}
                  step={step || 1}
                  options={Array.isArray(type) ? type : null}
                  value={values[k]}
                  onChange={(v) => set(k, v)}
                  maxLength={90}
                />
              ),
            )}
            {title === 'Event' &&
              ['logo', 'background'].map((k) => (
                <Asset
                  key={k}
                  name={k}
                  file={values[k]}
                  set={(v) =>
                    edit({
                      ...values,
                      [k]: v,
                      [k + 'Version']: crypto.randomUUID(),
                    })
                  }
                />
              ))}
            {title === 'Frames' && (
              <>
                <Field
                  label="Default frame"
                  value={values.frame}
                  options={enabled.map((f) => [f.id, f.name])}
                  onChange={(v) => set('frame', v)}
                />
                <Link className="btn" to="/frames">
                  Manage available frames
                </Link>
              </>
            )}
            {title === 'Camera' && (
              <>
                <Resolution s={values} set={(v) => set('resolution', v)} />
                <button type="button" onClick={() => show(!test)}>
                  {test ? 'Stop camera' : 'Test camera'}
                </button>
              </>
            )}
            {title === 'Sound' && (
              <button
                type="button"
                onClick={() => {
                  unlock()
                  tone(values.volume)
                }}
              >
                Test sound
              </button>
            )}
          </div>
          {title === 'Camera' && test && (
            <div
              onClick={(e) => {
                if (e.target.closest('button')) e.preventDefault()
              }}
            >
              <TestCamera s={values} select={(v) => set('device', v)} />
            </div>
          )}
          {title === 'Kiosk' && (
            <div onClick={(e) => e.preventDefault()}>
              <Fullscreen />
            </div>
          )}
        </section>
      ))}
      <div className="savebar">
        <button className="primary">
          <Save /> Save Settings
        </button>
      </div>
    </form>
  )
}
