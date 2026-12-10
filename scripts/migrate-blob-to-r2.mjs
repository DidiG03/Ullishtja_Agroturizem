// Copy Vercel Blob objects into the ullishtja-uploads R2 bucket, then point the
// database at /uploads/<same path>, which the Worker serves.
//
// The 24 production blobs are already in R2. Their keys are the blob pathnames
// with leading slashes removed, and every URL uses this host:
//   https://8bnkism1egh4p3gu.public.blob.vercel-storage.com
//
// Do not run a write against production without a database backup. The build
// does not execute this file.
//
//   node scripts/migrate-blob-to-r2.mjs                 copy files (needs Blob + R2 credentials)
//   node scripts/migrate-blob-to-r2.mjs --dry-run       print row counts, write nothing (DATABASE_URL only)
//   node scripts/migrate-blob-to-r2.mjs --rewrite-only  update URLs (DATABASE_URL only)
//   node scripts/migrate-blob-to-r2.mjs --rewrite       same as --rewrite-only

import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';

dotenv.config({ path: '.env.migrate' });

export const BLOB_HOST = 'https://8bnkism1egh4p3gu.public.blob.vercel-storage.com';

export const REWRITE_COLUMNS = [
  ['gallery_images', 'imageUrl'],
  ['events', 'imageUrl'],
  ['menu_items', 'imageUrl'],
  ['blog_images', 'imageUrl'],
  ['creator_videos', 'videoUrl'],
  ['creator_videos', 'posterUrl'],
  ['blog_posts', 'featuredImageUrl'],
  ['blog_posts', 'contentAL'],
  ['blog_posts', 'contentEN'],
  ['blog_posts', 'contentIT'],
];

export function scriptFlags(argv = process.argv) {
  const rewriteOnly = argv.includes('--rewrite-only') || argv.includes('--rewrite');
  const dryRun = argv.includes('--dry-run');
  return {
    dryRun,
    rewriteOnly,
    // Copy only when this invocation is not just rewriting or counting rows.
    copy: !rewriteOnly && !dryRun,
  };
}

function requireEnv(name) {
  if (!process.env[name]) {
    console.error(`Missing ${name} in .env.migrate`);
    process.exit(1);
  }
}

async function copyBlobs() {
  const { list } = await import('@vercel/blob');
  const { S3Client, HeadObjectCommand, PutObjectCommand } = await import('@aws-sdk/client-s3');

  for (const key of ['BLOB_READ_WRITE_TOKEN', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT']) {
    requireEnv(key);
  }

  const r2 = new S3Client({
    region: 'auto',
    endpoint: process.env.R2_ENDPOINT,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
  });
  const bucket = process.env.R2_BUCKET || 'ullishtja-uploads';

  const blobs = [];
  let cursor;
  do {
    const page = await list({ cursor, limit: 1000, token: process.env.BLOB_READ_WRITE_TOKEN });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  const totalMb = blobs.reduce((sum, blob) => sum + blob.size, 0) / 1e6;
  console.log(`Found ${blobs.length} files (${totalMb.toFixed(1)} MB) in Vercel Blob`);

  const hosts = new Set();
  let copied = 0;
  let skipped = 0;
  let failed = 0;
  for (const blob of blobs) {
    hosts.add(new URL(blob.url).origin);
    const key = String(blob.pathname || '').replace(/^\/+/, '');
    if (!key || key.includes('..')) {
      failed += 1;
      console.error(`  refusing ${blob.pathname}`);
      continue;
    }
    let already = false;
    try {
      const head = await r2.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      already = Number(head.ContentLength) === Number(blob.size);
    } catch {
      already = false;
    }
    if (already) {
      skipped += 1;
      continue;
    }
    try {
      const response = await fetch(blob.downloadUrl || blob.url, {
        headers: { authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` },
      });
      if (!response.ok) throw new Error(`download ${response.status}`);
      const body = Buffer.from(await response.arrayBuffer());
      await r2.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: response.headers.get('content-type') || 'application/octet-stream',
        CacheControl: 'public, max-age=604800',
      }));
      copied += 1;
      console.log(`  copied ${key} (${(blob.size / 1e6).toFixed(1)} MB)`);
    } catch (error) {
      failed += 1;
      console.error(`  failed ${key}: ${error.message}`);
    }
  }
  console.log(`Copied ${copied}, already there ${skipped}, failed ${failed}`);
  if (failed) {
    console.error('Some files failed. Fix and re-run before rewriting URLs.');
    process.exit(1);
  }
  return hosts;
}

export async function rewriteBlobUrls(prisma, { dryRun, hosts = [BLOB_HOST] }) {
  const counts = [];
  for (const host of hosts) {
    for (const [table, column] of REWRITE_COLUMNS) {
      if (dryRun) {
        const rows = await prisma.$queryRawUnsafe(
          `SELECT COUNT(*)::int AS count FROM "${table}" WHERE "${column}" LIKE '%' || $1 || '%'`,
          host,
        );
        const count = Number(rows[0]?.count ?? 0);
        counts.push({ table, column, count });
        console.log(`${table}.${column}: ${count}`);
      } else {
        const updated = await prisma.$executeRawUnsafe(
          `UPDATE "${table}" SET "${column}" = REPLACE("${column}", $1, $2) WHERE "${column}" LIKE '%' || $1 || '%'`,
          host,
          '/uploads',
        );
        const count = Number(updated);
        counts.push({ table, column, count });
        if (count) console.log(`  ${table}.${column}: ${count} row(s) updated`);
      }
    }
  }
  return counts;
}

async function main() {
  const flags = scriptFlags();
  if (flags.copy) {
    await copyBlobs();
    console.log('Files are in R2 under the same paths. The Worker serves them at /uploads/<path>.');
    console.log('Run again with --rewrite-only to update the database, or --dry-run to count rows.');
    return;
  }

  requireEnv('DATABASE_URL');
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  try {
    await rewriteBlobUrls(prisma, { dryRun: flags.dryRun, hosts: [BLOB_HOST] });
    if (flags.dryRun) console.log('Dry run: no rows were written.');
    else console.log('Database URLs now point at /uploads/… on the site.');
  } finally {
    await prisma.$disconnect();
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}
