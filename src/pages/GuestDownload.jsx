import { useEffect, useState } from 'react'
import { useParams, useLocation } from 'react-router-dom'
import { Download } from 'lucide-react'
import { BoothLogo, useURL } from '../components/UI'
import { download, extension } from '../lib/image'
import { api, blob } from '../lib/cloud'
export default function GuestDownload() {
  const { token: path } = useParams(),
    { hash } = useLocation(),
    token = path === 'share' ? hash.slice(1) : path,
    [file, set] = useState(),
    [error, fail] = useState(''),
    url = useURL(file)
  useEffect(() => {
    let current = true
    set(null)
    fail('')
    if (!/^[a-f0-9]{64}$/.test(token)) {
      fail('Invalid download link.')
      return
    }
    api('redeem', { token })
      .then((r) => blob(r.url))
      .then((file) => {
        if (current) set(file)
      })
      .catch((e) => {
        if (current) fail(e.message)
      })
    return () => {
      current = false
    }
  }, [token])
  return (
    <main className="guest guest-download stack items-center justify-center">
      <BoothLogo className="download-mark" width="120" alt="" />
      <h2>KKC Photo Booth</h2>
      <h3>Merry Christmas!</h3>
      {file ? (
        <>
          <img className="final" src={url} alt="Your photo" />
          <button
            className="primary"
            onClick={() => download(file, 'KKC-Christmas' + extension(file))}
          >
            <Download /> Download Photo
          </button>
        </>
      ) : error ? (
        <>
          <p>{error}</p>
          <button onClick={() => location.reload()}>Try again</button>
        </>
      ) : (
        'Preparing your download…'
      )}
    </main>
  )
}
