import { getAdminUserId } from '../api/lib/adminAuth.js';

const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;

const RASTER_IMAGES = {
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
};

const VIDEOS = {
  'video/mp4': { mime: 'video/mp4', ext: 'mp4' },
  'video/webm': { mime: 'video/webm', ext: 'webm' },
  'video/quicktime': { mime: 'video/quicktime', ext: 'mov' },
};

const SAFE_MEDIA = new Set([
  ...Object.values(RASTER_IMAGES),
  ...Object.values(VIDEOS).map((video) => video.mime),
]);

function parseDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const mime = RASTER_IMAGES[match[1].toLowerCase()];
  if (!mime) return null;
  return { mime, buffer: Buffer.from(match[2].replace(/\s/g, ''), 'base64') };
}

// The declared type has to be a real video type. A .mp4 name does not make
// text/html safe, because these files are served from the site origin.
function videoType(mime) {
  return VIDEOS[String(mime || '').toLowerCase()] || null;
}

const UPLOAD_PREFIX = '/uploads/';
const SINGLE_VIDEO_LIMIT = 8 * 1024 * 1024;

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-allow-headers': 'Content-Type, Authorization',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

async function adminGate(request) {
  const req = { headers: { authorization: request.headers.get('authorization') || '' } };
  const userId = await getAdminUserId(req);
  if (userId) return null;
  const hasToken = /^Bearer\s+\S+/i.test(req.headers.authorization);
  const status = hasToken ? 403 : 401;
  return json(
    { success: false, error: status === 401 ? 'Authentication required' : 'Admin access required' },
    status
  );
}

function safeFileName(name, fallback) {
  const base = String(name || fallback)
    .split(/[/\\]/)
    .pop()
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 80);
  return base || fallback;
}

function objectKey(prefix, filename) {
  return `${prefix}/${filename}`.replace(/^\/+/, '');
}

function publicUrl(key) {
  return `${UPLOAD_PREFIX}${key}`;
}

async function putObject(bucket, key, body, contentType, size) {
  await bucket.put(key, body, {
    httpMetadata: { contentType: contentType || 'application/octet-stream' },
  });
  return { url: publicUrl(key), filename: key.split('/').pop(), size };
}

export function isCreatorUpload(request, url) {
  const resource = url.searchParams.get('resource');
  if (resource === 'upload' || resource === 'multipart' || resource === 'blob' || resource === 'upload-token') {
    return true;
  }
  const contentType = request.headers.get('content-type') || '';
  return request.method === 'POST' && contentType.includes('multipart/form-data');
}

export async function handleBlogUpload(request, env) {
  if (request.method === 'OPTIONS') return json(null, 200);
  const denied = await adminGate(request);
  if (denied) return denied;
  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, 405);
  }
  if (!env.UPLOADS) {
    return json({ success: false, error: 'Upload storage is not configured' }, 503);
  }

  try {
    const contentType = request.headers.get('content-type') || '';
    let bytes;
    let mime = 'image/jpeg';

    if (contentType.includes('application/json')) {
      const body = await request.json();
      const parsed = parseDataUrl(body.dataUrl);
      if (!parsed) {
        return json({ success: false, error: 'Invalid image. Use JPEG, PNG, WebP, or GIF.' }, 400);
      }
      if (parsed.buffer.length > 6 * 1024 * 1024) {
        return json(
          { success: false, error: 'Image is too large. Use a smaller file or paste a hosted Image URL.' },
          400
        );
      }
      bytes = parsed.buffer;
      mime = parsed.mime;
    } else {
      const form = await request.formData();
      const file = form.get('image');
      if (!file || typeof file === 'string') {
        return json({ success: false, error: 'No image file provided' }, 400);
      }
      mime = RASTER_IMAGES[String(file.type || '').toLowerCase()];
      if (!mime) {
        return json(
          { success: false, error: 'Invalid file type. Only JPEG, PNG, WebP, and GIF are allowed.' },
          400
        );
      }
      if (file.size > 6 * 1024 * 1024) {
        return json(
          { success: false, error: 'Image is too large. Use a smaller file or paste a hosted Image URL.' },
          400
        );
      }
      bytes = await file.arrayBuffer();
    }

    // sharp is a native module and does not run in Workers. The file is stored
    // as uploaded. The admin editor already sends resized data URLs.
    const ext = mime.includes('png')
      ? 'png'
      : mime.includes('webp')
        ? 'webp'
        : mime.includes('gif')
          ? 'gif'
          : 'jpg';
    const filename = `blog-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const stored = await putObject(env.UPLOADS, objectKey('blog', filename), bytes, mime, bytes.byteLength);
    return json({ success: true, data: stored });
  } catch (error) {
    console.error(JSON.stringify({ event: 'blog_upload_failed', message: error.message }));
    return json({ success: false, error: 'Failed to upload image' }, 500);
  }
}

async function storeVideoFile(bucket, file) {
  const video = videoType(file.type);
  if (!video) {
    return json({ success: false, error: 'Invalid file type. Use MP4, WebM, or MOV.' }, 400);
  }
  if (file.size > SINGLE_VIDEO_LIMIT) {
    return json(
      {
        success: false,
        error: 'This file is too large for one request. The uploader should send it in parts.',
      },
      413
    );
  }
  if (file.size > MAX_VIDEO_BYTES) {
    return json({ success: false, error: 'Video is too large. Maximum size is 1 GB.' }, 413);
  }
  const filename = `creator-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${video.ext}`;
  // Pass the Blob. file.stream() has no known length, and R2 rejects that
  // with a TypeError. arrayBuffer() would copy the file a second time.
  const stored = await putObject(
    bucket,
    objectKey('creators', filename),
    file,
    video.mime,
    file.size
  );
  return json({ success: true, data: stored });
}

export async function handleCreatorUpload(request, env) {
  if (request.method === 'OPTIONS') return json(null, 200);
  const url = new URL(request.url);
  const resource = url.searchParams.get('resource');

  if (resource === 'blob' || resource === 'upload-token') {
    return json(
      {
        success: false,
        error: 'Vercel Blob uploads are not used on Cloudflare. Upload with resource=upload or resource=multipart.',
      },
      400
    );
  }

  const denied = await adminGate(request);
  if (denied) return denied;
  if (!env.UPLOADS) {
    return json({ success: false, error: 'Upload storage is not configured' }, 503);
  }

  try {
    if (resource === 'multipart') {
      return handleMultipart(request, env, url);
    }

    if (request.method !== 'POST') {
      return json({ success: false, error: 'Method not allowed' }, 405);
    }
    const form = await request.formData();
    const file = form.get('video') || form.get('file');
    if (!file || typeof file === 'string') {
      return json({ success: false, error: 'No video file provided' }, 400);
    }
    return storeVideoFile(env.UPLOADS, file);
  } catch (error) {
    console.error(JSON.stringify({ event: 'creator_upload_failed', message: error.message }));
    return json({ success: false, error: error.message || 'Failed to upload video' }, 500);
  }
}

async function handleMultipart(request, env, url) {
  if (request.method === 'PUT') {
    const key = url.searchParams.get('key') || '';
    const uploadId = url.searchParams.get('uploadId') || '';
    const partNumber = Number(url.searchParams.get('partNumber'));
    if (!key.startsWith('creators/') || key.includes('..') || !uploadId || !Number.isInteger(partNumber) || partNumber < 1) {
      return json({ success: false, error: 'Invalid upload part' }, 400);
    }
    const part = await env.UPLOADS.resumeMultipartUpload(key, uploadId).uploadPart(partNumber, request.body);
    return json({ success: true, data: { partNumber: part.partNumber, etag: part.etag } });
  }

  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, 405);
  }

  const body = await request.json();
  if (body.action === 'create') {
    const video = videoType(body.contentType);
    if (!video) {
      return json({ success: false, error: 'Invalid file type. Use MP4, WebM, or MOV.' }, 400);
    }
    const filename = `creator-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${video.ext}`;
    const key = objectKey('creators', safeFileName(filename, 'video.mp4'));
    const created = await env.UPLOADS.createMultipartUpload(key, {
      httpMetadata: { contentType: video.mime },
    });
    return json({ success: true, data: { key: created.key, uploadId: created.uploadId } });
  }

  if (body.action === 'complete') {
    const key = String(body.key || '');
    const uploadId = String(body.uploadId || '');
    const parts = Array.isArray(body.parts) ? body.parts : [];
    if (!key.startsWith('creators/') || key.includes('..') || !uploadId || parts.length === 0) {
      return json({ success: false, error: 'Invalid complete request' }, 400);
    }
    const upload = env.UPLOADS.resumeMultipartUpload(key, uploadId);
    if (Number(body.size) > MAX_VIDEO_BYTES) {
      await upload.abort();
      return json({ success: false, error: 'Video is too large. Maximum size is 1 GB.' }, 413);
    }
    try {
      await upload.complete(
        parts.map((part) => ({ partNumber: Number(part.partNumber), etag: String(part.etag) }))
      );
    } catch (error) {
      await upload.abort().catch(() => {});
      throw error;
    }
    return json({
      success: true,
      data: {
        url: publicUrl(key),
        filename: key.split('/').pop(),
        size: Number(body.size) || 0,
      },
    });
  }

  if (body.action === 'abort') {
    const key = String(body.key || '');
    const uploadId = String(body.uploadId || '');
    if (key.startsWith('creators/') && uploadId) {
      await env.UPLOADS.resumeMultipartUpload(key, uploadId).abort();
    }
    return json({ success: true });
  }

  return json({ success: false, error: 'Unknown multipart action' }, 400);
}

// R2 fills object.range even when the client asked for the whole object.
// A 206 in that case makes the browser treat a full file as a partial body.
export function statusForUpload(rangeHeader, object) {
  if (!rangeHeader || !object?.range || object.size == null) return 200;
  return 206;
}

export async function serveUpload(request, env) {
  if (!env.UPLOADS) return json({ success: false, error: 'Upload storage is not configured' }, 503);
  const url = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ success: false, error: 'Method not allowed' }, 405);
  }
  const key = decodeURIComponent(url.pathname.slice(UPLOAD_PREFIX.length));
  if (!key || key.includes('..') || key.startsWith('/')) {
    return json({ success: false, error: 'Invalid upload path' }, 400);
  }

  const rangeHeader = request.headers.get('range');
  let options;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : undefined;
      const end = match[2] ? Number(match[2]) : undefined;
      if (start != null && end != null) options = { range: { offset: start, length: end - start + 1 } };
      else if (start != null) options = { range: { offset: start } };
      else if (end != null) options = { range: { suffix: end } };
    }
  }

  const object = await env.UPLOADS.get(key, options);
  if (!object) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', 'public, max-age=604800');
  // Objects are on the site origin. A stored SVG or HTML file would run as a
  // document. Only the raster and video types are served inline, and nosniff
  // stops the browser from ignoring that type.
  const storedType = (headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const safeType = storedType === 'image/jpg' ? 'image/jpeg' : storedType;
  headers.set('x-content-type-options', 'nosniff');
  headers.set('content-security-policy', "default-src 'none'; sandbox");
  headers.set('x-frame-options', 'DENY');
  if (SAFE_MEDIA.has(safeType)) {
    headers.set('content-type', safeType);
    headers.set('content-disposition', 'inline');
  } else {
    headers.set('content-type', 'application/octet-stream');
    headers.set('content-disposition', 'attachment');
  }
  if (statusForUpload(rangeHeader, object) === 206) {
    const offset = object.range.offset ?? 0;
    const length = object.range.length ?? object.size - offset;
    const end = offset + length - 1;
    headers.set('content-range', `bytes ${offset}-${end}/${object.size}`);
    headers.set('content-length', String(length));
    return new Response(request.method === 'HEAD' ? null : object.body, { status: 206, headers });
  }
  if (object.size != null) headers.set('content-length', String(object.size));
  return new Response(request.method === 'HEAD' ? null : object.body, { status: 200, headers });
}
