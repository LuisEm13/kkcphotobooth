import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { randomBytes } from 'node:crypto'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const url = env.VITE_SUPABASE_URL?.trim()
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  if (
    Object.entries(env).some(
      ([name, value]) =>
        /SERVICE_ROLE|SECRET_KEY/i.test(name) || value.startsWith('sb_secret_'),
    )
  ) {
    throw Error(
      'Remove private credentials from VITE_ variables. Keep them in Edge Function secrets.',
    )
  }
  if (
    (url || key) &&
    (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) ||
      !key?.startsWith('sb_publishable_'))
  ) {
    throw Error(
      'Set both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to the project HTTPS URL and sb_publishable_ key, or leave both empty for local use.',
    )
  }
  return {
    ...(process.env.KKC_SETUP
      ? {
          define: {
            'import.meta.env.VITE_SUPABASE_URL': '""',
            'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': '""',
          },
        }
      : {}),
    plugins: [
      react(),
      tailwind(),
      {
        name: 'station-setup',
        apply: 'serve',
        configureServer(server) {
          if (!process.env.KKC_SETUP) return
          let key = randomBytes(32).toString('hex')
          // Only the explicitly launched loopback station opens an invite.
          const setupPath = '/settings#setup=' + key
          server.config.server.open = setupPath
          server.httpServer.once('listening', () =>
            console.log(
              'One-time local Settings link (keep private) • http://localhost:' +
                server.httpServer.address().port +
                setupPath,
            ),
          )
          server.middlewares.use('/_pair', (req, res) => {
            if (
              key &&
              req.method === 'POST' &&
              req.headers.origin ===
                'http://localhost:' + server.httpServer.address().port &&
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
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 4500000,
        },
        manifest: {
          name: 'KKC Photo Booth',
          short_name: 'KKC Booth',
          theme_color: '#540808',
          background_color: '#540808',
          display: 'standalone',
          icons: [192, 512].map((n) => ({
            src: '/icon-' + n + '.png',
            sizes: n + 'x' + n,
            type: 'image/png',
          })),
        },
      }),
    ],
  }
})
