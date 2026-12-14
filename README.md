# KKC Photo Booth

A React and Vite photo booth for the KKC Christmas Party. The welcome screen opens without an account. Local capture, retakes, composition, downloads and browser printing work without a cloud connection. Supabase adds private backups, cross-device gallery access for trusted stations, and expiring guest links.

## Run locally

Use Node 24 and npm. On Windows, use `npm.cmd` if PowerShell restricts npm scripts.

```sh
npm ci
npm run dev
```

Open the localhost URL printed by Vite. Use a current Chromium browser for the booth. Allow camera access. Webcams exposed by the operating system work through the browser, including compatible USB cameras and cameras with webcam drivers. Close other camera apps first.

### Manage a local station without Supabase

Stop the development server first, then run the following command.

```sh
npm run station
```

Open the one-time **local station setup** URL printed in that terminal. The URL fragment is consumed by a development-only, loopback-only endpoint. Use the gear on the welcome screen to open management. Return on the same browser profile, hostname and port to keep access. The marker only enables local development management. It grants no Supabase access and is ignored in production. Do not expose the Vite server to the network.

### Production bundle

```sh
npm run build
npm run preview
```

The build emits `dist/`, the manifest, an auto-registered service worker and precached scripts, styles, fonts and artwork. Open the production site online, let the worker finish installing, reload, and test an offline refresh before the party. Offline data is specific to an origin and browser profile. Changing from localhost to a Vercel URL starts with separate storage. Use a persistent profile and keep disk space available. Avoid private windows, clearing website data or switching browsers mid-event.

## Connect a new Supabase project

Use a **dedicated empty project** for this event. Nothing here runs migrations or deploys functions on application startup. The steps below are for an authorized deployment only.

1. In the dedicated project's SQL editor, review and run [the migration](supabase/migrations/202612140001_kkc.sql) once. Alternatively apply it through the Supabase CLI after checking the linked project reference. It creates seven frame presets, the event and image tables, device and invite tables, rate windows, private buckets, RLS, restricted grants and service-only functions. There are no user accounts.
2. Copy `.env.example` to `.env.local`. Set `VITE_SUPABASE_URL` to the HTTPS project URL without a trailing slash and `VITE_SUPABASE_ANON_KEY` to the public anon key. Set the same variables in Vercel. Rebuild after changing them.
3. Configure the Edge secret `BOOTH_ORIGINS` with a comma-separated list of exact allowed origins, for example `https://your-event.vercel.app,http://localhost:5173`. Include the port for localhost and omit trailing slashes. Remove unused origins after rehearsal. Use the function's hosted `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment variables. Never send the service key to Vite or store it in a public variable. See [Supabase Edge secrets](https://supabase.com/docs/guides/functions/secrets).
4. With the Supabase CLI installed and authorized for that separate project, substitute its reference in these commands.

```sh
supabase secrets set BOOTH_ORIGINS=https://your-event.vercel.app --project-ref YOUR_KKC_PROJECT_REF
supabase functions deploy booth --no-verify-jwt --project-ref YOUR_KKC_PROJECT_REF
```

The function implements its own checks because guests have no Supabase JWT. The public operations return only event presentation data, redeem a single valid download token or consume a pre-created invite. Other operations verify an active, unexpired device credential and its permissions. Browser roles have no direct table privileges. See [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) and [Storage access control](https://supabase.com/docs/guides/storage/security/access-control).

5. In Vercel use the project root, the Vite preset, Node 24, `npm run build` and output `dist`. [vercel.json](vercel.json) handles SPA refreshes and response headers. Use the same canonical HTTPS domain for setup and guest QR links. Phones cannot use the station's localhost. The supplied CSP allows standard hosted Supabase domains. Adjust it for a custom Supabase hostname.
6. Open the deployed site on the event device. Complete the one-time provisioning step below.

## Provision a trusted cloud station

On an operator-controlled computer, run the following command with the deployed origin.

```sh
npm run invite -- https://your-event.vercel.app
```

Run the generated **SQL line only** in the dedicated project's SQL editor. It inserts a hash and a ten-minute expiry. Open the printed setup URL once in the station's persistent browser profile. Keep the link private. The code travels in the URL fragment and is removed before redemption. The function consumes it atomically, creates a 256-bit device secret, stores its SHA-256 digest and returns the secret once. The browser wraps it using a non-exportable AES-GCM key in IndexedDB. A device is valid for 90 days by default.

The station is the trust boundary. Anyone operating an unlocked station outside fullscreen can manage its local data. Use supervised kiosk mode and restrict OS and browser access. Browser storage cannot defend against malicious same-origin script or a compromised machine. Revoking a device blocks future cloud requests. It cannot erase previously downloaded files or cached offline data.

Find the station and revoke its credential in the SQL editor when necessary.

```sql
select id,device_name,is_active,expires_at,last_used_at from public.trusted_devices;
update public.trusted_devices set is_active=false where id='REPLACE_WITH_DEVICE_UUID';
```

To rotate, provision a fresh invite in the same profile and revoke the old device row by its previous ID. Preserve the profile until queued uploads are confirmed. A fresh profile can retrieve cloud images and renew links, but cannot recover another browser's unsynced files or original link secrets.

## Operate the booth

- **Settings** controls event text, uploaded artwork, theme, camera, countdown, music, mirroring, output, local backups, sync, printing and kiosk behavior. Select Test camera before choosing a device. Save settings. Fullscreen requires a user gesture. Exit it to manage the booth.
- **Frame Manager** accepts transparent PNGs up to 12 MB, 100–8192 pixels per side and at most 24 megapixels. Original artwork is retained. Transparent region detection uses a downscaled alpha mask. Check every suggested window, especially irregular cutouts. Drag the numbered areas, resize at corners, set coordinates in output pixels, rotate and order slots. Sample or camera preview uses the final canvas compositor. Up to 16 slots are supported. Review before saving. An opaque PNG will hide the photos.
- **Guest sessions** use the selected frame, filter and live preview. Press Take Photo to start the timed sequence. Backgrounding a tab or losing the camera cancels the timer. Reconnect and resume missing shots. Dashboard lists unfinished local captures. The final review permits edits until the guest finishes, downloads, prints or starts a new session. That first action commits a single JPEG. The local PNG option encodes the high-resolution canvas directly. Individual retakes preserve other shots. The inactivity timer runs only after finalization.
- **QR sharing** requires a trusted, cloud-connected station. The QR appears after upload confirmation. By default a random link lasts seven days. Its digest is stored in Postgres. The function issues a three-minute signed URL for one photo. Regenerating a link invalidates its predecessor, though already-issued signed URLs can remain usable briefly. Do not publish guest links or retain unrestricted request logs containing token paths.
- **Printing** uses a dedicated preview and browser dialog. Select matching paper, actual size, zero margins, no headers or footers, and borderless mode when supported. Standard dimensions use 300 pixels per intended inch. The printer driver controls actual margins. Two 600 × 1800 strips fit a 1200 × 1800 sheet. Set copies in the preview and leave driver copies at one to avoid multiplication.
- **Storage** uses a configurable decimal 1 GB estimate. It is an application estimate, not a billing meter. An event with large art assets or many noisy photos may reach limits earlier. Monitor warnings at 80% and 90%. Completed JPEG files and small thumbnails use deterministic session paths. Automatic uploads, manual sync, and retries reuse a session UUID. A failed or offline upload retains its local file. Disabling local backup only removes originals after confirmed upload. Keep the app open for retries. Use Storage to retry failed jobs.
- **Gallery** loads paginated thumbnails, opens full images on demand, and supports exports, link renewal and confirmed deletion. ZIP exports use uncompressed JPEG entries. For a large event, export in batches to fit browser memory. Verify exported files before deleting anything. Deletion removes storage files before deleting the session and its cascading photo row. An interrupted deletion stays queued for retry. Use a single active booth tab per station.

## Verification

```sh
npm run lint
npm test
npm run check-edge
npm run build
npm run integration
```

Edge type checking downloads Deno dependencies on first use. Playwright uses installed Windows Edge or Chromium. If needed run `npx playwright install chromium`. The browser suite runs isolated localhost servers on ports 5186, 5187 and 4186. It uses a simulated camera, a simulated cloud endpoint and production offline caching. The database tests use local PGlite with simulated Supabase roles and storage tables. They do not contact a live project. The deployable build contains no test server.

### Before guests arrive

- Use an unprovisioned phone to check that management and private gallery requests are denied. Test a real invite, replay denial, expiry, revocation and credential rotation.
- Upload a known PNG, compare editor and print crops, change settings, reload, and verify persistence from a second trusted profile. Check bucket access restrictions, cloud uploads, download link expiry, renewal and deletion against the dedicated project.
- Try each real camera, front and rear switching, unplug and reconnect, reverse mirroring, inspect actual resolution, verify sounds and confirm countdown timing under load.
- Capture while offline, reload, reconnect and inspect the gallery for a single uploaded record. Scan a genuine QR from a phone on a different network. Test low disk space, quota warnings and backup recovery.
- Print a physical ruler-checked single and double strip sheet. Rehearse touchscreen fullscreen, kiosk reset and end-of-day export.

The Christmas scene is an original generated illustration. The camera mark is SVG. Fonts ship locally through Fontsource. Sounds are synthesized in Web Audio, including an optional original arrangement of the public-domain Jingle Bells melody.
