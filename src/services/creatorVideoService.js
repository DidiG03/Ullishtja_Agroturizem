import apiClient from '../utils/apiClient';
import { getApiAuthHeader } from '../utils/apiAuth';

// One request through the Worker stays under Cloudflare's upload limit.
// Larger clips are sent in 8 MB parts to R2 multipart upload.
const SINGLE_UPLOAD_LIMIT = 80 * 1024 * 1024;
const PART_SIZE = 8 * 1024 * 1024;

async function uploadWithXhr(url, file, onProgress) {
  const authHeader = await getApiAuthHeader();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('video', file);

    xhr.timeout = 15 * 60 * 1000;

    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable || !onProgress) return;
      const done = event.loaded >= event.total && event.total > 0;
      onProgress({
        percent: done ? 100 : Math.min(99, Math.round((event.loaded / event.total) * 100)),
        loaded: event.loaded,
        total: event.total,
        stage: done ? 'processing' : 'upload',
      });
    });

    xhr.upload.addEventListener('load', () => {
      onProgress?.({
        percent: 100,
        loaded: file.size,
        total: file.size,
        stage: 'processing',
      });
    });

    xhr.addEventListener('load', () => {
      let result;
      try {
        result = JSON.parse(xhr.responseText || '{}');
      } catch {
        reject(new Error('Upload failed'));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300 && result.success) {
        onProgress?.({ percent: 100, loaded: file.size, total: file.size, stage: 'save' });
        resolve(result.data);
        return;
      }
      reject(new Error(result.error || `Upload failed (${xhr.status})`));
    });

    xhr.addEventListener('error', () =>
      reject(new Error('Upload failed. Check your connection and try again.'))
    );
    xhr.addEventListener('abort', () => reject(new Error('Upload cancelled')));
    xhr.addEventListener('timeout', () =>
      reject(new Error('Upload timed out. Try a smaller clip, or keep this tab open and retry.'))
    );

    xhr.open('POST', url);
    Object.entries(authHeader).forEach(([key, value]) => xhr.setRequestHeader(key, value));
    xhr.send(form);
  });
}

class CreatorVideoService {
  async list(includeHidden = false) {
    const params = includeHidden ? { all: '1' } : {};
    return apiClient.get('/api/creator-videos', params);
  }

  async create(payload) {
    return apiClient.post('/api/creator-videos', payload);
  }

  async update(id, payload) {
    return apiClient.put(`/api/creator-videos?id=${encodeURIComponent(id)}`, payload);
  }

  async remove(id) {
    return apiClient.delete(`/api/creator-videos?id=${encodeURIComponent(id)}`);
  }

  async uploadFile(file, onProgress) {
    if (file.size > SINGLE_UPLOAD_LIMIT) {
      return uploadMultipart(file, onProgress);
    }
    return uploadWithXhr(
      `${apiClient.baseUrl}/api/creator-videos?resource=upload`,
      file,
      onProgress
    );
  }
}

async function uploadMultipart(file, onProgress) {
  const authHeader = await getApiAuthHeader();
  const createdResponse = await fetch(`${apiClient.baseUrl}/api/creator-videos?resource=multipart`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify({
      action: 'create',
      filename: file.name,
      contentType: file.type || 'video/mp4',
    }),
  });
  const created = await createdResponse.json();
  if (!createdResponse.ok || !created.success) {
    throw new Error(created.error || 'Could not start the upload');
  }

  const { key, uploadId } = created.data;
  const parts = [];
  let offset = 0;
  let partNumber = 1;
  try {
    while (offset < file.size) {
      const chunk = file.slice(offset, Math.min(offset + PART_SIZE, file.size));
      const partResponse = await fetch(
        `${apiClient.baseUrl}/api/creator-videos?resource=multipart&key=${encodeURIComponent(key)}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}`,
        { method: 'PUT', headers: authHeader, body: chunk }
      );
      const partResult = await partResponse.json();
      if (!partResponse.ok || !partResult.success) {
        throw new Error(partResult.error || 'Upload failed');
      }
      parts.push(partResult.data);
      offset += chunk.size;
      partNumber += 1;
      onProgress?.({
        percent: Math.min(99, Math.round((offset / file.size) * 100)),
        loaded: offset,
        total: file.size,
        stage: 'upload',
      });
    }
  } catch (error) {
    await fetch(`${apiClient.baseUrl}/api/creator-videos?resource=multipart`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader },
      body: JSON.stringify({ action: 'abort', key, uploadId }),
    }).catch(() => {});
    throw error;
  }

  const doneResponse = await fetch(`${apiClient.baseUrl}/api/creator-videos?resource=multipart`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader },
    body: JSON.stringify({ action: 'complete', key, uploadId, parts, size: file.size }),
  });
  const done = await doneResponse.json();
  if (!doneResponse.ok || !done.success) {
    throw new Error(done.error || 'Upload failed');
  }
  onProgress?.({ percent: 100, loaded: file.size, total: file.size, stage: 'save' });
  return done.data;
}

const creatorVideoService = new CreatorVideoService();
export default creatorVideoService;
