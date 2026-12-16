import { useEffect, useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Camera, Settings, WifiOff } from 'lucide-react'
import { useBooth } from '../context'
import { BoothLogo, Fullscreen, useURL } from '../components/UI'
import { unlock } from '../lib/audio'
import { createSession } from '../lib/model'
import { remove } from '../lib/store'
import Navidad from '../components/Navidad'
export default function Welcome() {
  const { s, enabled, change, draft, online, full, fullscreen, report } =
      useBooth(),
    navigate = useNavigate(),
    bg = useURL(s.background),
    logo = useURL(s.logo)
  const starting = useRef(false)
  const [update, showUpdate] = useState(false)
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    let active = true,
      registration,
      worker
    const check = () => {
      if (
        active &&
        navigator.serviceWorker.controller &&
        (registration?.waiting || worker?.state === 'installed')
      )
        showUpdate(true)
    }
    const watch = () => {
      worker?.removeEventListener('statechange', check)
      worker = registration.installing
      worker?.addEventListener('statechange', check)
      check()
    }
    navigator.serviceWorker.ready
      .then((r) => {
        if (!active) return
        registration = r
        r.addEventListener('updatefound', watch)
        watch()
      })
      .catch(report)
    return () => {
      active = false
      worker?.removeEventListener('statechange', check)
      registration?.removeEventListener('updatefound', watch)
    }
  }, [report])
  function start() {
    if (starting.current) return
    if (draft && !draft.saved && draft.shots.some(Boolean)) {
      navigate(draft.stage === 'preview' ? '/preview' : '/photobooth')
      return
    }
    starting.current = true
    unlock()
    if (s.kiosk && !full) fullscreen()
    if (draft?.saved) remove(draft.id, 'drafts').catch(report)
    change(createSession(s, enabled, { skipSelection: s.lock }))
    navigate('/photobooth')
  }
  const poster = s.theme === 'Christmas' && !bg
  const startButton = (
    <button className="start" onClick={start}>
      <Camera strokeWidth={2.2} /> Start Photo Booth
    </button>
  )
  return (
    <main
      className={'welcome ' + (bg ? 'custom' : poster ? 'poster' : '')}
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
      {update && (
        <button
          className="toast"
          role="status"
          onClick={() => showUpdate(false)}
        >
          Update available. After the event, close all booth tabs and reopen. ×
        </button>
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
      {poster ? (
        <Navidad s={s} logo={logo}>
          {startButton}
        </Navidad>
      ) : (
        <section className="invitation">
          <BoothLogo logo={logo} className="emblem" alt="" />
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
          {startButton}
        </section>
      )}
    </main>
  )
}
