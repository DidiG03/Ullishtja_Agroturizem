// Copy every file from Vercel Blob into the ullishtja-uploads R2 bucket, then
// point the database at /uploads/<same path>, which the Worker serves.
//
// Do not run this against production until the bucket exists and you have a
// database backup. This file is not executed by the build.
//
// Put the values in .env.migrate (gitignored):
//   BLOB_READ_WRITE_TOKEN=...          from the Vercel project
//   R2_ACCESS_KEY_ID=...               R2 S3 API token
//   R2_SECRET_ACCESS_KEY=...
//   R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
//   R2_BUCKET=ullishtja-uploads
//   DATABASE_URL=...                   the Neon connection string, only for --rewrite
//
//   node scripts/migrate-blob-to-r2.mjs            copy files only
//   node scripts/migrate-blob-to-r2.mjs --rewrite  copy, then update URLs in the database

import dotenv from 'dotenv';
dotenv.config({ path: '.env.migrate' });

import { list } from '@vercel/blob';
import { S3Client, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';

const need = ['BLOB_READ_WRITE_TOKEN', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT'];
for (const key of need) {
  if (!process.env[key]) {
    console.error(`Missing ${key} in .env.migrate`);
    process.exit(1);
  }
}

const r2 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
});
const BUCKET = process.env.R2_BUCKET || 'ullishtja-uploads';

async function existsInR2(key, size) {
  try {
    const head = await r2.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return Number(head.ContentLength) === Number(size);
  } catch {
    return false;
  }
}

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
  if (await existsInR2(key, blob.size)) {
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
      Bucket: BUCKET,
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
console.log(`Blob host(s): ${[...hosts].join(', ')}`);

if (failed) {
  console.error('Some files failed. Fix and re-run before using --rewrite.');
  process.exit(1);
}
if (!process.argv.includes('--rewrite')) {
  console.log('Files are in R2 under the same paths. The Worker serves them at /uploads/<path>.');
  console.log('Run again with --rewrite to update the database.');
  process.exit(0);
}

if (!process.env.DATABASE_URL) {
  console.error('Missing DATABASE_URL in .env.migrate');
  process.exit(1);
}
const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

const columns = [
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

for (const host of hosts) {
  for (const [table, column] of columns) {
    const updated = await prisma.$executeRawUnsafe(
      `UPDATE "${table}" SET "${column}" = REPLACE("${column}", $1, $2) WHERE "${column}" LIKE '%' || $1 || '%'`,
      host,
      '/uploads',
    );
    if (updated) console.log(`  ${table}.${column}: ${updated} row(s) updated`);
  }
}
await prisma.$disconnect();
console.log('Database URLs now point at /uploads/… on the site.');
