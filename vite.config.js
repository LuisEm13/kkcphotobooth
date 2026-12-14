import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { randomBytes } from 'node:crypto'

export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    {
      name: 'station-setup',
      apply: 'serve',
      configureServer(server) {
        if (!process.env.KKC_SETUP) return
        let key = randomBytes(32).toString('hex')
        server.httpServer.once('listening', () =>
          console.log(
            'One-time local station setup • http://localhost:' +
              server.httpServer.address().port +
              '/#setup=' +
              key,
          ),
        )
        server.middlewares.use('/_pair', (req, res) => {
          if (
            key &&
            req.method === 'POST' &&
            ['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(
              req.socket.remoteAddress,
            ) &&
            req.headers['x-setup'] === key
          ) {
            key = null
            res.end('paired')
          } else {
            res.statusCode = 403
            res.end()
          }
        })
      },
    },
    VitePWA({
      registerType: 'prompt',
      injectRegister: 'auto',
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,svg,webp,png}'],
        navigateFallback: '/index.html',
        maximumFileSizeToCacheInBytes: 4000000,
      },
      manifest: {
        name: 'KKC Photo Booth',
        short_name: 'KKC Booth',
        theme_color: '#073526',
        background_color: '#073526',
        display: 'standalone',
        icons: [192, 512].map((n) => ({
          src: '/icon-' + n + '.png',
          sizes: n + 'x' + n,
          type: 'image/png',
        })),
      },
    }),
  ],
})
