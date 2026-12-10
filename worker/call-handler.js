import { Readable } from 'node:stream';
import { resetPrismaClient, runWithPrismaClient } from '../src/lib/prisma.js';

const ENV_KEYS = [
  'DATABASE_URL',
  'CLERK_SECRET_KEY',
  'ADMIN_USER_IDS',
  'GOOGLE_BUSINESS_ACCOUNT_ID',
  'GOOGLE_BUSINESS_LOCATION_ID',
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_REFRESH_TOKEN',
  'GOOGLE_PLACE_ID',
  'GOOGLE_PLACES_API_KEY',
  'GOOGLE_REVIEWS_MAX',
  'REACT_APP_GOOGLE_PLACE_ID',
];

// Handlers read process.env. Copy the Worker bindings across before they run.
export function applyWorkerEnv(env) {
  // Drop any Prisma client left by a previous request before this request
  // opens a Neon socket. See resetPrismaClient.
  resetPrismaClient();
  for (const key of ENV_KEYS) {
    const value = env?.[key];
    if (value == null || value === '') continue;
    try {
      process.env[key] = value;
    } catch {
      // process.env can be frozen in some runtimes; the binding is still on env.
    }
  }
  globalThis.__UPLOADS = env?.UPLOADS || null;
}

// Runs an existing Vercel (req, res) handler and returns a Fetch Response.
// The Prisma client is created inside this request and is not visible to others.
export async function callHandler(handler, request) {
  try {
    return await runWithPrismaClient(() => invokeHandler(handler, request));
  } catch (error) {
    if (error?.message === 'DATABASE_URL is not set') {
      return Response.json(
        { success: false, error: 'DATABASE_URL is not set' },
        { status: 500, headers: { 'cache-control': 'no-store' } }
      );
    }
    throw error;
  }
}

async function invokeHandler(handler, request) {
  const url = new URL(request.url);
  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const bodyBuffer = hasBody ? Buffer.from(await request.arrayBuffer()) : Buffer.alloc(0);
  let jsonBody;
  const contentType = headers['content-type'] || '';
  if (contentType.includes('application/json') && bodyBuffer.length) {
    try {
      jsonBody = JSON.parse(bodyBuffer.toString('utf8'));
    } catch {
      jsonBody = undefined;
    }
  }

  const req = Readable.from(bodyBuffer);
  req.method = request.method;
  req.headers = headers;
  req.query = Object.fromEntries(url.searchParams.entries());
  req.body = jsonBody;
  req.url = `${url.pathname}${url.search}`;
  req.setTimeout = () => {};

  const resHeaders = new Headers();
  let statusCode = 200;
  let payload = null;
  let finished = false;

  const res = {
    setHeader(name, value) {
      resHeaders.set(name, String(value));
    },
    getHeader(name) {
      return resHeaders.get(name);
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      finished = true;
      payload = JSON.stringify(body);
      if (!resHeaders.has('content-type')) {
        resHeaders.set('content-type', 'application/json; charset=utf-8');
      }
      return this;
    },
    send(body) {
      finished = true;
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      return this;
    },
    end(body) {
      finished = true;
      if (body != null && body !== '') payload = typeof body === 'string' ? body : String(body);
      return this;
    },
    setTimeout() {},
  };

  try {
    await handler(req, res);
  } catch (error) {
    console.error(JSON.stringify({ event: 'api_handler_failed', path: url.pathname, message: error.message }));
    return Response.json(
      { success: false, error: 'Internal server error' },
      { status: 500, headers: { 'cache-control': 'no-store' } }
    );
  }

  if (!finished) {
    return Response.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }

  return new Response(payload, { status: statusCode, headers: resHeaders });
}
