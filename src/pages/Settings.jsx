import { useState, useEffect } from 'react'
import { get } from '../lib/store'
import { useDraft } from '../lib/useDraft'
import { Link } from 'react-router-dom'
import { useBooth } from '../context'
import { Field, useURL, Fullscreen, Mini } from '../components/UI'
import { CameraSettings } from '../components/Camera'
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
    ['quality', 'Framed JPEG quality', 0.6, 1, 0.01],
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
    <div className="stack asset-field">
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
          <img src={url} alt={name} />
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
    [edits, edit] = useState(null)
  const [saving, setSaving] = useState(false)
  const clearDraft = useDraft(
    'settings-draft',
    edits && Object.keys(edits).length ? edits : null,
    report,
  )
  useEffect(() => {
    let active = true
    get('settings-draft')
      .then((saved) => {
        if (active) edit(saved || {})
      })
      .catch((e) => {
        report(e)
        if (active) edit({})
      })
    return () => {
      active = false
    }
  }, [report])
  if (!edits) return null
  const choice = enabled.find((f) => f.id === edits.frame) || preferred
  const values = { ...s, ...edits, frame: choice.id, layout: choice.layout }
  function set(k, v) {
    edit((prev) => ({ ...prev, [k]: v }))
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (saving) return
        setSaving(true)
        save(values)
          .then(async () => {
            await clearDraft()
            edit({})
          })
          .catch(report)
          .finally(() => setSaving(false))
      }}
      className="stack settings-form"
      id="booth-settings"
    >
      {Object.keys(edits).length > 0 && (
        <div className="row">
          <small>Unsaved changes on this device</small>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              if (confirm('Discard unsaved settings?')) {
                await clearDraft()
                edit({})
              }
            }}
          >
            Discard changes
          </button>
        </div>
      )}
      <fieldset disabled={saving} className="stack min-w-0">
        {groups.map(([title, ...fields]) => (
          <section key={title} className="panel stack">
            <h3>{title}</h3>
            {fields.some(([k]) => typeof values[k] !== 'boolean') ||
            title === 'Camera' ||
            title === 'Capture mode' ? (
              <div
                className={title === 'Capture mode' ? 'mode-fields' : 'fields'}
              >
                {fields
                  .filter(([k]) => typeof values[k] !== 'boolean')
                  .map(([k, label, type, max, step]) => (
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
                  ))}
                {title === 'Event' && (
                  <div className="asset-fields">
                    {['logo', 'background'].map((k) => (
                      <Asset
                        key={k}
                        name={k}
                        file={values[k]}
                        set={(v) =>
                          edit((prev) => ({
                            ...prev,
                            [k]: v,
                            [k + 'Version']: crypto.randomUUID(),
                          }))
                        }
                      />
                    ))}
                  </div>
                )}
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
                {title === 'Camera' && <CameraSettings s={values} set={set} />}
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
            ) : null}
            {fields.some(([k]) => typeof values[k] === 'boolean') && (
              <div className="toggle-fields">
                {fields
                  .filter(([k]) => typeof values[k] === 'boolean')
                  .map(([k, label]) => (
                    <label key={k}>
                      <input
                        type="checkbox"
                        checked={values[k]}
                        onChange={(e) => set(k, e.target.checked)}
                      />
                      {label}
                    </label>
                  ))}
              </div>
            )}
            {title === 'Storage' && (
              <>
                {(!values.uploadRaw ||
                  !values.upload ||
                  !values.saveFramed ||
                  !values.sync) && (
                  <div className="row">
                    <strong>Automatic photo sync is incomplete.</strong>
                    <button
                      type="button"
                      onClick={() =>
                        edit((prev) => ({
                          ...prev,
                          uploadRaw: true,
                          upload: true,
                          saveFramed: true,
                          sync: true,
                        }))
                      }
                    >
                      Enable raw and framed sync
                    </button>
                    <small>
                      Save Settings to apply to all devices. Use Sync Pending
                      Photos on each device for earlier local photos.
                    </small>
                  </div>
                )}
                <small>
                  Browsers keep the original PNG locally by default. Cloud
                  copies use full-resolution JPEG. Local backup options apply
                  only to this browser. Unsynced files stay here until uploaded.
                </small>
              </>
            )}
            {title === 'Kiosk' && (
              <div onClick={(e) => e.preventDefault()}>
                <Fullscreen />
              </div>
            )}
          </section>
        ))}
      </fieldset>
    </form>
  )
}
