# KKC Photo Booth

A React and Vite photo booth for the KKC Christmas Party. The welcome screen opens without an account. Local capture, retakes, composition, downloads and browser printing work without a cloud connection. Supabase adds private backups, cross-device gallery access for administrators, and expiring guest links.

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

The station opens **Settings** in your default browser using a one-time local link. If no tab opens, use the full **One-time local Settings link** printed in the terminal, including the `#setup=` part. Keep it private. If a different browser already used the link, restart the station with that browser set as the default, or set `BROWSER=none` before starting and open the new link manually. The plain localhost address alone will not pair a new browser.

Create an administrator password when prompted. Local station mode stores a separate salted password verifier in this browser profile. Use the gear on the welcome screen to return to Settings. Keep using the same browser profile, hostname and port. This development-only setup works on the loopback interface and grants no Supabase access. Production ignores the local marker. Do not expose the Vite server to the network.

### Production bundle

```sh
npm run build
npm run preview
```

The build emits `dist/`, the manifest, an auto-registered service worker and precached scripts, styles, fonts and artwork. Open the production site online, let the worker finish installing, reload, and test an offline refresh before the party. Offline data is specific to an origin and browser profile. Changing from localhost to a Vercel URL starts with separate storage. Use a persistent profile and keep disk space available. Avoid private windows, clearing website data or switching browsers mid-event.

## Connect Supabase

Follow the [Dashboard and Vercel setup guide](supabase/README.md) after authorizing deployment. [supabase/setup.sql](supabase/setup.sql) contains the complete SQL Editor script. It includes both migrations. SQL alone cannot deploy the Edge Function.

The frontend reads only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Keep both empty for standalone local operation, or run `npm run station` to force a local-only test. Use `npm run dev` with the cloud configuration to rehearse the actual integration. Keep the local demo and live event in separate browser profiles so local test photos never enter a real station's queue.

## Provision a trusted cloud station

On an operator-controlled computer, run the following command with the deployed origin.

```sh
npm run invite -- https://your-event.vercel.app
```

Run the generated **SQL line only** in the dedicated project's SQL editor. It inserts a hash and a ten-minute expiry. Open the printed setup URL once in the station's persistent browser profile. Keep the link private. The code travels in the URL fragment and is removed before redemption. The function consumes it atomically, creates a 256-bit device secret, stores its SHA-256 digest and returns the secret once. The browser wraps it using a non-exportable AES-GCM key in IndexedDB. A device is valid for 90 days by default.

Open Settings or `/dashboard` on any device with internet access. Set a shared administrator password of 12–128 characters on first use. To protect initial setup, use the existing station or enter an unused organizer code from the private invite link. Entering just the code in the setup form consumes it without registering that browser. Afterwards any browser can unlock management with the password alone. Guests can take photos without a password.

Each browser holds an independent administrator session in memory. Management locks after 15 minutes without activity, on reload, on return to the booth or when **Lock management** is pressed. **Settings → Change administrator password** revokes all administrator sessions on the server. A trusted station can recheck its last verified password locally for up to 15 minutes after online unlock if it goes offline. Only local copies are accessible offline. Reconnection requires server verification before management edits sync. Revocation cannot erase downloaded files or immediately reach an offline device.

In **Settings → Trusted photobooth devices**, create a private one-use link to authorize a station for automatic photo uploads, or revoke an existing station. Pairing is independent of unlocking management. Supervise access to the workstation and protect the browser profile. A compromised device can read local data.

Find the station and revoke its credential in the SQL editor when necessary.

```sql
select id,device_name,is_active,expires_at,last_used_at from public.trusted_devices;
update public.trusted_devices set is_active=false where id='REPLACE_WITH_DEVICE_UUID';
```

To rotate, provision a fresh invite in the same profile and revoke the old device row by its previous ID. Preserve the profile until queued uploads are confirmed. A fresh profile can retrieve cloud images and renew links, but cannot recover another browser's unsynced files or original link secrets.

## Operate the booth

- **Settings synchronization** checks the server revision every 30 seconds while visible and on reconnection. The current guest keeps the settings and frames from the start of the session. Camera selection, preferred aspect ratio, orientation, resolution, mirror, fullscreen on start, local retention and default paper settings stay on the device. Choose 480p through 4K as a preference and check the connected resolution. Browser and hardware support determine the actual size. An unsaved Settings draft stays in this browser. On a version conflict, record your pending changes, choose **Use latest shared settings** in Storage, then reapply your edits. This conflict check requires the updated booth function.
- **Settings** controls event text, uploaded artwork, theme, camera, countdown, music, mirroring, output, local backups, sync, printing and kiosk behavior. Under **Camera → Default camera**, choose the camera for this station and click **Save Settings**. Use **Test camera** to grant permission or check the preview. Each browser remembers its own selection across sessions and cloud sync. If the chosen camera is disconnected, the booth temporarily uses an available camera and tries the saved one again next session. Fullscreen requires a user gesture. Exit it to manage the booth.
- **Mobile camera** lets guests tap **Back camera** or **Front camera** below the live preview on supported phones and tablets. The selection stays with the current session through filters and retakes. The next guest starts with the station default. Rear shots start with mirroring off. Camera switching is disabled during the countdown and capture.
- **Raw Photo (No Frame)** is the default. With no enabled custom PNGs the booth opens the camera directly. It saves the complete video frame delivered by the selected camera as a lossless PNG in IndexedDB before composition. The browser and camera determine the actual resolution. Mirror preview affects only the display in Raw mode. Raw downloads use the captured PNG or a full-size JPEG conversion. No automatic filters or captions are applied. The print driver may add its own margins.
- **Custom Frames** includes all seven Pascua de Navidad designs alongside uploaded frames. The Christmas artwork ships with the booth and works offline. In Frame Manager, use **Restore hidden Pascua de Navidad frames** to bring back disabled or removed Christmas designs. Under **Settings → Capture mode**, choose the preferred option. Skip selection starts directly in that mode. With switching enabled, use Back or Change Frame to pick another option. Missing or disabled preferences fall back to Raw Photo. Choose **Add Custom Frame** or drop one or more PNGs. Review each draft in sequence, name it, check the detected dimensions and slots, preview, then choose **Save frame**. Each upload gets a separate ID even when filenames match. Unfinished drafts can be resumed in Frame Manager. After a cloud edit, check Storage Management for pending uploads before switching devices.
- **Frame Manager** accepts transparent PNGs up to 12 MB, 100–8192 pixels per side and at most 24 megapixels. Original artwork is retained. Transparent region detection uses a downscaled alpha mask. Check every suggested window, especially irregular cutouts. Drag the numbered areas, resize at corners, set coordinates in output pixels, rotate and order slots. Sample or camera preview uses the final canvas compositor. Up to 16 slots are supported. Review before saving. Fully opaque PNGs are rejected.
- **Guest sessions** keep unedited frames in a temporary draft for retakes. Finish, download, print or start a new session to finalize. On a trusted station, **Settings → Storage** independently controls saving original PNGs locally (on), uploading originals (on for new configurations, existing opt-outs respected), saving framed output (on), framed uploads (on) and guest downloads of each kind (on). These choices apply to new captures. The gallery lists each retained original separately from the composed JPEG. ZIP exports under `KKC-Christmas-Photos/` use `Raw Photos/`, `Framed Photos/` and, where needed, `Unclassified/` for legacy files. Discarding a draft or retaking a shot replaces that temporary capture. Unsynced uploads stay on the station.
- **Raw uploads** use a full-resolution JPEG copy at quality 0.98. The station retains the lossless camera PNG by default. No filter, mirror or frame is applied to the upload. Previously queued PNG uploads remain supported. A file over 12 MB, over 24 megapixels or outside 100–8192 pixels per side stays local with a sync error. Check disk space frequently. Disabling framed backups after sync never deletes an original marked for local retention. Keep management unlocked until settings and frame changes sync. Queued management changes resume on the next online unlock. Photo sync works while management is locked.
- **QR sharing** requires a trusted, cloud-connected station. Enable uploads and guest downloads for the corresponding output to get a QR code. Each code appears after upload confirmation and grants access to one file. Raw mode needs **Upload raw photos to Supabase** enabled. Download controls do not prevent a guest from photographing a screen or saving a file already received. By default a random link lasts seven days. Its digest is stored in Postgres. The function issues a signed URL for one final photo for at most 90 seconds. New links put the token in the URL fragment. Anyone with the link can view this specific image until expiry or renewal. Regenerating a link invalidates its predecessor, though already-issued signed URLs can remain usable briefly. Do not publish guest links or retain unrestricted request logs containing token paths.
- **Printing** uses a dedicated preview and browser dialog. Select matching paper, actual size, zero margins, no headers or footers, and borderless mode when supported. Standard dimensions use 300 pixels per intended inch. The printer driver controls actual margins. Two 600 × 1800 strips fit a 1200 × 1800 sheet. Set copies in the preview and leave driver copies at one to avoid multiplication.
- **Storage** uses a configurable decimal 1 GB estimate. It is an application estimate, not a billing meter. An event with large art assets or many noisy photos may reach limits earlier. Monitor warnings at 80% and 90%. Raw and framed JPEGs and small thumbnails use distinct session paths. Automatic uploads, manual sync, and retries reuse a session UUID. A failed or offline upload retains its local file. Keep the app open for retries. A full cloud budget pauses automatic photo uploads. Resolve the quota and use **Retry sync** in Storage. Export unsynced images before making changes to the browser profile. If local storage fills too, download directly before leaving review. A memory-only photo cannot survive closing the tab.
- **Gallery** loads paginated thumbnails, opens full images on demand, and supports exports, link renewal and confirmed deletion. ZIP exports preserve the saved file formats. Large exports split at roughly 64 MiB of input per archive. A single larger image stays intact. Allow multiple downloads if prompted. Cancel stops the remaining work. Check every part before closing the booth. Verify exported files before deleting anything. Select a tab, then **Filters** to narrow the list. **Select all** selects matching photos across pages. **Export** downloads all photos or one type regardless of filters. Open a thumbnail to navigate between the originals and final photo. Confirm deletion for the selected files only. Other photos in the session remain available. Deleting in the cloud cannot erase a backup on another device. Use a single active booth tab per station.

## Verification

```sh
npm run lint
npm test
npm run check-edge
npm run test-edge
npm run build
npm run integration
```

Edge type checking downloads Deno dependencies on first use. Playwright uses installed Windows Edge or Chromium. If needed run `npx playwright install chromium`. The browser suite runs isolated localhost servers on ports 5186, 5187 and 4186. It uses a simulated camera, a simulated cloud endpoint and production offline caching. The Edge tests run Deno and the Supabase SDK against simulated HTTP responses without network permission. The database tests use local PGlite with simulated Supabase roles and storage tables. They do not contact a live project. The deployable build contains no test server.

### Before guests arrive

- Use an unpaired phone to verify the password gate, remote access after unlocking and denial of automatic guest uploads. Test a real invite, replay denial, expiry, revocation and credential rotation.
- Upload a known PNG, compare editor and print crops, change settings, reload, and verify persistence from a second administrator session. Check bucket access restrictions, cloud uploads, download link expiry, renewal and deletion against the dedicated project.
- Try each real camera, front and rear switching, unplug and reconnect, reverse mirroring, inspect actual resolution, verify sounds and confirm countdown timing under load.
- Capture while offline, reload, reconnect and inspect the gallery for a single uploaded record. Scan a genuine QR from a phone on a different network. Test low disk space, quota warnings and backup recovery.
- Print a physical ruler-checked single and double strip sheet. Rehearse touchscreen fullscreen, kiosk reset and end-of-day export.

The Christmas scene is an original generated illustration. The camera mark is SVG. Fonts ship locally through Fontsource. Sounds are synthesized in Web Audio, including an optional original arrangement of the public-domain Jingle Bells melody.

See [production readiness report](PRODUCTION-READINESS.md) for benchmarks, regression coverage, remaining hardware checks and rollout instructions.
