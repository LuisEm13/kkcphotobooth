# KKC Photo Booth · Supabase and Vercel setup

These steps are for the event organizer after deployment approval. The frontend runs without accounts. Any browser can open the administrator password form. An unlocked admin can manage settings, devices, frames and gallery photos. Only a paired booth can automatically upload guest photos. Other browsers can use the camera locally, see enabled artwork and redeem a guest link. No Supabase Auth providers, anonymous sign-ins or user accounts are needed.

## Upgrade an existing KKC installation

1. Back up the project and pause captures during the upgrade. For a project already on migration 004, run only [005 remote gallery](migrations/202612140005_remote_gallery.sql) in SQL Editor, or use the full [setup.sql](setup.sql) for a repeatable install.
2. Deploy the updated `booth` function from this directory's project as described in step 3. Then publish the frontend and reopen all tabs to pick up the new service worker. Keep IndexedDB intact.
3. Verify an existing password on two different devices. Lock one, confirm the other remains unlocked, and check that an unpaired browser cannot upload guest photos. The migration preserves passwords, station credentials, gallery objects and download links. It does not move existing files. Old rows without reliable classification remain in **All Photos** as **Unclassified**.
4. Review **Settings → Storage**. Raw uploads default to on when unset. If this event already saved an opt-out, enable **Upload raw photos to Supabase** to start uploading new originals. Verify storage and usability before reopening the booth.

## 1. Confirm the project and keys

1. Open the [Supabase Dashboard](https://supabase.com/dashboard) and select a dedicated KKC Photobooth project. Check the organization, project name and project reference under **Project Settings → General**. Do not use a project containing unrelated tables or buckets named `photos`, `assets` or `frames`.
2. Use **Connect** to obtain the project URL. Open **Project Settings → API Keys** and copy the publishable key starting with `sb_publishable_`. If needed, create a publishable key in the new API keys section. See [Supabase API keys](https://supabase.com/docs/guides/api/api-keys).
3. Check the two values in the project root's ignored `.env.local` file. Use the published project URL, not a Dashboard URL. Do not copy over an existing configuration. The build validates the URL and key format.

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
```

4. Under **Integrations → Data API** or **Project Settings → Data API**, make sure the Data API is enabled with the `public` schema exposed. The function uses PostgREST. The migration explicitly grants the service role access while denying browser roles.
5. Keep all service role and secret keys out of Vite, Git and Vercel frontend variables. The Edge runtime uses its own [server-side environment](https://supabase.com/docs/guides/functions/secrets). The client sends the publishable key in the `apikey` header. A publishable key grants no organizer privileges.

## 2. Create the database and private buckets

1. Open **SQL Editor → New query**. Paste the entire [setup.sql](setup.sql) file, from the opening comment through the final `commit;`. Run it once as the project owner. The script uses one transaction. If a statement fails, fix the reported problem before retrying.
2. This is the complete SQL Editor route. It includes all five migrations, keeps existing KKC records on repeat runs and reapplies the bucket privacy settings. Do not also apply the initial migration over an existing database. If using CLI migrations instead, start from an empty dedicated project and apply the files in **migrations** in order. For a project already managed by CLI with the initial migration applied, use only the pending upgrade. The SQL Editor does not maintain CLI migration history.
3. Under **Table Editor**, expect an empty `frames` table on a new installation. Raw Photo is an application mode. The reserved IDs for Raw Photo and the seven retired layouts cannot be used by uploads. Existing photos retain their names. The fourth migration adds the RLS-protected `booth_admin` table, per-device management sessions, original photo metadata and private PNG support. The fifth migration moves session validation to independent administrator tokens and adds per-photo reservations, photo classification and configuration revisions. Check RLS on all eleven tables. The app saves the raw preference in `settings.additional_settings.frame` with a null frame foreign key. Apply the SQL and update the booth Edge Function and frontend together during a maintenance window.
4. Under **Storage → Buckets**, check that **frames**, **photos** and **assets** are private. Keep them private. The Edge Function provides short-lived access to enabled frame PNGs and event artwork. Do not add browser upload or gallery listing policies. The script adds a restrictive policy to the existing Supabase `storage.objects` table. See [Storage access control](https://supabase.com/docs/guides/storage/security/access-control).
5. In Storage settings, check that the project file-size limit is at least 12 MB if you intend to use the full per-file allowance. The app limits artwork and final prints to 12,000,000 bytes per file and 24 megapixels. It caps thumbnails and optional individual JPEGs at 1,000,000 bytes each and the complete multipart request at 25,000,000 bytes.

Optional read-only verification in SQL Editor follows.

```sql
select tablename, rowsecurity from pg_tables
where schemaname='public' order by tablename;
select count(*) as frame_count from public.frames;
select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id in ('photos','frames','assets');
select has_table_privilege('anon','public.photos','select') as guest_gallery,
       has_table_privilege('authenticated','public.frames','update') as browser_edit;
```

Expect both permission checks to return false.

## 3. Configure and deploy the Edge Function

1. Open **Edge Functions → Secrets**. Add `BOOTH_ORIGINS` with the exact origins allowed to call the function, separated by commas. For example, use `https://your-event.vercel.app,http://localhost:5173` for rehearsal. Include protocol and local port, omit trailing slashes and paths, and remove localhost after rehearsal. Add each permitted deployment origin explicitly. Wildcards are not supported.
2. The hosted function reads `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEYS` and the default key in `SUPABASE_SECRET_KEYS`. If the hosted project lacks the publishable key map, add `BOOTH_PUBLISHABLE_KEY` in Edge secrets with the same publishable key as Vite. The function falls back to the runtime-provided service role key if no default server secret is present. Never put a private key into `BOOTH_PUBLISHABLE_KEY`.
3. Deploy the function named **booth** from the project root using an authorized Supabase CLI. Verify the project reference before running the command.

```sh
supabase functions deploy booth --project-ref YOUR_KKC_PROJECT_REF --no-verify-jwt
```

Alternatively, under **Edge Functions → Deploy a new function → Via Editor**, create **booth**, add [index.ts](functions/booth/index.ts), [handler.ts](functions/booth/handler.ts), [password.js](functions/booth/password.js) and [validation.js](functions/booth/validation.js) as sibling files with the supplied contents, then deploy. If the editor cannot add sibling files, use the CLI. Under function settings, ensure **Verify JWT with legacy secret** is off for **booth**. This matches [config.toml](config.toml). No other function needs to change.

4. The [Edge Function authentication guide](https://supabase.com/docs/guides/functions/auth) describes the gateway setting. This handler checks origins, publishable keys, rate limits, device permissions and individual photo tokens itself. Management uses the shared password and a short-lived administrator session. Automatic uploads use a separate device credential.
5. Check **Edge Functions → booth → Logs** after rehearsal. A bare GET or Dashboard invocation without the expected origin, headers and multipart form will fail by design. Test with the app.

## 4. Configure Vercel

1. In Vercel open **Project Settings → Environment Variables**. Set the two `VITE_` values from step 1 for the intended environment. Use the same project as the deployed function.
2. Use the Vite preset, project root, Node 24, `npm run build` and output directory `dist`. The checked-in [vercel.json](../vercel.json) handles SPA routes, including direct guest downloads.
3. After approval, deploy or rebuild following environment changes. Use the same final HTTPS origin for the station, `BOOTH_ORIGINS` and guest links. A phone cannot reach the booth laptop through its own localhost. Avoid a password-protected preview domain for QR downloads.

## 5. Pair the organizer station once

1. On an operator-controlled computer run `npm run invite -- https://your-event.vercel.app`. For a cloud-connected local rehearsal use `npm run dev` and pass its exact localhost origin instead. The separate `npm run station` command deliberately runs in local-only mode.
2. Copy only the generated INSERT statement into the dedicated project's SQL Editor and run it. It stores a SHA-256 hash of a random setup token.
3. Open the printed one-time setup URL on the booth computer within ten minutes using the persistent event browser profile. Do not send the link to guests. The URL fragment is removed and the code is consumed on first use. The station receives a random credential valid for 90 days. Only its digest is stored server-side.
4. Open Settings. On first use, choose a shared password on the paired station or enter the unused organizer code in the first-time password form from any other browser. The code is the 64-character value after `#setup=`. Subsequent online unlocks use only the password. Open **Settings → Trusted photobooth devices** to add or revoke upload stations. **Change administrator password** revokes all active server sessions. Each unlocked session locks after 15 idle minutes. The offline fallback is limited to recently verified trusted stations. See [administrator access](../README.md#provision-a-trusted-cloud-station).
5. In **Settings → Storage**, confirm raw and framed uploads, guest download options and local retention. Keep originals locally for lossless PNGs. New uploads use full-resolution JPEG copies for raw photos, and configurable JPEG quality for framed photos. Each file has its own token and thumbnail. Check the **Storage Management** estimates for raw, framed, custom frames and other assets.
6. The paired browser is trusted. Supervise access, keep guests in kiosk mode and protect the operating system profile. Fullscreen alone is not a security boundary. To rotate or revoke a station, see [device management](../README.md#provision-a-trusted-cloud-station). Revocation cannot erase local copies from a lost device.

## 6. Rehearse and check privacy

1. Upload a transparent PNG on the paired station. Confirm its resolution, transparency and frame windows in preview. Check **Storage → frames** for `<frame UUID>/<version UUID>/frame.png` and its thumbnail. Verify that uploading the same filename twice creates two records. Selecting Raw Photo should create no artwork or frame row. An unpaired phone should see enabled frames, then gain gallery and editor access only after password verification.
2. Complete a session and press **Finish & get QR code**. Check the `photos` bucket for `framed/<session UUID>/<photo UUID>.jpg` for a framed photo or `raw/<session UUID>/<photo UUID>.jpg` for an original, with `<photo UUID>.thumb.jpg` beside each file. Verify one shared `session_id` and distinct photo IDs. A three-shot strip should produce three raw photos and one framed photo. Check that the session is completed, the file sizes match and only a digest appears in the download token column.
3. Scan the QR from a separate phone. Treat the link as private. Anyone given the link can download that one final photo. Links expire after seven days by default. The signed URL is valid for at most 90 seconds. Use **Renew QR** to replace a guest link. A URL already issued may remain valid until its short expiry. Multiple scans are limited per IP and token. A recipient can still copy a downloaded photo.
4. Disconnect the station, complete another session and reconnect. Confirm the pending job syncs once. Reopen the gallery and try an organizer ZIP export. Check actual usage in Supabase as well as the station's storage estimate. A partial upload retains reserved space until successful retry or confirmed deletion. No automatic deletion frees space.
5. A 401 generally means that the station needs a fresh invite. For 403, check the exact origin, public key and device permissions. For 409, check pending settings and retry after the upload lease expires. For 413, reduce the file or output dimensions. For 429, wait a minute. For 507, verify backups and free space before retrying. Local photos remain available if cloud sync fails.
