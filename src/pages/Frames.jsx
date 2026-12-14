import { useEffect, useState, useRef } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  Copy,
  Star,
  Undo2,
  Redo2,
  Trash2,
  Upload,
  Plus,
  Save,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import { Field, Mini, position, useURL } from '../components/UI'
import { TestCamera, capture } from '../components/Camera'
import { useBooth } from '../context'
import { slot, scaleFrame, papers, validSize } from '../lib/model'
import { get, put, remove, getDrafts } from '../lib/store'
import { compose, decode, inspect, thumb, encode } from '../lib/image'
export function Frames() {
  const { frames, s, save, report, preferred } = useBooth(),
    nav = useNavigate()
  const [unsaved, setUnsaved] = useState([])
  useEffect(() => {
    getDrafts().then(setUnsaved).catch(report)
  }, [report])
  const [search, filter] = useState(''),
    [sort, order] = useState('Default first'),
    [loading, load] = useState(false)
  async function open(file) {
    if (!file) return
    load(true)
    try {
      const { width, height, slots, transparent } = await inspect(file)
      const frame = {
        id: crypto.randomUUID(),
        version: crypto.randomUUID(),
        layout: 'Custom',
        width,
        height,
        file,
        transparent,
        name: file.name.replace(/\.png$/i, '').slice(0, 80) || 'My frame',
        slots: slots.length
          ? slots
          : [slot(0.1 * width, 0.1 * height, 0.8 * width, 0.8 * height)],
        active: true,
      }
      await put('editor-' + frame.id, frame)
      nav('/frames/editor/' + frame.id)
    } catch (e) {
      report(e)
    } finally {
      load(false)
    }
  }
  async function update(f, op) {
    let next = frames,
      changed = [],
      deleted = [],
      settings = s
    if (op === 'duplicate') {
      const copy = { ...f, id: crypto.randomUUID(), name: f.name + ' copy' }
      changed = [copy]
      next = [...frames, copy]
    } else if (op === 'default') settings = { ...s, frame: f.id }
    else if (op === 'delete') {
      if (
        !confirm(
          'Delete ' +
            f.name +
            ' and its frame artwork? Existing photos will be kept.',
        )
      )
        return
      if (f.id.startsWith('00000000-0000-4000-8000-00000000000')) {
        changed = [{ ...f, active: false, removed: true }]
        next = frames.map((x) => (x.id === f.id ? changed[0] : x))
      } else {
        deleted = [f.id]
        next = frames.filter((x) => x.id !== f.id)
      }
    } else {
      changed = [{ ...f, active: !f.active }]
      next = frames.map((x) => (x.id === f.id ? changed[0] : x))
    }
    if (!next.some((x) => x.active))
      throw Error('Keep at least one enabled frame.')
    if (!next.some((x) => x.active && x.id === settings.frame))
      settings = { ...s, frame: next.find((x) => x.active).id }
    await save(settings, next, changed, deleted)
  }
  const items = frames
    .filter(
      (f) => !f.removed && f.name.toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a, b) =>
      sort === 'Name'
        ? a.name.localeCompare(b.name)
        : sort === 'Photo count'
          ? a.slots.length - b.slots.length
          : Number(b.id === s.frame) - Number(a.id === s.frame),
    )
  return (
    <>
      <label
        className="drop"
        id="upload"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          open(e.dataTransfer.files[0])
        }}
      >
        <Upload />
        {loading
          ? 'Inspecting PNG…'
          : 'Drop a transparent PNG or choose a file'}
        <input
          hidden
          type="file"
          accept="image/png"
          onChange={(e) => {
            open(e.target.files[0])
            e.target.value = ''
          }}
        />
        <small>Up to 12 MB · maximum 24 megapixels</small>
      </label>
      {unsaved.map((f) => (
        <Link className="btn" key={f.id} to={'/frames/editor/' + f.id}>
          Resume frame draft · {f.name}
        </Link>
      ))}
      <div className="row">
        <Field label="Search frames" value={search} onChange={filter} />
        <Field
          label="Sort"
          value={sort}
          options={['Default first', 'Name', 'Photo count']}
          onChange={order}
        />
      </div>
      <div className="cards">
        {items.map((f) => (
          <div className="panel stack" key={f.id}>
            <div className="example">
              <Mini frame={f} />
            </div>
            <b>{f.name}</b>
            <small>
              {f.width} × {f.height} · {f.slots.length} photos ·{' '}
              {f.active ? 'Enabled' : 'Disabled'}
            </small>
            <div className="row">
              <Link className="btn" to={'/frames/editor/' + f.id}>
                Edit
              </Link>
              {['default', 'duplicate', 'toggle', 'delete'].map((op) => (
                <button
                  disabled={op === 'default' && !f.active}
                  title={op}
                  key={op}
                  onClick={() => update(f, op).catch(report)}
                >
                  {op === 'default' ? (
                    <Star fill={f.id === preferred.id ? '#f6bf4d' : 'none'} />
                  ) : op === 'duplicate' ? (
                    <Copy />
                  ) : op === 'toggle' ? (
                    f.active ? (
                      'Disable'
                    ) : (
                      'Enable'
                    )
                  ) : (
                    <Trash2 />
                  )}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
export function Editor() {
  const { frames, report } = useBooth(),
    { id } = useParams(),
    [initial, set] = useState(null)
  useEffect(() => {
    get('editor-' + id)
      .then((d) => set(d || frames.find((f) => f.id === id)))
      .catch(report)
  }, [frames, id, report])
  return initial ? (
    <Workspace initial={initial} />
  ) : (
    <Link to="/frames">Return to frames</Link>
  )
}
function Workspace({ initial }) {
  const { frames, save, s, report } = useBooth(),
    nav = useNavigate()
  const [f, set] = useState(initial),
    [idx, pick] = useState(0),
    [zoom, magnify] = useState(1),
    [snap, grid] = useState(false),
    [preview, show] = useState(null),
    [testing, test] = useState(false),
    [saving, busy] = useState(false)
  const original = frames.find((x) => x.id === f.id) || initial,
    art = useURL(f.file),
    previewURL = useURL(preview),
    undo = useRef([]),
    redo = useRef([]),
    drag = useRef(),
    board = useRef()
  const i = Math.min(idx, f.slots.length - 1),
    p = f.slots[i],
    key = 'editor-' + f.id
  useEffect(() => {
    if (saving) return
    const t = setTimeout(() => put(key, f).catch(report), 280)
    return () => clearTimeout(t)
  }, [f, key, report, saving])
  function push(value) {
    undo.current = [...undo.current.slice(-59), value]
    redo.current = []
  }
  function change(diff) {
    push(f)
    set({ ...f, ...diff })
    show(null)
  }
  function history(from, to) {
    if (from.current.length) {
      to.current.push(f)
      set(from.current.pop())
      show(null)
    }
  }
  function patch(diff) {
    change({ slots: f.slots.map((x, j) => (i === j ? { ...x, ...diff } : x)) })
  }
  function move(delta) {
    const slots = [...f.slots]
    slots.splice(i, 1)
    slots.splice(i + delta, 0, p)
    pick(i + delta)
    change({ slots })
  }
  function add(copy) {
    const slots = [
      ...f.slots,
      copy
        ? { ...p, x: p.x + 10, y: p.y + 10 }
        : slot(f.width * 0.15, f.height * 0.15, f.width * 0.45, f.height * 0.3),
    ]
    change({ slots })
    pick(slots.length - 1)
  }
  function begin(e, j) {
    e.preventDefault()
    pick(j)
    push(f)
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {
      j,
      x: e.clientX,
      y: e.clientY,
      handle: e.target.dataset.handle,
      base: f.slots[j],
    }
  }
  function pointer(e) {
    if (!drag.current) return
    const { j, x, y, handle, base: b } = drag.current,
      r = board.current.getBoundingClientRect()
    const dx = ((e.clientX - x) * f.width) / r.width,
      dy = ((e.clientY - y) * f.height) / r.height
    const round = (v) => (snap ? Math.round(v / 10) * 10 : Math.round(v))
    let next
    if (handle) {
      const a = (b.angle * Math.PI) / 180,
        cos = Math.cos(a),
        sin = Math.sin(a),
        hx = handle.includes('w') ? -1 : 1,
        hy = handle.includes('n') ? -1 : 1
      const w = Math.max(5, round(b.w + hx * (dx * cos + dy * sin))),
        h = Math.max(5, round(b.h + hy * (dy * cos - dx * sin)))
      const cx = (hx * (w - b.w)) / 2,
        cy = (hy * (h - b.h)) / 2
      next = {
        ...b,
        w,
        h,
        x: b.x + cx * cos - cy * sin + (b.w - w) / 2,
        y: b.y + cx * sin + cy * cos + (b.h - h) / 2,
      }
    } else next = { ...b, x: round(b.x + dx), y: round(b.y + dy) }
    set({ ...f, slots: f.slots.map((s, k) => (k === j ? next : s)) })
  }
  async function sample(video) {
    try {
      const source = video
        ? await capture(video, s.mirror)
        : await (await fetch('/village.webp')).blob()
      const c = await compose(
        f,
        f.slots.map(() => source),
        'Original',
        s.event,
      )
      show(await encode(c))
      test(false)
    } catch (e) {
      report(e)
    }
  }
  async function commit() {
    busy(true)
    try {
      if (
        !f.name.trim() ||
        !validSize(f.width, f.height) ||
        f.slots.some((s) => s.w <= 0 || s.h <= 0)
      )
        throw Error('Check the name, dimensions and slot sizes.')
      const thumbnail = await thumb(
        await compose(f, [], 'Original', s.event),
        true,
      )
      const updated = { ...f, thumbnail, version: crypto.randomUUID() }
      await save(
        s,
        frames.some((x) => x.id === f.id)
          ? frames.map((x) => (x.id === f.id ? updated : x))
          : [...frames, updated],
        [updated],
      )
      await remove(key)
      nav('/frames')
    } catch (e) {
      report(e)
    } finally {
      busy(false)
    }
  }
  async function detect() {
    const { slots } = await inspect(f.file)
    if (!slots.length)
      throw Error('No large transparent areas found. Position slots manually.')
    const image = await decode(f.file)
    change({
      slots: scaleFrame(
        { slots, width: image.naturalWidth, height: image.naturalHeight },
        f.width,
        f.height,
      ).slots,
    })
    pick(0)
  }
  function resize(w, h) {
    if (validSize(w, h)) change({ ...scaleFrame(f, w, h), layout: 'Custom' })
    else report(Error('Use 100–8192 px per side and at most 24 megapixels.'))
  }
  return (
    <>
      <div className="row">
        <Link to="/frames">← Frames</Link>
        <Field
          label="Frame name"
          maxLength={95}
          value={f.name}
          onChange={(name) => change({ name })}
        />
        <button disabled={saving} className="primary" onClick={commit}>
          <Save /> Save frame
        </button>
      </div>
      {f.transparent === false && (
        <strong className="danger">
          This PNG has no transparency. Opaque artwork will cover your photos.
        </strong>
      )}
      <div className="row">
        <button
          title="Undo"
          disabled={!undo.current.length}
          onClick={() => history(undo, redo)}
        >
          <Undo2 />
        </button>
        <button
          title="Redo"
          disabled={!redo.current.length}
          onClick={() => history(redo, undo)}
        >
          <Redo2 />
        </button>
        <button onClick={() => magnify(Math.max(0.5, zoom - 0.25))}>−</button>
        {zoom * 100}%
        <button onClick={() => magnify(Math.min(4, zoom + 0.25))}>+</button>
        <label>
          <input type="checkbox" checked={snap} onChange={() => grid(!snap)} />
          Snap 10 px
        </label>
        <button onClick={() => (preview ? show(null) : sample())}>
          {preview ? 'Edit slots' : 'Sample preview'}
        </button>
        <button onClick={() => test(!testing)}>
          {testing ? 'Stop camera' : 'Camera preview'}
        </button>
      </div>
      {testing && <TestCamera s={s} onPhoto={sample} />}
      <div className="editor">
        <div className="viewport">
          <div
            ref={board}
            className="board"
            style={{
              width: zoom * 100 + '%',
              maxWidth: (zoom * 65 * f.width) / f.height + 'vh',
              aspectRatio: f.width / f.height,
              backgroundColor: f.color || 'white',
            }}
          >
            {preview ? (
              <img className="art" src={previewURL} alt="Composed preview" />
            ) : (
              <>
                {art && (
                  <img className="art" src={art} alt="Transparent frame" />
                )}
                <div className="guide" />
                {f.slots.map((x, j) => (
                  <div
                    key={j}
                    className={'area ' + (i === j ? 'selected' : '')}
                    style={position(x, f)}
                    onPointerDown={(e) => begin(e, j)}
                    onPointerMove={pointer}
                    onLostPointerCapture={() => (drag.current = null)}
                  >
                    <b>{j + 1}</b>
                    {i === j &&
                      ['nw', 'ne', 'sw', 'se'].map((h) => (
                        <i key={h} className={h} data-handle={h} />
                      ))}
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
        <section className="panel stack">
          <h3>Photo slots</h3>
          <div className="row">
            {f.slots.map((_, j) => (
              <button
                key={j}
                className={i === j ? 'primary' : ''}
                onClick={() => pick(j)}
              >
                {j + 1}
              </button>
            ))}
            <button disabled={f.slots.length >= 16} onClick={() => add(false)}>
              <Plus /> Add
            </button>
          </div>
          <small>Slot numbers are the capture sequence.</small>
          <div className="row">
            <button disabled={!i} title="Earlier" onClick={() => move(-1)}>
              <ArrowUp />
            </button>
            <button
              title="Later"
              disabled={i === f.slots.length - 1}
              onClick={() => move(1)}
            >
              <ArrowDown />
            </button>
            <button
              title="Duplicate slot"
              disabled={f.slots.length >= 16}
              onClick={() => add(true)}
            >
              <Copy />
            </button>
            <button
              disabled={f.slots.length < 2}
              title="Delete slot"
              onClick={() => {
                change({ slots: f.slots.filter((_, j) => i !== j) })
                pick(0)
              }}
            >
              <Trash2 />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {Object.entries({
              x: 'X',
              y: 'Y',
              w: 'Width',
              h: 'Height',
              angle: 'Rotation °',
              radius: 'Corner radius',
            }).map(([k, label]) => (
              <Field
                key={k}
                label={label}
                type="number"
                value={Math.round(p[k] * 100) / 100}
                onChange={(n) =>
                  patch({
                    [k]: Math.max(
                      k === 'w' || k === 'h' ? 1 : k === 'radius' ? 0 : -16000,
                      Math.min(16000, n),
                    ),
                  })
                }
              />
            ))}
          </div>
          <Field
            label="Set aspect ratio"
            value=""
            options={[['', 'Free'], '1:1', '2:3', '3:2', '4:3', '16:9']}
            onChange={(v) => {
              if (v) {
                const [w, h] = v.split(':')
                patch({ h: (p.w * h) / w })
              }
            }}
          />
          {f.file && (
            <button onClick={() => detect().catch(report)}>
              Detect transparent slots
            </button>
          )}
          <button
            onClick={() => {
              change(original)
              pick(0)
            }}
          >
            Reset layout
          </button>
          <h3>Output</h3>
          <Field
            label="Print size"
            options={[['', 'Custom'], ...Object.keys(papers)]}
            value={
              Object.keys(papers).find(
                (k) => papers[k].join() === [f.width, f.height].join(),
              ) || ''
            }
            onChange={(v) => {
              if (v) change({ ...scaleFrame(f, ...papers[v]), layout: v })
            }}
          />
          <div className="grid grid-cols-2 gap-3">
            {['width', 'height'].map((k) => (
              <label key={k + f[k]}>
                Output {k}
                <input
                  type="number"
                  defaultValue={f[k]}
                  onBlur={(e) => {
                    const n = +e.target.value
                    if (n !== f[k])
                      resize(
                        k === 'width' ? n : f.width,
                        k === 'height' ? n : f.height,
                      )
                  }}
                />
              </label>
            ))}
          </div>
          <label>
            <input
              type="checkbox"
              checked={!!f.brand}
              onChange={() => change({ brand: !f.brand })}
            />{' '}
            Event caption
          </label>
          <button
            onClick={async () => {
              await remove(key)
              nav('/frames')
            }}
          >
            Discard draft
          </button>
        </section>
      </div>
    </>
  )
}
