import { useEffect, useState, useRef } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { ArrowRight, Camera, Check, FlipHorizontal } from 'lucide-react'
import { useBooth } from '../context'
import { Head, Mini } from '../components/UI'
import { useCamera, CameraControls, capture } from '../components/Camera'
import {
  filters,
  missing,
  slot,
  frameGroups,
  frameDetails,
  preferredFrame,
} from '../lib/model'
import { decode, paint, drawPhoto } from '../lib/image'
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
  function back() {
    if (d.editing)
      return go('preview', { ...d.editing, editing: null, retake: null })
    if (d.stage === 'camera' && !f.raw && s.allowFilters) return go('filter')
    if (d.stage !== 'frame' && enabled.length > 1 && s.change)
      return go('frame')
    if (
      d.shots.some(Boolean) &&
      !confirm('End this session and discard the unfinished shots?')
    )
      return
    change(null)
    remove(d.id, 'drafts').catch(report)
    nav('/', { replace: true })
  }
  const next = () =>
    go(missing(f, d.shots).length ? 'camera' : 'preview', { editing: null })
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
    cam = useCamera(s.device, s.resolution, draft.cameraChoice),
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
  const main = useRef(),
    mini = useRef(),
    run = useRef(0),
    locked = useRef(false),
    samples = useRef({}),
    video = cam.video
  const active = hold?.index ?? nextIndex,
    multi = f.slots.length > 1,
    p = f.slots[active],
    ratio = f.raw
      ? cam.video.current?.videoWidth / cam.video.current?.videoHeight || 4 / 3
      : multi
        ? p.w / p.h
        : f.width / f.height
  useEffect(() => {
    let stop = false,
      raf,
      last = 0
    async function setup() {
      const overlay = await decode(f.file),
        photos = f.raw ? [] : await Promise.all(d.shots.map(decode)),
        still = await decode(hold?.shot)
      function render(time) {
        if (stop || !main.current) return
        raf = requestAnimationFrame(render)
        if (time - last < 33) return
        last = time
        const v = still || video.current
        if (!v || (!still && v.readyState < 2)) return
        const flip = mirror
        if (f.raw) {
          const c = main.current
          const ctx = c.getContext('2d')
          ctx.save()
          if (flip) {
            ctx.translate(c.width, 0)
            ctx.scale(-1, 1)
          }
          ctx.drawImage(v, 0, 0, c.width, c.height)
          ctx.restore()
          return
        }
        if (multi) {
          const c = main.current
          drawPhoto(
            c.getContext('2d'),
            v,
            slot(0, 0, c.width, c.height),
            d.filter,
            flip,
          )
          if (mini.current)
            paint(
              mini.current,
              f,
              photos,
              overlay,
              d.filter,
              s.event,
              v,
              active,
              flip,
              d.mirrors,
            )
        } else
          paint(
            main.current,
            f,
            photos,
            overlay,
            d.filter,
            s.event,
            v,
            active,
            flip,
            d.mirrors,
          )
        if (choosing)
          for (const [filter, c] of Object.entries(samples.current))
            if (c)
              drawPhoto(
                c.getContext('2d'),
                v,
                slot(0, 0, c.width, c.height),
                filter,
                flip,
              )
      }
      if (!stop) raf = requestAnimationFrame(render)
    }
    setup().catch(report)
    return () => {
      stop = true
      cancelAnimationFrame(raf)
    }
  }, [
    f,
    d.shots,
    d.mirrors,
    d.filter,
    active,
    mirror,
    hold,
    s.event,
    choosing,
    video,
    multi,
    report,
  ])
  useEffect(() => {
    const cancel = () => {
      run.current++
      locked.current = false
      setBusy(false)
      setCount(0)
      setHold(null)
      setFlash(false)
    }
    if (!cam.stream) cancel()
    const hide = () => {
      if (document.hidden) cancel()
    }
    document.addEventListener('visibilitychange', hide)
    const generation = run
    return () => {
      generation.current++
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
    try {
      for (const i of indices) {
        const end = performance.now() + s.countdown * 1000
        for (let n = s.countdown; n > 0; n--) {
          if (run.current !== id) return
          setCount(n)
          if (s.beep) tone(s.volume, n === 1 ? 980 : 680)
          await wait(end - performance.now() - (n - 1) * 1000)
        }
        if (run.current !== id) return
        setCount(0)
        if (s.shutter) shutter(s.volume)
        if (s.flash) setFlash(true)
        const shot = await capture(video.current)
        if (run.current !== id) return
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
        if (run.current !== id) return
        setHold({ shot, index: i })
        await wait(130)
        if (run.current !== id) return
        setFlash(false)
        await wait(
          i === indices.at(-1) ? 600 : Math.max(50, s.delay * 1000 - 130),
        )
        if (run.current !== id) return
        setHold(null)
      }
      go('preview', { shots, mirrors, retake: null, editing: null })
    } catch (e) {
      report(e)
    } finally {
      if (run.current === id) {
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
    <main className="guest studio">
      <Head back={back} disabled={busy} />
      <h2>{choosing ? 'Choose a filter' : message}</h2>
      {!choosing && (
        <p>
          Photo {Math.min(active + 1, f.slots.length)} of {f.slots.length} ·{' '}
          {f.name}
        </p>
      )}
      <video ref={video} muted playsInline className="source" />
      <div className="viewfinder">
        <div
          className="feed"
          style={{
            aspectRatio: ratio,
            width:
              'min(' +
              (multi && !choosing ? 65 : 90) +
              'vw, ' +
              ratio * (choosing ? 39 : 54) +
              'dvh)',
          }}
        >
          <canvas
            ref={main}
            style={{ visibility: cam.stream ? 'visible' : 'hidden' }}
            width={Math.round(1360 * Math.min(1, ratio))}
            height={Math.round(1360 * Math.min(1, 1 / ratio))}
          />
          {count > 0 && (
            <b className="count" key={count}>
              {count}
            </b>
          )}
          {!cam.stream && <Camera className="waiting" />}
        </div>
        {multi && !choosing && (
          <canvas
            className="strip"
            ref={mini}
            width={Math.max(
              1,
              Math.round(640 * Math.min(1, f.width / f.height)),
            )}
            height={Math.max(
              1,
              Math.round(640 * Math.min(1, f.height / f.width)),
            )}
          />
        )}
      </div>
      {flash && <div className="flash" />}
      {choosing && (
        <div className="filterbar">
          {Object.keys(filters).map((name) => (
            <button
              className={d.filter === name ? 'chosen' : ''}
              key={name}
              onClick={() => change({ ...d, filter: name })}
            >
              <canvas
                ref={(el) => (samples.current[name] = el)}
                width="136"
                height="88"
              />
              {name}
            </button>
          ))}
        </div>
      )}
      <CameraControls
        cam={cam}
        disabled={busy}
        onSwitch={(cameraChoice) => {
          if (!locked.current) change({ ...d, cameraChoice })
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
          <button className="primary" onClick={next}>
            Continue <ArrowRight />
          </button>
        ) : (
          <button
            className="primary"
            disabled={!cam.stream || busy}
            onClick={start}
          >
            <Camera />{' '}
            {busy
              ? 'Capturing…'
              : 'Take Photo' + (indices.length > 1 ? 's' : '')}
          </button>
        )}
      </div>
    </main>
  )
}
