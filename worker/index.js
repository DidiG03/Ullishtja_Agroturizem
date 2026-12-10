import { googleReviewsResponse } from '../api/google-reviews.js';
import { buildSitemap } from '../scripts/sitemap-xml.mjs';
import { applyWorkerEnv, callHandler } from './call-handler.js';
import { handleBlogUpload, handleCreatorUpload, isCreatorUpload, serveUpload } from './r2-storage.js';
import { SECURITY_HEADERS } from './security-headers.js';
import menuHandler from '../api/menu-complete.js';
import reservationsHandler from '../api/reservations-complete.js';
import blogHandler from '../api/blog.js';
import creatorVideosHandler from '../api/creator-videos.js';
import posHandler from '../api/pos.js';

const API_HANDLERS = {
  '/api/menu-complete': menuHandler,
  '/api/reservations-complete': reservationsHandler,
  '/api/reservations': reservationsHandler,
  '/api/blog': blogHandler,
  '/api/creator-videos': creatorVideosHandler,
  '/api/pos': posHandler,
  '/api/pos-menu': posHandler,
};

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

async function routeDatabaseApi(request, env) {
  applyWorkerEnv(env);
  const url = new URL(request.url);
  if (url.pathname === '/api/blog/upload') return handleBlogUpload(request, env);
  if (url.pathname === '/api/creator-videos' && isCreatorUpload(request, url)) {
    return handleCreatorUpload(request, env);
  }
  const handler = API_HANDLERS[url.pathname];
  if (!handler) {
    return Response.json({ success: false, error: 'Not found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  return callHandler(handler, request);
}

function reviewsCacheKey(requestUrl) {
  const url = new URL(requestUrl);
  return new Request(new URL('/api/google-reviews', url.origin), { method: 'GET' });
}

function reviewsResponseIsCacheable(response) {
  if (response.status !== 200) return false;
  const cacheControl = response.headers.get('Cache-Control') || '';
  if (/no-store|private|no-cache/i.test(cacheControl)) return false;
  return /max-age=([1-9]\d*)/i.test(cacheControl);
}

// One shared edge entry for real Google reviews. A cache miss still calls
// Google; mock and error responses are not stored.
async function cachedGoogleReviews(request, env, ctx) {
  if (request.method !== 'GET') return googleReviewsResponse(request, env);

  const cacheKey = reviewsCacheKey(request.url);
  try {
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
  } catch (error) {
    console.error(JSON.stringify({ event: 'reviews_cache_read_failed', message: error.message }));
  }

  const response = await googleReviewsResponse(request, env);
  if (reviewsResponseIsCacheable(response)) {
    const stored = response.clone();
    ctx.waitUntil(
      caches.default.put(cacheKey, stored).catch((error) => {
        console.error(JSON.stringify({ event: 'reviews_cache_write_failed', message: error.message }));
      })
    );
  }
  return response;
}

export default {
  async fetch(request, env, ctx) {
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
      return cachedGoogleReviews(request, env, ctx);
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
      return routeDatabaseApi(request, env);
    }

    if (url.pathname.startsWith('/uploads/')) {
      return serveUpload(request, env);
    }

    return ensureSecurityHeaders(await env.ASSETS.fetch(request));
  },
};
