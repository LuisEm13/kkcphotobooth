import { MapPin } from 'lucide-react'
import { defaults } from '../lib/model'

export default function Navidad({ s, logo, children }) {
  const date = s.date || '2026-12-20'
  const [year, month, day] = date.split('-')
  const monthName = new Date(+year, +month - 1, 1).toLocaleString('en', {
    month: 'long',
  })
  return (
    <>
      <img
        className="church-mark"
        src={logo || '/logokkc.png'}
        alt={logo ? s.event : 'KKC – Kapatirang Kristiano sa Coloong'}
      />
      <section className="celebration">
        <img
          className="pascua"
          src="/navidad/pascua.webp"
          alt="Pascua de Navidad"
          width="1659"
          height="948"
          fetchPriority="high"
        />
        <h1>{s.title}</h1>
        <p>{s.message}</p>
        {children}
        <div
          className={
            s.event === defaults.event ? 'event-line standard' : 'event-line'
          }
        >
          {s.event === defaults.event
            ? 'KKC Christmas Celebration ' + year
            : s.event}
        </div>
      </section>
      <div className="event-board date-board">
        <time dateTime={date}>
          <span>{monthName}</span> <b>{+day}</b> <span>{year}</span>
        </time>
        <span className="venue">
          <MapPin aria-hidden /> KKC Worship Hall
        </span>
      </div>
      <aside className="event-board verse-board">
        <strong>Luke 2:10–11</strong>
        <p>
          “Do not be afraid. I bring you good news that will cause great joy for
          all the people.”
        </p>
      </aside>
    </>
  )
}
