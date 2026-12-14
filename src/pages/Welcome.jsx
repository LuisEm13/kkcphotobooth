import { useNavigate } from 'react-router-dom'
import { Camera, Settings, WifiOff } from 'lucide-react'
import { useBooth } from '../context'
import { Fullscreen, useURL } from '../components/UI'
import { unlock } from '../lib/audio'
import { remove } from '../lib/store'
export default function Welcome() {
  const {
      s,
      preferred,
      enabled,
      change,
      draft,
      online,
      full,
      fullscreen,
      report,
    } = useBooth(),
    navigate = useNavigate(),
    bg = useURL(s.background),
    logo = useURL(s.logo)
  function start() {
    unlock()
    if (s.kiosk && !full) fullscreen()
    if (draft?.saved) remove(draft.id, 'drafts').catch(report)
    change({
      id: crypto.randomUUID(),
      frame: preferred,
      shots: [],
      filter: preferred.raw ? 'Original' : s.filter,
      stage:
        enabled.length > 1 && !s.lock && s.change
          ? 'frame'
          : preferred.raw || !s.allowFilters
            ? 'camera'
            : 'filter',
      created: Date.now(),
    })
    navigate('/photobooth')
  }
  return (
    <main
      className={'welcome ' + (bg ? 'custom' : '')}
      style={
        bg
          ? {
              backgroundImage:
                'linear-gradient(#00160b66,#00160b88),url("' + bg + '")',
            }
          : {}
      }
    >
      {s.theme === 'Christmas' && s.animations && (
        <div aria-hidden className="snow">
          {Array.from({ length: 42 }, (_, i) => (
            <i
              key={i}
              style={{
                left: ((i * 37) % 100) + '%',
                animationDelay: -(i * 3.7) + 's',
                animationDuration: 12 + (i % 10) + 's',
                width: 2 + (i % 3),
              }}
            />
          ))}
        </div>
      )}
      <div className="tools">
        {!online && (
          <span className="row">
            <WifiOff /> Offline
          </span>
        )}
        <Fullscreen />
        {!full && (
          <button
            className="glass"
            title="Settings"
            onClick={() => navigate('/settings')}
          >
            <Settings />
          </button>
        )}
      </div>
      <section className="invitation">
        <img src={logo || '/camera.svg'} className="emblem" alt="" />
        <div className="eyebrow">
          <span />
          {s.event}
          <span />
        </div>
        <h1>
          {s.title === 'KKC Photo Booth' ? (
            <>
              KKC <span className="whitespace-nowrap">Photo Booth</span>
            </>
          ) : (
            s.title
          )}
        </h1>
        <p>{s.message}</p>
        <button className="start" onClick={start}>
          <Camera strokeWidth={2.2} /> Start Photo Booth
        </button>
      </section>
    </main>
  )
}
