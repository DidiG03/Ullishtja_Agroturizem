import { PrismaClient } from '@prisma/client';
import { PrismaNeon } from '@prisma/adapter-neon';

// The production database is Neon (postgresql:// connection string; see
// scripts/migrate-blob-to-r2.mjs). The Rust query engine does not run in
// workerd, so the Worker uses Neon's WebSocket driver through this adapter.
// That driver supports the interactive transactions the menu import uses.
function isWorker() {
  return typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';
}

// connection_limit and pool_timeout are settings for the Rust engine's pool.
// node-postgres forwards unknown query parameters to Postgres, which rejects them.
export function pgConnectionString(url) {
  if (!url) return url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('connection_limit');
    parsed.searchParams.delete('pool_timeout');
    return parsed.toString();
  } catch {
    return url
      .replace(/([?&])connection_limit=[^&]*/g, '$1')
      .replace(/([?&])pool_timeout=[^&]*/g, '$1')
      .replace(/[?&]$/, '')
      .replace('?&', '?');
  }
}

let client;
let clientUrl;

// Workers tie a client's sockets to the request that opened them. Reusing one
// client across requests fails with "Cannot perform I/O on behalf of a
// different request". applyWorkerEnv calls this at the start of each request.
export function resetPrismaClient() {
  client = undefined;
  clientUrl = undefined;
}

export function hasCachedPrismaClient() {
  return client != null;
}

function getClient() {
  const connectionString = pgConnectionString(process.env.DATABASE_URL);
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  if (client && clientUrl === connectionString) return client;

  const adapter = new PrismaNeon({ connectionString });
  const created = new PrismaClient({
    adapter,
    log: ['warn', 'error'],
  });
  // The Vercel handlers disconnect after every request. On a Worker that drops
  // the only client in the isolate, so the next request has no pool.
  if (isWorker()) {
    created.$disconnect = async () => {};
  }
  client = created;
  clientUrl = connectionString;
  return client;
}

const prisma = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      if (prop === '$disconnect') {
        return async () => {
          if (client && !isWorker()) await client.$disconnect();
        };
      }
      const real = getClient();
      const value = real[prop];
      return typeof value === 'function' ? value.bind(real) : value;
    },
  }
);

export async function withPrismaRetry(operation, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const poolTimeout =
        error?.code === 'P2024' || /connection pool/i.test(error?.message || '');
      if (!poolTimeout || attempt === attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
  throw lastError;
}

if (!isWorker() && typeof process !== 'undefined' && typeof process.on === 'function') {
  process.on('beforeExit', async () => {
    if (client) await client.$disconnect();
  });
}

export default prisma;
