import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOB_HOST, REWRITE_COLUMNS, rewriteBlobUrls, scriptFlags } from './migrate-blob-to-r2.mjs';

test('rewrite mode skips the copy and only needs the database', () => {
  assert.equal(BLOB_HOST, 'https://8bnkism1egh4p3gu.public.blob.vercel-storage.com');
  assert.deepEqual(scriptFlags(['node', 'script']), { dryRun: false, rewriteOnly: false, copy: true });
  assert.deepEqual(scriptFlags(['node', 'script', '--rewrite']), {
    dryRun: false,
    rewriteOnly: true,
    copy: false,
  });
  assert.deepEqual(scriptFlags(['node', 'script', '--rewrite-only']), {
    dryRun: false,
    rewriteOnly: true,
    copy: false,
  });
  assert.deepEqual(scriptFlags(['node', 'script', '--dry-run']), {
    dryRun: true,
    rewriteOnly: false,
    copy: false,
  });
  assert.ok(REWRITE_COLUMNS.some(([table, column]) => table === 'creator_videos' && column === 'videoUrl'));
  assert.ok(REWRITE_COLUMNS.some(([table, column]) => table === 'blog_posts' && column === 'contentAL'));
});

test('dry-run counts rows and does not update', async () => {
  const calls = [];
  const prisma = {
    async $queryRawUnsafe(sql, host) {
      calls.push({ sql, host });
      return [{ count: calls.length }];
    },
    async $executeRawUnsafe() {
      throw new Error('dry-run must not write');
    },
  };

  const counts = await rewriteBlobUrls(prisma, { dryRun: true });
  assert.equal(counts.length, REWRITE_COLUMNS.length);
  assert.equal(calls.length, REWRITE_COLUMNS.length);
  assert.match(calls[0].sql, /SELECT COUNT/);
  assert.equal(calls[0].host, BLOB_HOST);
  assert.deepEqual(
    counts.map((row) => `${row.table}.${row.column}`),
    REWRITE_COLUMNS.map(([table, column]) => `${table}.${column}`)
  );
});
