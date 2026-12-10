import { AsyncLocalStorage } from 'node:async_hooks';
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

// One client per in-flight Worker request. A module-level client is shared by
// every concurrent request in the isolate, and Workers then reject the query
// with "Cannot perform I/O on behalf of a different request".
const requestClients = new AsyncLocalStorage();

function createClient(connectionString) {
  const adapter = new PrismaNeon({ connectionString });
  const created = new PrismaClient({
    adapter,
    log: ['warn', 'error'],
  });
  // Handlers call $disconnect in a finally block. That I/O belongs to this
  // request; doing it from a later request is what the runtime rejects.
  if (isWorker()) {
    created.$disconnect = async () => {};
  }
  return created;
}

export function runWithPrismaClient(fn) {
  const connectionString = pgConnectionString(process.env.DATABASE_URL);
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  return requestClients.run(createClient(connectionString), fn);
}

export function currentPrismaClient() {
  return requestClients.getStore() || null;
}

// Drops the Node/module cache. It does not disconnect a request-scoped client,
// because that socket belongs to the request that opened it.
export function resetPrismaClient() {
  client = undefined;
  clientUrl = undefined;
}

export function hasCachedPrismaClient() {
  return client != null;
}

function getClient() {
  const scoped = requestClients.getStore();
  if (scoped) return scoped;
  if (isWorker()) {
    throw new Error('Prisma client is missing for this request');
  }

  const connectionString = pgConnectionString(process.env.DATABASE_URL);
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  if (client && clientUrl === connectionString) return client;

  client = createClient(connectionString);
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
          if (isWorker()) return;
          const scoped = requestClients.getStore();
          if (scoped) return scoped.$disconnect();
          if (client) return client.$disconnect();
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
