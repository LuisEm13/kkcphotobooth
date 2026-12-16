import { useEffect, useState, useRef } from 'react'
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom'
import {
  Copy,
  Star,
  Undo2,
  Redo2,
  Trash2,
  Upload,
  Plus,
  Minus,
  Camera,
  Image as ImageIcon,
  Scan,
  RotateCcw,
  Save,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import { Field, Mini, position, useURL } from '../components/UI'
import { TestCamera, capture } from '../components/Camera'
import { useBooth } from '../context'
import { useDraft } from '../lib/useDraft'
import {
  slot,
  scaleFrame,
  papers,
  validSize,
  isDefaultLayout,
  frameDetails,
  frameGroups,
} from '../lib/model'
import {
  isBundled,
  matchesSavedFrame,
  repairGeneratedFrame,
} from '../lib/frames'
import { get, put, remove, getDrafts } from '../lib/store'
import {
  compose,
  decode,
  inspect,
  thumb,
  encode,
  frameBlob,
} from '../lib/image'
export function Frames() {
  const { frames, s, save, report, preferred } = useBooth(),
    nav = useNavigate()
  const upload = useRef()
  const [unsaved, setUnsaved] = useState([])
  useEffect(() => {
    let active = true
    const saved = new Map(frames.map((f) => [f.id, f]))
    getDrafts((draft) => matchesSavedFrame(draft, saved.get(draft.id)))
      .then((items) => {
        if (active) setUnsaved(items.filter((f) => !isDefaultLayout(f.id)))
      })
      .catch(report)
    return () => {
      active = false
    }
  }, [frames, report])
  const [search, filter] = useState(''),
    [sort, order] = useState('Preferred first'),
    [loading, load] = useState(false)
  async function open(files) {
    if (!files.length || loading) return
    const pending = []
    try {
      for (const [index, file] of files.entries()) {
        load('Inspecting PNG ' + (index + 1) + ' of ' + files.length + '…')
        try {
          const { width, height, slots, transparent } = await inspect(file)
          if (!transparent)
            throw Error(
              'Choose a transparent PNG. This image would cover the photos.',
            )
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
          pending.push(frame.id)
        } catch (error) {
          report(Error(file.name + ' · ' + error.message))
        }
      }
      const [first, ...remaining] = pending
      if (first) nav('/frames/editor/' + first, { state: { remaining } })
    } finally {
      load(false)
    }
  }
  const hidden = frames.filter(
    (f) => isBundled(f.id) && (f.removed || !f.active),
  )
  async function restoreDesigns() {
    const restored = hidden.map((f) => ({ ...f, active: true, removed: false }))
    await save(
      s,
      frames.map((f) => restored.find((item) => item.id === f.id) || f),
      restored,
    )
  }
  async function update(f, op) {
    let next = frames,
      changed = [],
      deleted = [],
      settings = s
    if (op === 'duplicate') {
      const copy = {
        ...f,
        id: crypto.randomUUID(),
        version: crypto.randomUUID(),
        name: f.name.slice(0, 90) + ' copy',
        active: true,
        file: await frameBlob(f.file),
      }
      changed = [copy]
      next = [...frames, copy]
    } else if (op === 'default') settings = { ...s, frame: f.id }
    else if (isDefaultLayout(f.id)) throw Error('Raw Photo is permanent.')
    else if (op === 'delete') {
      if (
        !confirm(
          'Delete ' +
            f.name +
            ' and its frame artwork? Existing photos will be kept.',
        )
      )
        return
      if (isBundled(f.id)) {
        // The PNG ships with the app. Persist a removal so it stays hidden after reload.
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
    await save(settings, next, changed, deleted)
    if (op === 'delete') {
      await remove('editor-' + f.id)
      setUnsaved((items) => items.filter((item) => item.id !== f.id))
    }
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
          : Number(b.id === preferred.id) - Number(a.id === preferred.id),
    )
  return (
    <>
      <div
        className="drop row justify-center"
        id="upload"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          open(Array.from(e.dataTransfer.files))
        }}
      >
        <button
          className="primary"
          disabled={!!loading}
          onClick={() => upload.current.click()}
        >
          <Upload /> {loading || 'Add Custom Frame'}
        </button>
        <input
          ref={upload}
          multiple
          hidden
          type="file"
          accept="image/png"
          onChange={(e) => {
            open(Array.from(e.target.files))
            e.target.value = ''
          }}
        />
        <small>
          Or drop transparent PNGs here · up to 12 MB and 24 megapixels each
        </small>
      </div>
      {hidden.length > 0 && (
        <button
          className="self-start"
          onClick={() => restoreDesigns().catch(report)}
        >
          Restore hidden Pascua de Navidad frames ({hidden.length})
        </button>
      )}
      {unsaved.map((f) => (
        <Link className="btn" key={f.id} to={'/frames/editor/' + f.id}>
          Resume frame draft · {f.name}
        </Link>
      ))}
      <div className="frame-filters">
        <Field
          placeholder="Find a frame"
          label="Search frames"
          value={search}
          onChange={filter}
        />
        <Field
          label="Sort"
          value={sort}
          options={['Preferred first', 'Name', 'Photo count']}
          onChange={order}
        />
      </div>
      {frameGroups(items).map(([title, group]) => (
        <section
          className={
            title === 'Custom Frames'
              ? 'stack frame-group'
              : 'stack frame-group raw-group'
          }
          key={title}
          aria-label={title}
        >
          <h3>{title}</h3>
          {!group.length && (
            <p>
              {search
                ? 'No matches.'
                : 'Add a transparent PNG or restore the Christmas frames.'}
            </p>
          )}
          <div className="cards">
            {group.map((f) => {
              const builtin = isDefaultLayout(f.id)
              const selected = f.id === preferred.id
              return (
                <article
                  className={
                    'panel stack frame-card' + (selected ? ' preferred' : '')
                  }
                  key={f.id}
                >
                  <div className="example">
                    <Mini frame={f} />
                  </div>
                  <div>
                    <b>{f.name}</b>
                    <small>
                      {frameDetails(f)}{' '}
                      {!builtin && (
                        <>
                          · {f.width} × {f.height}
                        </>
                      )}
                    </small>
                    {!f.active && <strong>Disabled</strong>}
                  </div>
                  <div className="frame-actions">
                    <button
                      disabled={!f.active}
                      title="Set as preferred"
                      aria-pressed={selected}
                      onClick={() => update(f, 'default').catch(report)}
                    >
                      <Star fill={selected ? '#f6bf4d' : 'none'} />{' '}
                      {selected ? 'Preferred' : 'Prefer'}
                    </button>
                    {!builtin && (
                      <>
                        <button
                          title="Duplicate"
                          onClick={() => update(f, 'duplicate').catch(report)}
                        >
                          <Copy />
                        </button>
                        <Link className="btn" to={'/frames/editor/' + f.id}>
                          Edit
                        </Link>
                        <button
                          onClick={() => update(f, 'toggle').catch(report)}
                        >
                          {f.active ? 'Disable' : 'Enable'}
                        </button>
                        <button
                          title="Delete"
                          className="danger"
                          onClick={() => update(f, 'delete').catch(report)}
                        >
                          <Trash2 />
                        </button>
                      </>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}
export function Editor() {
  const { frames, report } = useBooth(),
    { id } = useParams(),
    [initial, set] = useState(null)
  useEffect(() => {
    // Keep one opening snapshot per editor. A save or background refresh
    // replaces the catalog and must not make the open frame dirty again.
    if (isDefaultLayout(id) || initial?.id === id) return
    let active = true
    const saved = frames.find((f) => f.id === id)
    get('editor-' + id)
      .then((d) => {
        if (active)
          set(
            !d || matchesSavedFrame(d, saved) ? saved : repairGeneratedFrame(d),
          )
      })
      .catch(report)
    return () => {
      active = false
    }
  }, [frames, id, initial?.id, report])
  if (isDefaultLayout(id))
    return (
      <p>
        Raw Photo is permanent.{' '}
        <Link className="btn" to="/frames">
          Return to Frame Manager
        </Link>
      </p>
    )
  return initial && initial.id === id && !initial.removed ? (
    <Workspace key={id} initial={initial} />
  ) : (
    <Link to="/frames">Return to frames</Link>
  )
}
function Workspace({ initial }) {
  const { frames, save, s, report } = useBooth(),
    nav = useNavigate(),
    { state } = useLocation()
  const pending = state?.remaining || []
  function finishDraft() {
    const [next, ...remaining] = pending
    nav(next ? '/frames/editor/' + next : '/frames', {
      replace: true,
      state: { remaining },
    })
  }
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
  const clearDraft = useDraft(key, f === initial ? null : f, report)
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
      // Undo back to the opening state must supersede an already flushed edit.
      set({ ...from.current.pop() })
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
      const updated = {
        ...f,
        name: f.name.trim(),
        thumbnail,
        version: crypto.randomUUID(),
      }
      await save(
        s,
        frames.some((x) => x.id === f.id)
          ? frames.map((x) => (x.id === f.id ? updated : x))
          : [...frames, updated],
        [updated],
      )
      await clearDraft()
      finishDraft()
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
      <div className="frame-meta" inert={saving}>
        <Field
          label="Frame name"
          maxLength={95}
          value={f.name}
          onChange={(name) => change({ name })}
        />
        <button disabled={saving} className="primary" onClick={commit}>
          <Save /> {saving ? 'Saving…' : 'Save frame'}
        </button>
      </div>
      {pending.length > 0 && <small>{pending.length} more to review</small>}
      {f.transparent === false && (
        <strong className="danger">
          This PNG has no transparency. Opaque artwork will cover your photos.
        </strong>
      )}
      <div
        className="editor-toolbar panel"
        inert={saving}
        role="group"
        aria-label="Frame tools"
      >
        <div className="tool-group" role="group" aria-label="Edit history">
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
        </div>
        <div className="tool-group zoom-group" role="group" aria-label="Zoom">
          <button
            title="Zoom out"
            disabled={zoom <= 0.5}
            onClick={() => magnify(zoom - 0.25)}
          >
            <Minus />
          </button>
          <output aria-label="Zoom percentage">{zoom * 100}%</output>
          <button
            title="Zoom in"
            disabled={zoom >= 4}
            onClick={() => magnify(zoom + 0.25)}
          >
            <Plus />
          </button>
        </div>
        <label className="snap">
          <input type="checkbox" checked={snap} onChange={() => grid(!snap)} />
          Snap 10 px
        </label>
        <div className="preview-tools">
          <button
            aria-pressed={!!preview && !testing}
            onClick={() => {
              if (testing) test(false)
              if (preview && !testing) show(null)
              else sample()
            }}
          >
            <ImageIcon />
            {preview && !testing ? 'Edit slots' : 'Sample preview'}
          </button>
          <button aria-pressed={testing} onClick={() => test(!testing)}>
            <Camera />
            {testing ? 'Stop camera' : 'Camera preview'}
          </button>
        </div>
      </div>
      <div className="editor" inert={saving}>
        <div className="workbench panel">
          <div className="canvas-bar">
            <b>
              {testing
                ? 'Camera preview'
                : preview
                  ? 'Sample preview'
                  : 'Layout'}
            </b>
            <small>
              {f.width} × {f.height} px
            </small>
          </div>
          {testing ? (
            <div className="camera-sample">
              <TestCamera s={s} onPhoto={sample} />
            </div>
          ) : (
            <div className="viewport">
              <div
                ref={board}
                className="board"
                style={{
                  width:
                    'min(' +
                    zoom * 100 +
                    'cqw, ' +
                    (zoom * 100 * f.width) / f.height +
                    'cqh)',
                  aspectRatio: f.width / f.height,
                  backgroundColor: f.color || 'white',
                }}
              >
                {preview ? (
                  <img
                    className="art"
                    src={previewURL}
                    alt="Composed preview"
                  />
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
          )}
        </div>
        <aside className="inspector stack">
          <section className="panel stack">
            <div className="row justify-between">
              <h3>
                Photo slots <span>{f.slots.length}</span>
              </h3>
              <button
                disabled={f.slots.length >= 16}
                onClick={() => add(false)}
              >
                <Plus /> Add
              </button>
            </div>
            <div className="row slot-picks">
              {f.slots.map((_, j) => (
                <button
                  key={j}
                  aria-pressed={i === j}
                  className={i === j ? 'primary icon' : 'icon'}
                  onClick={() => pick(j)}
                >
                  {j + 1}
                </button>
              ))}
            </div>
            <small>Slot numbers are the capture sequence.</small>
            <div className="row slot-tools">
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
                className="danger"
                title="Delete slot"
                onClick={() => {
                  change({ slots: f.slots.filter((_, j) => i !== j) })
                  pick(0)
                }}
              >
                <Trash2 />
              </button>
            </div>
            <div className="field-pair">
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
                        k === 'w' || k === 'h'
                          ? 1
                          : k === 'radius'
                            ? 0
                            : -16000,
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
                <Scan /> Detect transparent slots
              </button>
            )}
            <button
              onClick={() => {
                change(original)
                pick(0)
              }}
            >
              <RotateCcw /> Reset layout
            </button>
          </section>
          <section className="panel stack">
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
            <div className="field-pair">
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
                if (!confirm('Discard your unsaved frame changes?')) return
                await clearDraft()
                finishDraft()
              }}
            >
              Discard draft
            </button>
          </section>
        </aside>
      </div>
    </>
  )
}
