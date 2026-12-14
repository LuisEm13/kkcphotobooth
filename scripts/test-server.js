import { createServer } from 'vite'
const server = await createServer({
  server: { host: 'localhost', port: 5186, strictPort: true },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': '""',
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': '""',
  },
})
server.middlewares.stack.unshift({
  route: '/_pair',
  handle(req, res) {
    res.statusCode = req.headers['x-setup'] === 'a'.repeat(64) ? 200 : 403
    res.end()
  },
})
await server.listen()
const simulated = await createServer({
  cacheDir: 'node_modules/.vite-cloud-test',
  server: { host: 'localhost', port: 5187, strictPort: true },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': '"https://kkc.invalid"',
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': '"sb_publishable_test"',
  },
})
await simulated.listen()
