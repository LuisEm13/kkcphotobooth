import { useState, useRef, useEffect } from 'react'
import { RefreshCw } from 'lucide-react'
import { canvas, encode } from '../lib/image'
import { Field } from './UI'
export function useCamera(device, resolution) {
  const [attempt, retry] = useState(0),
    [stream, setStream] = useState(null),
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
      try {
        if (!media?.getUserMedia)
          throw Error(
            'Camera access requires HTTPS or localhost and a supported browser.',
          )
        const open = (id) =>
          media.getUserMedia({
            audio: false,
            video: {
              resizeMode: { ideal: 'none' },
              width: { ideal: Math.round((resolution * 16) / 9) },
              height: { ideal: resolution },
              ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }),
            },
          })
        try {
          current = await open(device)
        } catch (e) {
          // A missing camera should only change this stream, never the saved preference.
          if (
            cancelled ||
            !device ||
            !['NotFoundError', 'OverconstrainedError'].includes(e.name)
          )
            throw e
          current = await open('')
        }
        if (cancelled) {
          current.getTracks().forEach((t) => t.stop())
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
  }, [device, resolution, attempt])
  const activeId = stream?.getVideoTracks()[0]?.getSettings().deviceId
  return {
    video,
    stream,
    fallback: device && activeId && device !== activeId,
    error,
    retry: () => retry((i) => i + 1),
  }
}
export function CameraControls({ cam }) {
  const { stream, video, retry, error, fallback } = cam
  return (
    <div className="row justify-center">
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
        style={{ transform: s.mirror ? 'scaleX(-1)' : '' }}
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
export function CameraSettings({ s, set }) {
  const [testing, setTesting] = useState(false)
  const [devices, setDevices] = useState([])
  const [revision, refresh] = useState(0)
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media?.enumerateDevices) return
    let cancelled = false
    media
      .enumerateDevices()
      .then((list) => {
        if (!cancelled)
          setDevices(list.filter((d) => d.kind === 'videoinput' && d.deviceId))
      })
      .catch(() => {
        if (!cancelled) setDevices([])
      })
    return () => {
      cancelled = true
    }
  }, [revision])
  useEffect(() => {
    const media = navigator.mediaDevices
    const update = () => refresh((n) => n + 1)
    media?.addEventListener('devicechange', update)
    return () => media?.removeEventListener('devicechange', update)
  }, [])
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
