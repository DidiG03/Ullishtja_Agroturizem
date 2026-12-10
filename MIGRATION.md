# Move ullishtja-agroturizem.com to Cloudflare Workers

The site is a Create React App (`react-scripts build` → `build/`). `scripts/prerender.js` writes one HTML file per public route (`/`, `/en`, `/it`, `/menu`, `/en/menu`, `/it/menu`), plus `404.html`, `admin-login.html`, and `dashboard.html`. It is not a Next.js app. The old `opennextjs-cloudflare` scripts have been removed.

`wrangler.jsonc` publishes that `build/` directory as Worker static assets.

- `html_handling: drop-trailing-slash` matches `vercel.json` (`cleanUrls`, `trailingSlash: false`). A request for `/en` serves `en.html`.
- Unknown URLs serve `404.html` with status 404. That file is the React not-found screen. Falling back to `index.html` would return the Albanian homepage with status 200, which this build was written to avoid. Direct loads of `/en`, `/it`, `/menu`, `/admin-login`, and `/dashboard` still work because each route has its own HTML file and React Router runs inside it.
- `public/_headers` is copied into the build and carries the `vercel.json` security and cache headers.
- `public/_redirects` carries the permanent `/blog` and `/blog/*` redirects to `/`.
- `worker/index.js` runs first for `/`, `/menu`, and `/api/*`. It sends `/?lang=en` and `/?lang=it` to `/en` and `/it` (and the same for `/menu`) with status 301. `_redirects` cannot match a query string.

## Commands

```bash
npm run preview   # production build, then wrangler dev
npm run deploy    # production build, then wrangler deploy
```

`npm run deploy` does not attach the domain. Deploy once, open the `*.workers.dev` URL, and only then add the custom domains below. The first deploy must not replace the live DNS records.

`compatibility_date` is `2026-10-08` because that is the newest date the workerd binary in Wrangler 4.147.0 will start. Raise it when Wrangler is upgraded.

Do not put secrets in `wrangler.jsonc`, `.dev.vars` committed to git, or the command line. `.dev.vars` is gitignored. `.dev.vars.example` lists the names.

## Environment variables

Names only. Copy the values from the Vercel project (`ullishtja-agroturizem`). Do not invent new ones.

**Build time** (Create React App inlines `REACT_APP_*` into the JavaScript bundle; set them in the shell or in Workers Builds before `npm run build`):

- `REACT_APP_CLERK_PUBLISHABLE_KEY`
- `REACT_APP_ADMIN_USER_IDS`
- `REACT_APP_GOOGLE_PLACE_ID`
- `REACT_APP_GA_TRACKING_ID`
- `REACT_APP_ENABLE_ANALYTICS`
- `REACT_APP_USE_REAL_REVIEWS`
- `REACT_APP_VERCEL_ANALYTICS_DEBUG`
- `REACT_APP_VERCEL_SPEED_INSIGHTS_DEBUG`

`REACT_APP_API_URL` and `REACT_APP_USE_PRODUCTION_API` are for local `npm start` only. Production calls same-origin `/api`.

The menu pages embed the live menu while it is still reachable. Build before the Vercel API is turned off, or set `PRERENDER_MENU_URL` to a host that still serves `GET /api/menu-complete`. If that fetch fails, the pages are still written and the browser loads the menu from the API later.

**Worker secrets** (dashboard, or `npx wrangler secret put <NAME>`). Copy the values from the Vercel project. Do not invent new ones.

Database and admin. Production is Neon Postgres. The checked-in migration script calls the production URL "the current Neon connection string", and `example.env` shows the same kind of `postgresql://` URL (not `prisma://` Accelerate and not Supabase). The Worker uses `@prisma/adapter-neon`, which speaks Neon's WebSocket driver and still supports the interactive transactions the menu import uses. `connection_limit` and `pool_timeout` on the URL are Prisma engine settings and are removed before the driver sees the string.

Two Prisma settings are required on Workers, and both are covered by `src/lib/prisma.worker.test.js`:

- Prisma 6.10.1 ignores the adapter unless `generator` in `prisma/schema.prisma` sets `previewFeatures = ["driverAdapters"]`. Without that line, `new PrismaClient({ adapter })` still uses the Rust engine and every database route returns 500.
- A Prisma client must not be reused across Worker requests, including two requests in flight in the same isolate. The Neon socket belongs to the request that opened it, and another request fails with `Cannot perform I/O on behalf of a different request`. `callHandler` runs each request inside `runWithPrismaClient()`, which stores that request's client in `AsyncLocalStorage`. Clearing one module-level variable at the start of a request is not enough, because the other request would still be using it.

- `DATABASE_URL` — the Vercel `DATABASE_URL` (postgresql://)
- `CLERK_SECRET_KEY` — Vercel `CLERK_SECRET_KEY`
- `ADMIN_USER_IDS` — Vercel `ADMIN_USER_IDS` (comma-separated Clerk user ids). This is separate from the build-time `REACT_APP_ADMIN_USER_IDS`

Google reviews. If these are unset, `/api/google-reviews` returns the same mock quotes the Vercel function returns when it is unconfigured.

- `GOOGLE_BUSINESS_ACCOUNT_ID`
- `GOOGLE_BUSINESS_LOCATION_ID`
- `GOOGLE_OAUTH_CLIENT_ID`
- `GOOGLE_OAUTH_CLIENT_SECRET`
- `GOOGLE_OAUTH_REFRESH_TOKEN`
- `GOOGLE_PLACE_ID` (or the build-time `REACT_APP_GOOGLE_PLACE_ID`)
- `GOOGLE_PLACES_API_KEY`
- `GOOGLE_REVIEWS_MAX` (optional, default 50)

**R2 binding, not a secret.** `wrangler.jsonc` binds `UPLOADS` to the bucket `ullishtja-uploads`. Create that bucket in the Cloudflare dashboard (or `npx wrangler r2 bucket create ullishtja-uploads`) before the first real deploy. Do not put the bucket contents in git. New uploads are served at `/uploads/…`.

The one-off copy script also needs an R2 S3 API token and the Vercel Blob token. The Worker itself does not read these:

- `BLOB_READ_WRITE_TOKEN` — from Vercel, so the script can list and download existing blobs
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_ENDPOINT` — `https://<account-id>.r2.cloudflarestorage.com`
- `R2_BUCKET` (optional, defaults to `ullishtja-uploads`)

**Not used by the Worker.** Leave them on Vercel only if you still run the local Node scripts (`server/index.js`, admin user creation):
- `ALLOWED_ORIGINS`
- `PORT`
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_WHATSAPP_NUMBER`
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_BUSINESS_ACCOUNT_ID`
- `WHATSAPP_WEBHOOK_URL`
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD`
- `ADMIN_FIRST_NAME`
- `ADMIN_LAST_NAME`

`@vercel/analytics` and `@vercel/speed-insights` stop receiving data after the move. Use Cloudflare Web Analytics if you still want page views.

## APIs

The Worker runs the same handlers as Vercel. There is no separate Node host and no `API_ORIGIN` proxy.

| Path | Behavior |
| --- | --- |
| `GET /api/health` | Health check |
| `GET /api/google-reviews` | Google reviews, cached for one day when the call succeeds |
| `GET /sitemap.xml` and `GET /api/sitemap` | The sitemap written at build time |
| `/api/menu-complete` | Public menu read; admin writes. Same handler as Vercel |
| `/api/reservations` and `/api/reservations-complete` | Admin-only, same handler |
| `/api/blog` | Same handler |
| `POST /api/blog/upload` | Stores the image in R2 and returns `/uploads/blog/…` |
| `/api/creator-videos` | Same list/create/update/delete handler |
| `POST /api/creator-videos?resource=upload` | Stores a video up to 80 MB in R2 |
| `/api/creator-videos?resource=multipart` | R2 multipart upload for larger clips, up to 1 GB |
| `/api/pos` and `/api/pos-menu` | Same POS handler (the old rewrite) |
| `GET /uploads/…` | The object in the `ullishtja-uploads` bucket |

`sharp` does not run in Workers, so blog images are stored as uploaded instead of re-encoded. `formidable` is not used on the Worker; multipart bodies are read with `request.formData()`, and large videos are uploaded in parts so a single request stays under Cloudflare's body limit. A single request on a Free or Pro zone cannot carry a 1 GB video.

Existing `blob.vercel-storage.com` URLs stay in the database until you run the copy. After Vercel pauses, those public URLs can stop working. `scripts/migrate-blob-to-r2.mjs` lists every Blob, copies it into `ullishtja-uploads` under the same path, and with `--rewrite` points the database at `/uploads/…`, which this Worker serves. It reads `.env.migrate` and is not run by the build.

The 24 blobs are already in R2. Their keys are the pathnames with leading slashes removed, all from `https://8bnkism1egh4p3gu.public.blob.vercel-storage.com`. Rewriting the database does not need the R2 credentials.

```bash
node scripts/migrate-blob-to-r2.mjs                 # copy files (Blob token + R2 credentials)
node scripts/migrate-blob-to-r2.mjs --dry-run       # print row counts, write nothing (DATABASE_URL only)
node scripts/migrate-blob-to-r2.mjs --rewrite-only  # point stored URLs at /uploads/… (DATABASE_URL only)
```

The public reservation form in `src/App.js` is commented out. The contact section is a WhatsApp link, not a POST. There is no cron and no image-optimization route.

## Custom domains and DNS

The domain is registered at GoDaddy. DNS is already on Cloudflare. The nameservers are `monroe.ns.cloudflare.com` and `johnathan.ns.cloudflare.com`. Do not change nameservers at GoDaddy.

Checked from public DNS on 10 Dec 2026:

- Apex `A` `216.198.79.1` (Vercel)
- `www` `CNAME` `cname.vercel-dns.com` (Vercel)

Cut-over is attaching the Worker custom domains `ullishtja-agroturizem.com` and `www.ullishtja-agroturizem.com` (Workers dashboard → the Worker → Settings → Domains & Routes → Add → Custom domain, or `npx wrangler domains add`). Cloudflare then replaces those two Vercel records with proxied records for the Worker and issues the certificate. Accept that replacement only for the apex `A` and the `www` `CNAME`.

**Mail must keep working.** `hi@ullishtja-agroturizem.com` is delivered by GoDaddy / SecureServer. Attaching the custom domains does not require copying the zone to a new DNS host, but the dashboard step that replaces the Vercel records must not delete or edit any mail record. After the change, confirm these are still present, byte for byte:

- `MX` `0` `smtp.secureserver.net`
- `MX` `10` `mailstore1.secureserver.net`
- `TXT` `@` `v=spf1 include:secureserver.net -all`
- `TXT` `_dmarc` `v=DMARC1; p=quarantine; adkim=r; aspf=r; rua=mailto:dmarc_rua@onsecureserver.net;`
- `TXT` `@` the existing `google-site-verification=...` value
- `TXT` `@` the existing `twilio-domain-verification=...` value
- `CNAME` `email` → `email.secureserver.net`

No DKIM `TXT` showed up on the usual `_domainkey` names in public DNS. If the Cloudflare DNS table has any record whose name contains `_domainkey` or `dkim`, leave the name and the value exactly as they are. Do not add a new DKIM record and do not delete one.

Also leave `CNAME` `clerk` → `frontend-api.clerk.services` in place. Admin sign-in uses it. It is not a mail record, and the custom-domain step should not touch it.

Send a message to `hi@ullishtja-agroturizem.com` after the cut-over and confirm it arrives. Then remove the domain from the Vercel project.
