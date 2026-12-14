import React, { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Provider } from './context'
import Welcome from './pages/Welcome'
import GuestDownload from './pages/GuestDownload'
const Booth = lazy(() =>
  import('./pages/Booth').then((m) => ({ default: m.Booth })),
)
const Preview = lazy(() =>
  import('./pages/Preview').then((m) => ({ default: m.Preview })),
)
import './style.css'
import './navidad.css'
const Management = lazy(() => import('./pages/Management'))
class Boundary extends React.Component {
  state = {}
  static getDerivedStateFromError(error) {
    return { error }
  }
  render() {
    return this.state.error ? (
      <main className="guest">
        <h2>Something went wrong</h2>
        <p>Saved photos and unfinished sessions remain on this device.</p>
        <button onClick={() => location.reload()}>Try again</button>{' '}
        <a href="/">Welcome screen</a>
      </main>
    ) : (
      this.props.children
    )
  }
}
createRoot(document.getElementById('root')).render(
  <Boundary>
    <BrowserRouter>
      <Provider>
        <Suspense fallback={<main className="guest">Preparing…</main>}>
          <Routes>
            <Route path="/" element={<Welcome />} />
            <Route path="/photobooth" element={<Booth />} />
            <Route path="/preview" element={<Preview />} />
            <Route path="/download/:token" element={<GuestDownload />} />
            {[
              'dashboard',
              'frames',
              'frames/editor/:id',
              'gallery',
              'storage',
              'settings',
            ].map((path) => (
              <Route key={path} path={path} element={<Management />} />
            ))}
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </Suspense>
      </Provider>
    </BrowserRouter>
  </Boundary>,
)
