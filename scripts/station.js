process.env.KKC_SETUP = '1'
const { createServer } = await import('vite')
const server = await createServer({ server: { host: 'localhost' } })
await server.listen()
server.printUrls()
