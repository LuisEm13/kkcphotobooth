import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Save } from 'lucide-react'
import { useBooth } from '../context'
import { Field, useURL, Fullscreen, Mini } from '../components/UI'
import { TestCamera, Resolution } from '../components/Camera'
import { check } from '../lib/image'
import { filters, papers, frameGroups, frameDetails } from '../lib/model'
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
    'Capture mode',
    ['change', 'Allow guests to switch modes'],
    ['lock', 'Skip frame selection at start'],
  ],
  ['Camera', ['mirror', 'Mirror camera']],
  [
    'Capture',
    ['countdown', 'Countdown (seconds)', 1, 60],
    ['delay', 'Delay between shots (seconds)', 0.2, 30, 0.1],
    ['retake', 'Individual retakes'],
    ['allowFilters', 'Allow filter selection'],
    ['filter', 'Default filter for custom frames', Object.keys(filters)],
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
    ['saveRaw', 'Save raw photos locally'],
    ['uploadRaw', 'Upload raw photos to Supabase'],
    ['saveFramed', 'Save final framed photos'],
    ['upload', 'Automatically upload saved framed photos'],
    ['downloadRaw', 'Allow guests to download originals'],
    ['downloadFramed', 'Allow guests to download framed photos'],
    ['quality', 'JPEG quality', 0.6, 1, 0.01],
    ['backup', 'Keep framed backup after sync'],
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
    [edits, edit] = useState({}),
    [test, show] = useState(false)
  const choice = enabled.find((f) => f.id === edits.frame) || preferred
  const values = { ...s, ...edits, frame: choice.id, layout: choice.layout }
  function set(k, v) {
    edit((prev) => ({ ...prev, [k]: v }))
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
                      ...edits,
                      [k]: v,
                      [k + 'Version']: crypto.randomUUID(),
                    })
                  }
                />
              ))}
            {title === 'Capture mode' && (
              <>
                <label>
                  Preferred capture mode
                  <select
                    value={choice.id}
                    onChange={(e) => set('frame', e.target.value)}
                  >
                    {frameGroups(enabled).map(
                      ([title, frames]) =>
                        frames.length > 0 && (
                          <optgroup key={title} label={title}>
                            {frames.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name} · {frameDetails(f)}
                              </option>
                            ))}
                          </optgroup>
                        ),
                    )}
                  </select>
                </label>
                <div className="example">
                  <Mini frame={choice} />
                </div>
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
          {title === 'Storage' && (
            <small>
              Originals use full-resolution PNG. Uploads are off by default. QR
              sharing needs the matching upload and guest download options
              enabled. Unsynced files stay on this station.
            </small>
          )}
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
