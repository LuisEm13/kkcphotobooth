import { useState, useRef, useEffect } from 'react'
import { RefreshCw, SwitchCamera } from 'lucide-react'
import { canvas, encode } from '../lib/image'
import { Field } from './UI'
export function useCamera(device, resolution) {
  const [id, setId] = useState(device),
    [attempt, retry] = useState(0),
    [devices, setDevices] = useState([]),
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
    async function enumerate() {
      const list = (await media.enumerateDevices()).filter(
        (x) => x.kind === 'videoinput',
      )
      if (!cancelled) {
        setDevices(list)
        if (
          !current &&
          list.length &&
          list[0].deviceId &&
          id &&
          !list.some((x) => x.deviceId === id)
        )
          setId('')
      }
    }
    async function connect() {
      setError('')
      setStream(null)
      try {
        if (!media?.getUserMedia)
          throw Error(
            'Camera access requires HTTPS or localhost and a supported browser.',
          )
        current = await media.getUserMedia({
          audio: false,
          video: {
            resizeMode: { ideal: 'none' },
            width: { ideal: Math.round((resolution * 16) / 9) },
            height: { ideal: resolution },
            ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }),
          },
        })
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
        if (!cancelled) {
          setStream(current)
          await enumerate()
        }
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
              'Selected camera unavailable. Choose another camera.',
            NotReadableError:
              'Camera busy or disconnected. Close other camera apps.',
          }[e.name] ||
            e.message ||
            'Camera initialization failed.',
        )
        if (e.name === 'NotReadableError' || e.name === 'NotFoundError')
          reconnect()
        if (media) enumerate().catch(() => {})
      }
    }
    const changed = () => {
      enumerate().catch(() => {})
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
  }, [id, resolution, attempt])
  return {
    id,
    setId,
    video,
    stream,
    devices,
    error,
    retry: () => retry((i) => i + 1),
  }
}
export function CameraControls({ cam, disabled, onSelect }) {
  const { stream, id, setId, video, devices, retry, error } = cam
  const set = (v) => {
    setId(v)
    onSelect?.(v)
  }
  return (
    <div className="row justify-center">
      {error ? (
        <>
          <span role="alert">{error}</span>
          <button onClick={retry}>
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
      {devices.length > 0 && (
        <select
          aria-label="Camera"
          value={id}
          disabled={disabled}
          onChange={(e) => set(e.target.value)}
        >
          <option value="">Automatic camera</option>
          {devices.map((d, i) => (
            <option key={d.deviceId || i} value={d.deviceId}>
              {d.label || 'Camera ' + (i + 1)}
            </option>
          ))}
        </select>
      )}
      {devices.length > 1 && (
        <button
          title="Switch camera"
          disabled={disabled}
          onClick={() =>
            set(
              devices[
                (devices.findIndex(
                  (d) =>
                    d.deviceId ===
                    (id || stream?.getVideoTracks()[0]?.getSettings().deviceId),
                ) +
                  1) %
                  devices.length
              ].deviceId,
            )
          }
        >
          <SwitchCamera />
        </button>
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
export function TestCamera({ s, select, onPhoto }) {
  const cam = useCamera(s.device, s.resolution)
  return (
    <div className="stack">
      <video
        ref={cam.video}
        muted
        playsInline
        className="testvideo"
        style={{ transform: s.mirror ? 'scaleX(-1)' : '' }}
      />
      <CameraControls cam={cam} onSelect={select} />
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
export function Resolution({ s, set }) {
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
