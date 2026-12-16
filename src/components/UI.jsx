import { useState, useEffect } from 'react'
import { Maximize, Minimize, ArrowLeft, WifiOff, Camera } from 'lucide-react'
import { useBooth } from '../context'
export function useURL(file) {
  const [url, set] = useState()
  useEffect(() => {
    if (typeof file === 'string') {
      set(file)
      return
    }
    if (!file) {
      set(undefined)
      return
    }
    const url = URL.createObjectURL(file)
    set(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return url
}
export function BoothLogo({ logo, alt = 'KKC Photo Booth', ...props }) {
  return (
    <img
      {...props}
      src={logo || '/kkcphotoboothlogo.png'}
      srcSet={logo ? undefined : '/icon-192.png 1x, /icon-512.png 2x'}
      alt={alt}
    />
  )
}
export function Fullscreen() {
  const { full, fullscreen } = useBooth()
  return (
    <button
      className="glass"
      title={full ? 'Exit fullscreen' : 'Fullscreen'}
      onClick={fullscreen}
    >
      {full ? <Minimize /> : <Maximize />}
    </button>
  )
}
export function Head({ back, disabled }) {
  const { online, s } = useBooth()
  const logo = useURL(s.logo)
  return (
    <header className="flex items-center justify-between gap-4">
      <button className="subtle" disabled={disabled} onClick={back}>
        <ArrowLeft /> Back
      </button>
      {s.theme === 'Christmas' && (
        <div className={logo ? 'booth-brand custom-logo' : 'booth-brand'}>
          <BoothLogo logo={logo} alt={logo ? s.event : undefined} />
          {logo && 'Photo Booth'}
        </div>
      )}
      <div className="row">
        {!online && (
          <span className="row">
            <WifiOff /> Offline
          </span>
        )}
        <Fullscreen />
      </div>
    </header>
  )
}
export function Field({
  label,
  value,
  onChange,
  options,
  type = 'text',
  ...rest
}) {
  const control = {
    value: value ?? '',
    onChange: (e) =>
      onChange(
        type === 'number' || type === 'range'
          ? Number(e.target.value)
          : e.target.value,
      ),
    ...rest,
  }
  return (
    <label>
      {label}
      {options ? (
        <select {...control}>
          {options.map((opt) => {
            const [v, t] = Array.isArray(opt) ? opt : [opt, opt]
            return (
              <option value={v} key={v}>
                {t}
              </option>
            )
          })}
        </select>
      ) : (
        <input type={type} {...control} />
      )}
    </label>
  )
}
export function Mini({ frame: f }) {
  const { s } = useBooth()
  // A saved thumbnail already includes the slot fills and event text.
  const preview = f.file === f.artwork && f.preview
  const composed = !preview && f.thumbnail
  const url = useURL(preview || f.thumbnail || f.file)
  if (f.raw)
    return (
      <div className="raw-icon">
        <Camera aria-hidden />
      </div>
    )
  return (
    <div
      className={composed ? 'mini composed' : 'mini'}
      style={{
        aspectRatio: f.width / f.height,
        background: f.color || 'white',
        height: `min(100cqh, ${(100 * f.height) / f.width}cqw)`,
        maxWidth: '100%',
      }}
    >
      {f.slots.map((p, i) => (
        <div className="slot" key={i} style={position(p, f)}>
          <Camera aria-hidden />
        </div>
      ))}
      {url && (
        <img
          src={url}
          className="absolute inset-0 w-full h-full"
          alt={composed ? f.name : ''}
        />
      )}
      {!composed && f.brand && (
        <div
          className="imprint"
          style={{ color: f.color?.startsWith('#f') ? '#862027' : '#ffeabd' }}
        >
          ✦ {s.event} ✦
        </div>
      )}
    </div>
  )
}
export function position(p, f) {
  return {
    left: (p.x / f.width) * 100 + '%',
    top: (p.y / f.height) * 100 + '%',
    width: (p.w / f.width) * 100 + '%',
    height: (p.h / f.height) * 100 + '%',
    transform: 'rotate(' + p.angle + 'deg)',
    borderRadius:
      (p.radius / p.w) * 100 + '% / ' + (p.radius / p.h) * 100 + '%',
  }
}
