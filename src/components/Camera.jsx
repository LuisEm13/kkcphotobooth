import { useState, useRef, useEffect, useSyncExternalStore } from 'react'
import { RefreshCw, SwitchCamera } from 'lucide-react'
import { canvas, encode } from '../lib/image'
import { Field } from './UI'

function lens(label = '') {
  if (/\b(back|rear|environment)\b/i.test(label)) return 'environment'
  if (/\b(front|user|facetime)\b/i.test(label)) return 'user'
}

function facingOf(track) {
  return track?.getSettings().facingMode || lens(track?.label)
}

const mobileView = matchMedia('(max-width: 1024px), (any-pointer: coarse)')
function watchMobileView(update) {
  mobileView.addEventListener('change', update)
  return () => mobileView.removeEventListener('change', update)
}
function isMobileView() {
  return (
    navigator.maxTouchPoints > 0 ||
    mobileView.matches ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  )
}

// A browser may ignore facingMode or only expose camera IDs. Never accept
// the previous stream as a successful flip.
async function openLens(open, choice, cancelled) {
  const { facing, alternateId, previousId } = choice
  const constraints = [{ facingMode: { exact: facing } }]
  if (alternateId) constraints.push({ deviceId: { exact: alternateId } })
  for (const constraint of constraints) {
    if (cancelled()) return
    try {
      const stream = await open(constraint)
      const track = stream.getVideoTracks()[0]
      const actual = facingOf(track)
      if (
        actual
          ? actual === facing
          : !previousId || track.getSettings().deviceId !== previousId
      )
        return stream
      stream.getTracks().forEach((t) => t.stop())
    } catch (error) {
      if (
        ![
          'OverconstrainedError',
          'NotFoundError',
          'NotReadableError',
          'AbortError',
        ].includes(error.name)
      )
        throw error
    }
  }
}

export function useCamera(device, resolution, choice) {
  const [attempt, retry] = useState(0),
    [stream, setStream] = useState(null),
    [switchFailed, setSwitchFailed] = useState(false),
    [error, setError] = useState('')
  const video = useRef(null)
  useEffect(() => {
    const media = navigator.mediaDevices
    let cancelled = false,
      current,
      timer
    const reconnect = () => {
      clearTimeout(timer)
      timer = setTimeout(() => retry((i) => i + 1), 3000)
    }
    async function connect() {
      setError('')
      setStream(null)
      setSwitchFailed(false)
      try {
        if (!media?.getUserMedia)
          throw Error(
            'Camera access requires HTTPS or localhost and a supported browser.',
          )
        const open = (source) =>
          media.getUserMedia({
            audio: false,
            video: {
              resizeMode: { ideal: 'none' },
              width: { ideal: Math.round((resolution * 16) / 9) },
              height: { ideal: resolution },
              ...source,
            },
          })
        if (choice) {
          current = await openLens(open, choice, () => cancelled)
          if (!cancelled && !current) setSwitchFailed(true)
        }
        if (!current && !cancelled) {
          const id = choice?.previousId || device
          try {
            current = await open(
              id ? { deviceId: { exact: id } } : { facingMode: 'user' },
            )
          } catch (e) {
            // A missing camera should only change this stream, never the saved preference.
            if (
              cancelled ||
              !id ||
              !['NotFoundError', 'OverconstrainedError'].includes(e.name)
            )
              throw e
            current = await open({ facingMode: 'user' })
          }
        }
        if (cancelled) {
          current?.getTracks().forEach((t) => t.stop())
          return
        }
        const track = current.getVideoTracks()[0]
        track.onended = () => {
          if (!cancelled) {
            setStream(null)
            setError('Camera disconnected. Reconnecting…')
            reconnect()
          }
        }
        const v = video.current
        v.srcObject = current
        await v.play()
        if (!cancelled) setStream(current)
      } catch (e) {
        if (cancelled) return
        current?.getTracks().forEach((t) => t.stop())
        current = null
        setError(
          {
            NotAllowedError:
              'Camera permission denied. Allow camera access in browser settings, then retry.',
            NotFoundError: 'No camera detected. Connect one and retry.',
            OverconstrainedError:
              'Camera unavailable. Check the default camera in Settings.',
            NotReadableError:
              'Camera busy or disconnected. Close other camera apps.',
          }[e.name] ||
            e.message ||
            'Camera initialization failed.',
        )
        if (e.name === 'NotReadableError' || e.name === 'NotFoundError')
          reconnect()
      }
    }
    const changed = () => {
      if (!current || !current.active) reconnect()
    }
    media?.addEventListener('devicechange', changed)
    const v = video.current
    connect()
    return () => {
      cancelled = true
      clearTimeout(timer)
      media?.removeEventListener('devicechange', changed)
      current?.getTracks().forEach((t) => {
        t.onended = null
        t.stop()
      })
      if (v) v.srcObject = null
    }
  }, [device, resolution, attempt, choice])
  const track = stream?.getVideoTracks()[0]
  const activeId = track?.getSettings().deviceId
  const facing =
    facingOf(track) ||
    (switchFailed ? choice?.previousFacing : choice?.facing) ||
    'user'
  return {
    video,
    stream,
    activeId,
    facing,
    switchFailed,
    fallback: !choice && device && activeId && device !== activeId,
    error,
    retry: () => retry((i) => i + 1),
  }
}
function LensSwitch({ cam, disabled, onSwitch }) {
  // Mobile browsers can list only the active camera even when the opposite
  // lens is available by facingMode. Use the list only for ID fallback.
  const devices = useVideoInputs(cam.stream)
  const back = cam.facing !== 'environment'
  const facing = back ? 'environment' : 'user'
  const other = devices?.filter((d) => d.deviceId !== cam.activeId)
  const target =
    other?.find((d) => lens(d.label) === facing) ||
    (cam.activeId && other?.length === 1 && !lens(other[0].label)
      ? other[0]
      : null)
  return (
    <button
      type="button"
      className="lens-switch"
      title="Switch camera"
      aria-label={back ? 'Switch to back camera' : 'Switch to front camera'}
      disabled={disabled}
      onClick={() =>
        onSwitch({
          facing,
          alternateId: target?.deviceId,
          previousId: cam.activeId,
          previousFacing: cam.facing,
        })
      }
    >
      <SwitchCamera aria-hidden />
      {back ? 'Back camera' : 'Front camera'}
    </button>
  )
}

export function CameraControls({ cam, disabled, onSwitch }) {
  const { stream, video, retry, error, fallback } = cam
  const mobile = useSyncExternalStore(watchMobileView, isMobileView)
  return (
    <div className="row justify-center camera-status">
      {error ? (
        <>
          <span role="alert">{error}</span>
          <button type="button" onClick={retry}>
            <RefreshCw /> Retry
          </button>
        </>
      ) : (
        <small>
          {stream
            ? '● Connected · ' +
              video.current.videoWidth +
              ' × ' +
              video.current.videoHeight
            : 'Connecting camera…'}
        </small>
      )}
      {stream && onSwitch && mobile && (
        <LensSwitch cam={cam} disabled={disabled} onSwitch={onSwitch} />
      )}
      {stream && cam.switchFailed && (
        <small role="status">
          {cam.facing === 'environment' ? 'Front' : 'Back'} camera unavailable.
          Using the current camera.
        </small>
      )}
      {fallback && (
        <small role="status">
          Default camera unavailable. Using another camera.
        </small>
      )}
    </div>
  )
}
export async function capture(video, mirror = false) {
  if (!video?.videoWidth || video.readyState < 2 || !video.srcObject?.active)
    throw Error('Photo capture failed. Reconnect your camera and retry.')
  const c = canvas(video.videoWidth, video.videoHeight),
    ctx = c.getContext('2d')
  if (mirror) {
    ctx.translate(c.width, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(video, 0, 0)
  return encode(c, 'image/png')
}
export function TestCamera({ s, onReady, onPhoto }) {
  const cam = useCamera(s.device, s.resolution)
  return (
    <div className="stack">
      <video
        ref={cam.video}
        onLoadedMetadata={onReady}
        muted
        playsInline
        className="testvideo"
        style={{
          transform:
            s.mirror && cam.facing !== 'environment' ? 'scaleX(-1)' : '',
        }}
      />
      <CameraControls cam={cam} />
      {onPhoto && (
        <button
          disabled={!cam.stream}
          onClick={() => onPhoto(cam.video.current)}
        >
          Use camera image
        </button>
      )}
    </div>
  )
}
function useVideoInputs(refreshKey) {
  const [devices, setDevices] = useState()
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media?.enumerateDevices) return
    let cancelled = false
    async function update() {
      try {
        const list = await media.enumerateDevices()
        if (!cancelled)
          setDevices(list.filter((d) => d.kind === 'videoinput' && d.deviceId))
      } catch {
        if (!cancelled) setDevices(null)
      }
    }
    update()
    media.addEventListener('devicechange', update)
    return () => {
      cancelled = true
      media.removeEventListener('devicechange', update)
    }
  }, [refreshKey])
  return navigator.mediaDevices?.enumerateDevices ? devices : null
}
export function CameraSettings({ s, set }) {
  const [testing, setTesting] = useState(false)
  const [revision, refresh] = useState(0)
  const devices = useVideoInputs(revision) || []
  return (
    <>
      <label>
        Default camera
        <select
          value={s.device}
          onChange={(e) => set('device', e.target.value)}
        >
          <option value="">Automatic camera</option>
          {s.device && !devices.some((d) => d.deviceId === s.device) && (
            <option value={s.device} disabled>
              Saved camera (unavailable)
            </option>
          )}
          {devices.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || 'Camera ' + (i + 1)}
            </option>
          ))}
        </select>
      </label>
      <Resolution s={s} set={(v) => set('resolution', v)} />
      <button type="button" onClick={() => setTesting(!testing)}>
        {testing ? 'Stop camera' : 'Test camera'}
      </button>
      <small style={{ gridColumn: '1 / -1' }}>
        Saved in this browser for every session. If your camera is missing,
        select Test camera and allow access.
      </small>
      {testing && (
        <div style={{ gridColumn: '1 / -1' }}>
          <TestCamera s={s} onReady={() => refresh((n) => n + 1)} />
        </div>
      )}
    </>
  )
}
function Resolution({ s, set }) {
  return (
    <Field
      label="Resolution"
      options={[
        [720, '720p'],
        [1080, '1080p'],
        [1440, '1440p'],
        [2160, '4K · highest available'],
      ]}
      value={s.resolution}
      onChange={(v) => set(+v)}
    />
  )
}
