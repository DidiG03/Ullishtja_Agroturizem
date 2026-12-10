import { googleReviewsResponse } from '../api/google-reviews.js';
import { buildSitemap } from '../scripts/sitemap-xml.mjs';
import { SECURITY_HEADERS } from './security-headers.js';

const LOCALIZED = new Set(['en', 'it']);

// vercel.json redirects `/?lang=en|it` and `/menu?lang=en|it`. Static
// _redirects cannot match a query string, so those live here.
function languageRedirect(url) {
  const lang = url.searchParams.get('lang');
  if (!LOCALIZED.has(lang)) return null;
  if (url.pathname !== '/' && url.pathname !== '/menu') return null;

  const destination = new URL(url.href);
  destination.pathname = url.pathname === '/' ? `/${lang}` : `/${lang}/menu`;
  destination.searchParams.delete('lang');
  return Response.redirect(destination.toString(), 301);
}

// Asset responses usually already include public/_headers. run_worker_first
// can return the asset binding's response before that file is applied, so
// fill the security headers only when they are missing.
function ensureSecurityHeaders(response) {
  if (response.headers.has('X-Frame-Options')) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const HEALTH_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function unavailableApi(pathname) {
  console.log(JSON.stringify({ event: 'api_not_on_worker', path: pathname }));
  return Response.json(
    {
      success: false,
      error:
        'This API needs PostgreSQL (Prisma) and, for uploads, Vercel Blob. It is not running in the Worker. Set the API_ORIGIN variable to a Node server running server/index.js. See MIGRATION.md.',
    },
    { status: 501, headers: { 'Cache-Control': 'no-store' } }
  );
}

async function proxyApi(request, env) {
  const origin = String(env.API_ORIGIN || '').replace(/\/$/, '');
  if (!origin) return null;

  const incoming = new URL(request.url);
  let target;
  try {
    target = new URL(`${incoming.pathname}${incoming.search}`, origin);
  } catch {
    return Response.json(
      { success: false, error: 'API_ORIGIN is not a valid URL' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    return await fetch(new Request(target, request));
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'api_proxy_failed',
        path: incoming.pathname,
        message: error.message,
      })
    );
    return Response.json(
      { success: false, error: 'API origin request failed' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const redirect = languageRedirect(url);
    if (redirect) return redirect;

    if (url.pathname === '/api/health') {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 200, headers: HEALTH_CORS });
      }
      if (request.method !== 'GET') {
        return Response.json(
          { error: 'Method not allowed' },
          { status: 405, headers: HEALTH_CORS }
        );
      }
      return Response.json(
        {
          status: 'OK',
          timestamp: new Date().toISOString(),
          environment: env.NODE_ENV || 'production',
        },
        { headers: HEALTH_CORS }
      );
    }

    if (url.pathname === '/api/google-reviews') {
      return googleReviewsResponse(request, env);
    }

    if (url.pathname === '/api/sitemap') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return Response.json({ error: 'Method not allowed' }, { status: 405 });
      }
      return new Response(request.method === 'HEAD' ? null : buildSitemap(), {
        status: 200,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const proxied = await proxyApi(request, env);
      return proxied || unavailableApi(url.pathname);
    }

    return ensureSecurityHeaders(await env.ASSETS.fetch(request));
  },
};
