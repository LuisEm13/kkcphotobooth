import { useEffect, useState, useRef } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { ArrowRight, Camera, Check, FlipHorizontal } from 'lucide-react'
import { useBooth } from '../context'
import { Head, Mini, position, useURL } from '../components/UI'
import { useCamera, CameraControls, capture } from '../components/Camera'
import {
  filters,
  missing,
  frameGroups,
  frameDetails,
  preferredFrame,
} from '../lib/model'
import { decode, paint } from '../lib/image'
import { tone, shutter, unlock, music } from '../lib/audio'
import { remove } from '../lib/store'
export function Booth() {
  const { draft: d, s, change, enabled, report } = useBooth(),
    nav = useNavigate()
  if (!d) return <Navigate to="/" replace />
  if (d.stage === 'preview') return <Navigate to="/preview" replace />
  // Keep captured sessions intact, but resolve a stale selection before shooting.
  const f =
    d.stage === 'frame' || !d.shots.some(Boolean)
      ? preferredFrame({ frame: d.frame.id, layout: d.frame.layout }, enabled)
      : d.frame
  function go(stage, extra = {}) {
    change({ ...d, frame: f, stage, ...extra })
    if (stage === 'preview') nav('/preview', { replace: true })
  }
  function back(filter = d.filter) {
    if (d.editing)
      return go('preview', { ...d.editing, editing: null, retake: null })
    if (d.stage === 'camera' && !f.raw && s.allowFilters) return go('filter')
    if (d.stage !== 'frame' && enabled.length > 1 && s.change)
      return go('frame', { filter })
    if (
      d.shots.some(Boolean) &&
      !confirm('End this session and discard the unfinished shots?')
    )
      return
    change(null)
    remove(d.id, 'drafts').catch(report)
    nav('/', { replace: true })
  }
  const next = (filter = d.filter) =>
    go(missing(f, d.shots).length ? 'camera' : 'preview', {
      editing: null,
      filter,
    })
  if (d.stage === 'frame' && enabled.length > 1 && s.change)
    return (
      <main className="guest">
        <Head back={back} />
        <h2>Choose your photo</h2>
        <div className="choose">
          <div className="frame-groups">
            {frameGroups(enabled).map(([title, frames]) => (
              <section key={title} aria-label={title}>
                {!frames[0]?.raw && <h3>{title}</h3>}
                <div className="choices">
                  {frames.map((frame) => (
                    <button
                      key={frame.id}
                      aria-pressed={f.id === frame.id}
                      className={
                        'tile ' +
                        (frame.raw ? 'raw-tile ' : '') +
                        (f.id === frame.id ? 'chosen' : '')
                      }
                      onClick={() =>
                        go('frame', {
                          frame,
                          filter: frame.raw
                            ? 'Original'
                            : d.frame.raw
                              ? s.filter
                              : d.filter,
                        })
                      }
                    >
                      <div className="example">
                        <Mini frame={frame} />
                      </div>
                      <div className="tile-info">
                        <strong>{frame.name}</strong>
                        <small>{frameDetails(frame)}</small>
                      </div>
                      {f.id === frame.id && <Check className="tick" />}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
          <aside className="stack items-center">
            <div className="largeExample">
              <Mini frame={f} />
            </div>
            <h3>{f.name}</h3>
            <small className="selection-detail">
              {frameDetails(f)}{' '}
              {!f.raw && (
                <>
                  · {f.width} × {f.height}
                </>
              )}
            </small>
            <button
              className="primary"
              onClick={() =>
                !f.raw && s.allowFilters && !d.editing ? go('filter') : next()
              }
            >
              Continue <ArrowRight />
            </button>
          </aside>
        </div>
      </main>
    )
  return <Studio back={back} next={next} go={go} frame={f} />
}
function Studio({ back, next, go, frame: f }) {
  const { s, draft, change, report } = useBooth(),
    cam = useCamera(
      s.device,
      s.resolution,
      draft.cameraChoice,
      s.cameraAspect,
      s.cameraOrientation,
    ),
    d = { ...draft, frame: f }
  const choosing = !f.raw && d.stage === 'filter',
    indices = d.retake != null ? [d.retake] : missing(f, d.shots),
    nextIndex = indices[0] ?? 0
  const [busy, setBusy] = useState(false),
    [count, setCount] = useState(0),
    [hold, setHold] = useState(null),
    [flash, setFlash] = useState(false),
    [mirroring, setMirroring] = useState({
      user: !f.raw && s.mirror,
      environment: false,
    })
  const mirror = mirroring[cam.facing] ?? mirroring.user
  const run = useRef(0),
    locked = useRef(false),
    writing = useRef(false),
    video = cam.video
  // Trying filters is local to Studio. Commit the choice with navigation,
  // without cloning the full draft and PNG to IndexedDB on each tap.
  const [selected, selectFilter] = useState(d.filter)
  const filter = choosing ? selected : d.filter
  const active = hold?.index ?? nextIndex
  const multi = f.slots.length > 1
  const framed = !f.raw && (choosing || !multi)
  const p = f.slots[active]
  const ratio = f.raw
    ? cam.video.current?.videoWidth / cam.video.current?.videoHeight || 4 / 3
    : framed
      ? f.width / f.height
      : p.w / p.h
  const frameURL = useURL(framed ? f.file : null)
  const heldURL = useURL(hold?.shot)
  const waiting = !cam.stream && !heldURL
  const photoStyle = {
    filter: f.raw ? 'none' : filters[filter],
    transform: mirror ? 'scaleX(-1)' : 'none',
    objectFit: f.raw ? 'contain' : 'cover',
  }
  useEffect(() => {
    const cancel = () => {
      run.current++
      if (!writing.current) {
        locked.current = false
        setBusy(false)
      }
      setCount(0)
      setHold(null)
      setFlash(false)
    }
    if (!cam.stream) cancel()
    const hide = () => {
      if (document.hidden) cancel()
    }
    const warn = (e) => {
      if (locked.current) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', warn)
    window.addEventListener('pagehide', cancel)
    document.addEventListener('visibilitychange', hide)
    const generation = run
    return () => {
      generation.current++
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('pagehide', cancel)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [cam.stream])
  async function start() {
    if (!cam.stream || locked.current || document.hidden) return
    unlock()
    locked.current = true
    setBusy(true)
    const id = ++run.current,
      shots = d.shots.slice(),
      mirrors = [...(d.mirrors || [])]
    const wait = (ms) => new Promise((r) => setTimeout(r, Math.max(ms, 0)))
    const interrupted = () => run.current !== id || document.hidden
    try {
      for (const i of indices) {
        const end = performance.now() + s.countdown * 1000
        let last = 0
        while (!interrupted()) {
          const remaining = end - performance.now()
          if (remaining <= 0) break
          const n = Math.ceil(remaining / 1000)
          if (n !== last) {
            last = n
            setCount(n)
            if (s.beep) tone(s.volume, n === 1 ? 980 : 680)
          }
          await wait(remaining - (n - 1) * 1000)
        }
        if (interrupted()) return
        if (performance.now() - end > 1250)
          throw Error('Countdown paused. Tap Take Photo when ready.')
        setCount(0)
        // Once the pixels have been copied, always commit them even if the
        // tab is hidden or the camera disconnects during PNG encoding.
        writing.current = true
        const shot = await capture(video.current, false, () => {
          if (s.shutter) shutter(s.volume)
          if (s.flash) setFlash(true)
        })
        shots[i] = shot
        mirrors[i] = !f.raw && mirror
        await change(
          {
            ...d,
            shots: [...shots],
            mirrors: [...mirrors],
            retake: null,
            editing: null,
          },
          { requireStorage: true },
        )
        if (interrupted()) return
        writing.current = false
        setHold({ shot, index: i })
        await wait(120)
        if (interrupted()) return
        setFlash(false)
        await wait(
          i === indices.at(-1) ? 260 : Math.max(50, s.delay * 1000 - 120),
        )
        if (interrupted()) return
        setHold(null)
      }
      go('preview', { shots, mirrors, retake: null, editing: null })
    } catch (e) {
      report(e)
    } finally {
      if (run.current === id || writing.current) {
        writing.current = false
        locked.current = false
        setBusy(false)
        setFlash(false)
        setCount(0)
        setHold(null)
      }
    }
  }
  useEffect(() => {
    if (s.music && !busy) return music(s.volume)
  }, [s.music, s.volume, busy])
  const message = hold
    ? 'Looking Good!'
    : count === 1
      ? 'Smile!'
      : count
        ? active > 0
          ? 'Change Your Pose!'
          : 'Strike a Pose!'
        : indices.length === 1 && multi
          ? 'One More!'
          : 'Get Ready!'
  return (
    <main
      className={choosing ? 'guest studio choosing-filter' : 'guest studio'}
    >
      <Head back={() => back(filter)} disabled={busy} />
      <h2>{choosing ? 'Choose a filter' : message}</h2>
      {!choosing && (
        <p>
          Photo {Math.min(active + 1, f.slots.length)} of {f.slots.length} ·{' '}
          {f.name}
        </p>
      )}
      <div className="viewfinder">
        <div
          className={multi ? 'feed multi' : 'feed'}
          style={{
            aspectRatio: ratio,
            backgroundColor: framed ? f.color || '#fff' : undefined,
            width: choosing
              ? 'min(100%, calc(var(--preview-height) * ' + ratio + '))'
              : 'min(' + (multi ? 65 : 90) + 'vw, ' + ratio * 54 + 'dvh)',
          }}
        >
          {/* Keep the same video node mounted across filter, mirror and stage changes. */}
          <div
            className={waiting ? 'live-slot slot' : 'live-slot'}
            style={framed ? position(p, f) : undefined}
          >
            <video
              ref={video}
              muted
              playsInline
              style={{
                ...photoStyle,
                visibility: cam.stream ? 'visible' : 'hidden',
              }}
            />
            {heldURL && <img alt="" src={heldURL} style={photoStyle} />}
            {waiting && <Camera aria-hidden />}
          </div>
          {framed &&
            multi &&
            f.slots.map(
              (slot, i) =>
                i !== active && (
                  <OtherSlot
                    key={i}
                    slot={slot}
                    frame={f}
                    shot={d.shots[i]}
                    filter={filter}
                    mirror={d.mirrors?.[i]}
                  />
                ),
            )}
          {framed && frameURL && (
            <img
              className="frame-art"
              alt=""
              src={frameURL}
              onError={() => report(Error('Could not load the frame artwork.'))}
            />
          )}
          {framed && f.brand && (
            <div
              className="imprint"
              style={{
                color: f.color?.startsWith('#f') ? '#933123' : '#ffeabc',
              }}
            >
              ✦ {s.event} ✦
            </div>
          )}
          {count > 0 && (
            <b className="count" key={count}>
              {count}
            </b>
          )}
        </div>
        {multi && !choosing && (
          <CaptureStrip
            frame={f}
            shots={d.shots}
            mirrors={d.mirrors}
            filter={filter}
            video={video}
            stream={cam.stream}
            active={active}
            mirror={mirror}
            hold={hold}
          />
        )}
      </div>
      {flash && <div className="flash" />}
      {choosing && (
        <div className="filterbar" role="group" aria-label="Photo filters">
          {Object.keys(filters).map((name) => (
            <button
              className={filter === name ? 'chosen' : ''}
              aria-pressed={filter === name}
              key={name}
              onClick={() => selectFilter(name)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <CameraControls
        cam={cam}
        disabled={busy}
        onSwitch={(cameraChoice) => {
          if (!locked.current) change({ ...d, filter, cameraChoice })
        }}
      />
      <div className="row justify-center mt-4">
        <button
          title="Mirror camera"
          aria-pressed={mirror}
          disabled={busy || !cam.stream}
          onClick={() => setMirroring({ ...mirroring, [cam.facing]: !mirror })}
        >
          <FlipHorizontal /> {f.raw ? 'Mirror preview' : 'Mirror'}{' '}
          {mirror ? 'on' : 'off'}
        </button>
        {choosing ? (
          <button className="primary" onClick={() => next(filter)}>
            Continue <ArrowRight />
          </button>
        ) : (
          <button
            className="primary"
            disabled={busy || (!cam.stream && !!indices.length)}
            onClick={indices.length ? start : () => next()}
          >
            <Camera />{' '}
            {busy
              ? 'Capturing…'
              : !indices.length
                ? 'Review photos'
                : 'Take Photo' + (indices.length > 1 ? 's' : '')}
          </button>
        )}
      </div>
    </main>
  )
}

function OtherSlot({ slot, frame, shot, filter, mirror }) {
  const url = useURL(shot)
  return (
    <div className="slot" style={position(slot, frame)}>
      {url ? (
        <img
          src={url}
          alt=""
          className="w-full h-full object-cover"
          style={{
            filter: filters[filter],
            transform: mirror ? 'scaleX(-1)' : 'none',
          }}
        />
      ) : (
        <Camera aria-hidden />
      )}
    </div>
  )
}

// Only multi-shot capture needs the small progress strip beside the live feed.
// Follow delivered video frames instead of polling the screen refresh rate.
function CaptureStrip({
  frame,
  shots,
  mirrors,
  filter,
  video,
  stream,
  active,
  mirror,
  hold,
}) {
  const canvas = useRef(null)
  const { s, report } = useBooth()
  useEffect(() => {
    const camera = video.current
    if (!camera || !stream) return
    let stopped = false,
      callback,
      timer
    async function setup() {
      const [photos, overlay, still] = await Promise.all([
        Promise.all(shots.map(decode)),
        decode(frame.file),
        decode(hold?.shot),
      ])
      function render() {
        if (stopped || !canvas.current) return
        if (!document.hidden && (still || camera.readyState >= 2))
          paint(
            canvas.current,
            frame,
            photos,
            overlay,
            filter,
            s.event,
            still || camera,
            active,
            mirror,
            mirrors,
          )
        if (still) return
        if (camera.requestVideoFrameCallback)
          callback = camera.requestVideoFrameCallback(render)
        else timer = setTimeout(render, 66)
      }
      render()
    }
    setup().catch(report)
    return () => {
      stopped = true
      if (callback != null) camera.cancelVideoFrameCallback(callback)
      clearTimeout(timer)
    }
  }, [
    video,
    stream,
    frame,
    shots,
    mirrors,
    filter,
    s.event,
    active,
    mirror,
    hold,
    report,
  ])
  // The two print sizes share an exact 1:3 downscale at 600px.
  const scale = 600 / Math.max(frame.width, frame.height)
  return (
    <canvas
      className="strip"
      ref={canvas}
      width={Math.max(1, Math.round(frame.width * scale))}
      height={Math.max(1, Math.round(frame.height * scale))}
    />
  )
}
