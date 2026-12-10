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

**Worker variables** (dashboard, or `npx wrangler secret put <NAME>`). Used by `/api/google-reviews`. If the Google names are unset, that route returns the same mock quotes the Vercel function returns when it is unconfigured.

- `GOOGLE_BUSINESS_ACCOUNT_ID`
- `GOOGLE_BUSINESS_LOCATION_ID`
- `GOOGLE_OAUTH_CLIENT_ID`
- `GOOGLE_OAUTH_CLIENT_SECRET`
- `GOOGLE_OAUTH_REFRESH_TOKEN`
- `GOOGLE_PLACE_ID`
- `GOOGLE_PLACES_API_KEY`
- `GOOGLE_REVIEWS_MAX` (optional, default 50)

`API_ORIGIN` is optional. See the API section.

**Still required only if you run the Node API** (`server/index.js` / the old Vercel functions). Not read by the static Worker:

- `DATABASE_URL`
- `CLERK_SECRET_KEY`
- `ADMIN_USER_IDS`
- `ALLOWED_ORIGINS`
- `BLOB_READ_WRITE_TOKEN`
- `NODE_ENV`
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

These routes do not need the database and are served by the Worker:

| Path | Behavior |
| --- | --- |
| `GET /api/health` | Same JSON health check as `api/health.js` |
| `GET /api/google-reviews` | Same Google Business Profile / Places / mock fallback as `api/google-reviews.js` |
| `GET /sitemap.xml` | Static file written at build time |
| `GET /api/sitemap` | Same XML as `/sitemap.xml` (the old rewrite) |

`/blog` redirects are static. The public reservation form in `src/App.js` is commented out. The contact section is a `https://wa.me/355684090405` link, not a POST. Admin login, the dashboard, menu editing, blog upload, creator-video upload, and POS are forms that call `/api`.

These Vercel functions use Prisma against PostgreSQL. Uploads also use Vercel Blob, `formidable`, and `sharp`. That stack does not run inside a Worker (the Prisma engine and `sharp` are native, and Blob is a Vercel API). They are not rewritten as Worker code.

- `api/menu-complete.js` (public menu read and admin writes)
- `api/reservations-complete.js` (also mounted at `/api/reservations`)
- `api/blog.js` and `api/blog/upload.js`
- `api/creator-videos.js`
- `api/pos.js` (Vercel rewrites `/api/pos-menu` here; `server/vercelRoutes.js` already mounts both paths on the Node server)

Minimal alternative: keep using that Node server. `server/index.js` already mounts the same handlers for local development. On a Node host that can reach `DATABASE_URL` (and `BLOB_READ_WRITE_TOKEN` for uploads):

```bash
npm run server:prod
```

Then set the Worker variable `API_ORIGIN` to that origin, with no path (`https://your-node-host.example`). The Worker proxies every `/api/*` request it does not handle itself. Leave `API_ORIGIN` unset and those routes return HTTP 501 JSON. The public menu still shows the copy embedded at build time when the refetch fails. Creator videos and the admin dashboard do not, until the proxy is set.

There is no cron, middleware, or image-optimization route in this repo.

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
