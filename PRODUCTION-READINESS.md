> Historical optimization report. The later guest-upload release requires two additional migrations and matching Edge and frontend updates. Follow the [current rollout instructions](supabase/README.md#upgrade-an-existing-kkc-installation).

# KKC Photo Booth production readiness

14 December 2026 · Baseline commit `a45a9e0` · Local validation

## Release decision

Rehearse on the event station before rollout. No production database, bucket, credentials, password, uploads or deployment were changed in this pass. No schema migration is required for a project already running the five migrations through `202612140005_remote_gallery.sql`. The production schema and configured quotas were not independently queried. Keep existing retention and upload choices. Check them on the station before opening the booth.

## What changed and why

| Area | Finding and implementation |
| --- | --- |
| Camera | Raw preview copied video into a large canvas about 30 times a second. It now renders the native video and draws once for capture. Opening hardware is serialized across route changes. Stream teardown stops tracks and removes handlers. Readiness checks include live track state, decoded pixels and playback. The app handles mute, unmute, disconnection and bounded reconnect attempts. Returning to a tab can resume paused playback without replacing a healthy stream. |
| Hardware preferences | Mirror, camera aspect and orientation, default paper, print orientation, strip duplication and fullscreen on start now stay with the browser alongside camera ID and resolution. The booth requests preferred dimensions from 480p through 4K. Track settings supply the actual resolution with video dimensions as fallback. A browser can ignore preferences. Raw output follows native video pixels. |
| Session reliability | The old cancellation path could lose pixels already taken while PNG encoding finished. It now completes the pending write, cancels later shots, and allows review of a completed interrupted sequence. Countdown uses remaining wall time on a monotonic clock, skips missed ticks and rejects late completion. Capture starts once, shutter and flash follow pixel copy. Returning from retake restores mirror flags. Active sessions keep a settings snapshot. |
| Image processing | Raw review uses the preserved PNG without a second full-size canvas. Blob decodes are shared using weak keys. Capture and conversion canvases release their backing store after encoding. Framed previews retain live compositing, filter samples update at most eight times per second and held frames draw once. PNG header and dimension checks run before decoding. Originals and composed JPEGs remain separate. |
| Frontend and UI | Booth and review use lazy routes. The guest download route does not import management, print or QR generation code at startup. Existing management code splitting, self-hosted fonts, reduced motion rules and lightweight Navidad thumbnails remain. Gallery page changes scroll to the new cards. The QR is larger and scales to narrow displays. The existing error boundary offers recovery after a render or chunk failure. |
| Offline and memory | IndexedDB writes explicitly abort on synchronous serialization failures. Settings and editor drafts debounce locally and flush on hide and internal navigation. Storage shows the browser estimate alongside separate cloud estimates and 80% / 90% warnings. A full browser can still allow an immediate download from review. That copy remains volatile until a write succeeds. Browser persistence is requested on pairing and can be denied. |
| Sync | The old queue read and sorted every job after each photo. Each pass now takes one ordered snapshot and rechecks each revision by key. One worker uses Web Locks where supported. Retry delays use jitter, permanent failures pause, and cloud quota errors suspend automatic uploads. Manual retry remains available. An upload requires a valid finalization response before local backup cleanup. Frame-only changes no longer rewrite unrelated shared settings. Visible configuration checks run every 30 seconds and on reconnect. |
| Shared settings | The updated function compares settings timestamps and makes a conditional row update, with a mutation ID for response-loss retries. Asset paths for new clients include this ID. On conflict, record the local edits, use **Storage → Use latest shared settings**, then reapply them. This action discards the pending settings after confirmation. The edit guard applies once the new client has received a version. Concurrent edits of the same frame still require coordination. |
| Gallery and exports | Queries retain 200-row ID cursor pages. Metadata is merged by ID with device records for accurate counts and linked originals. The 16-card grid uses lazy thumbnails. Visible thumbnail paths are signed in batches up to 16, with a bounded in-memory link cache cleared on admin lock. Older handlers use single thumbnail requests. Search and metrics are memoized. Local refreshes are coalesced. Export deduplicates IDs, supports cancellation and progress, and splits archives at roughly 64 MiB of source data. One larger original stays intact. The root folder is KKC-Christmas-Photos with Raw Photos, Framed Photos and legacy Unclassified as needed. |
| Backend and access | Config queries select required columns. Thumbnail signing uses administrator authorization, bounded unique IDs and thumbnail paths. Device uploads, administrator sessions and guest redemption remain separate. The handler retains digest lookup, expiry, per-link and IP limits, no-store responses, private buckets and RLS. Outbound backend requests have timeouts. Guest pages skip initial station and gallery synchronization. |
| Deployment | PWA precaching retains the seven high-resolution PNGs for offline operation. Obsolete application caches are eligible for cleanup. A waiting update is announced on Welcome without interrupting a session. The Vercel SPA rewrite and uncached service worker route remain in place. Close all booth tabs when idle to activate a waiting update. Leave site data intact. |

## Measurements

Production preview in headless Edge with a synthetic 640 × 480 stream, no cloud requests reaching Supabase, service worker blocked for timing, zero countdown and sound disabled. Each of the two 100-session runs checked unique IDs, decoded final image dimensions and released streams. Timings include Playwright waiting and application feedback. The optimized stress run preceded final small changes to the held image, framed preview, queue and settings handling. Build sizes use the final production build.

| Metric | Baseline | Optimized |
| --- | ---: | ---: |
| Entry JavaScript, bytes | 348,093 | 308,018 |
| Entry JavaScript, gzip KB | 115.03 | 101.01 |
| Service worker precache, KiB | 19,613.56 | 19,624.72 |
| Start visible, one navigation, ms | 385 | 500 |
| Median Continue to connected, ms | 77 | 73 |
| Raw video canvas draws in first 1.5 s before capture | 45 | 0 |
| Median shutter click through decoded review, ms | 873 | 873 |
| JS heap after forced GC, session 10 → 100, KiB | 4,611 → 5,193 | 4,662 → 5,226 |
| Completed synthetic sessions | 100 | 100 |
| Observed page or console errors during stress run | 0 | 0 |

Entry JS fell by 11.5%. The single cold navigation was slower. These samples do not establish a startup speedup, capture latency improvement or absence of memory leaks. The heap measure excludes graphics memory, camera drivers and browser storage. Offline precaching still transfers full frame artwork. No live upload, signed download, real camera, Edge latency or physical printing speeds were measured.

Local PGlite with 2,000 synthetic rows and the existing setup SQL used the primary key for a 200-row cursor page (6.544 ms), the unique token digest index for redemption (0.057 ms), and the session index for related photos (0.073 ms). The full byte sum scanned the table (7.783 ms). These single EXPLAIN ANALYZE samples are local only. The schema already indexes photo type and time, frame, grouped captures, session, administrator token, device credential and pending sessions. No duplicate indexes were added. The reservation sum scales with record count. Review its actual plan at higher production volumes.

## Local verification

The production build, ESLint, Deno type check, 14 Node tests, five mocked Edge tests and all 32 Playwright tests passed. The Edge tests cover private thumbnail authorization, duplicate IDs, stale settings, token expiry, revoked credentials and upload idempotency. The browser suite includes camera switching, offline reload, permission failure, duplicate frame names, seven Navidad overlays, password access, phone administration, partial capture recovery, cloud quota retry, draft restoration and multi-photo sync.

- The 501-photo test used three database metadata pages and three signing requests for 24 visible thumbnails while visiting two gallery pages and returning. It made zero full-photo requests. The previous implementation issued one signing request per uncached remote thumbnail. This count is from the simulated backend.
- A 4,022,641-byte PNG retained the same SHA-256 digest and dimensions with a separate frame ID and smaller thumbnail after local save.
- A synthetic 72.4 MB local export produced two ZIP downloads in 1,156 ms. The large-file test intercepted download clicks, exercised cancellation and timed generation only. Smaller exports were opened and checked for contents. This does not measure real disk write time or remote transfer.
- The test suite checks preview pixels on a simulated phone. In this test a solid color represents the active camera. Real lighting, dropped frames and a frozen hardware feed need a physical rehearsal.

## Reproduction and remaining checks

Run the following from the repository using the existing dependencies. The test servers use isolated browser profiles, fake devices and mocked cloud responses. The database checks use in-memory PostgreSQL.

```powershell
npm.cmd run lint
npm.cmd run check-edge
npm.cmd run test-edge
npm.cmd test
npm.cmd run build
npm.cmd run integration -- --workers=2
node scripts/benchmark.js 100
node scripts/query-plans.js
```

1. Before the event, use a rehearsal project and the real laptop, USB camera, Android or iOS devices and printer. Test the chosen camera at its actual resolution, low light, physical disconnect/reconnect, rotation and repeated fullscreen changes. Verify the second device keeps its own preferences.
2. Run an extended 4K multi-slot rehearsal. Check framed crops, a near-limit transparent PNG, printer margins, print cancellation, long-running memory, CPU temperature and disk headroom. Confirm every ZIP part opens with the expected unique photos. Browser download policies can block multiple files. Cancellation cannot retract completed downloads.
3. Exercise slow and interrupted uploads on staging, reload with pending jobs, resolve a simultaneous settings edit, verify the cloud budget, scan guest QR links from another phone, renew and expire them, and test password rotation. Rehearse offline with the PWA fully cached. Leave the app open for synchronization. No retry is promised while the browser is closed.
4. The gallery still collects all metadata pages before global filtering, counts and export. Images load separately. The offline station downloads changed frame PNGs to retain offline access. Image encoding still uses browser canvas APIs. Test very large galleries and several hours of continuous activity on event hardware. Inspect partial object writes after a failed asset or frame change before any manual cleanup.

## Deployment after approval

1. Back up the database, original Storage objects and station exports separately. Verify project identity, existing migrations, private policies and configured secrets using [the project runbook](supabase/README.md). No setup SQL rerun or password reset is part of this update.
2. With explicit approval, publish the tested `booth` function using the existing project configuration. Smoke-test credentials, thumbnails, existing frames, uploads and redemption in a controlled session. Deploy the matching frontend to Vercel after confirming the backend. Avoid concurrent editing by old and new clients during rollout.
3. Reopen the booth when idle, verify the new cached app offline, and check pending jobs. If required, restore the prior frontend and matching function release. Keep the database, buckets and browser profile intact.

## Changed files

- Application and PWA — `src/main.jsx`, `src/context.jsx`, `src/style.css`, `vite.config.js`, `src/components/Camera.jsx`
- Pages — `src/pages/Booth.jsx`, `Frames.jsx`, `GuestDownload.jsx`, `Management.jsx`, `Preview.jsx`, `Settings.jsx`, `Welcome.jsx`
- Libraries — `src/lib/cloud.js`, `export.js`, `image.js`, `model.js`, `store.js`, `useDraft.js`
- Backend — `supabase/functions/booth/handler.ts`
- Verification — `scripts/benchmark.js`, `scripts/query-plans.js`, `tests/app.spec.js`, `tests/remote.spec.js`, `tests/mobile-camera.spec.js`, `tests/frames.spec.js`, `tests/recovery.spec.js`, `tests/edge.test.ts`, `tests/store.test.js`
- Operations — `README.md` and this report
