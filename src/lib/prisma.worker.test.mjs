import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('Prisma schema enables driverAdapters so Prisma 6.10 uses the Neon adapter', () => {
  const schema = fs.readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8');
  const generator = schema.slice(schema.indexOf('generator client'), schema.indexOf('datasource db'));
  assert.match(generator, /previewFeatures\s*=\s*\[[^\]]*["']driverAdapters["']/);
});

test('each Worker request drops the cached Prisma client', async () => {
  process.env.DATABASE_URL = 'postgresql://user:pass@127.0.0.1:5432/ullishtja';
  const prismaModule = await import('./prisma.js');
  const { applyWorkerEnv } = await import('../../worker/call-handler.js');

  prismaModule.resetPrismaClient();
  assert.equal(prismaModule.hasCachedPrismaClient(), false);

  // Reading a method constructs the client. It does not open a database connection.
  assert.equal(typeof prismaModule.default.$extends, 'function');
  assert.equal(prismaModule.hasCachedPrismaClient(), true);

  applyWorkerEnv({});
  assert.equal(prismaModule.hasCachedPrismaClient(), false);
  prismaModule.resetPrismaClient();
});
