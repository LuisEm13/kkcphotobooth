import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.js',
  workers: 1,
  timeout: 75000,
  expect: { timeout: 12000 },
  use: {
    baseURL: 'http://localhost:5186',
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      executablePath: existsSync(edge) ? edge : undefined,
      args: [
        '--host-resolver-rules=MAP *.supabase.co ~NOTFOUND',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    },
  },
  webServer: [
    {
      command: 'node scripts/test-server.js',
      url: 'http://localhost:5186',
      timeout: 120000,
    },
    {
      command: 'npm run preview -- --port 4186',
      url: 'http://localhost:4186',
      timeout: 120000,
    },
  ],
})
