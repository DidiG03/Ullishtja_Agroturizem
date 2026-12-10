import assert from 'node:assert/strict';
import test from 'node:test';
import { statusForUpload } from './r2-storage.js';

test('a full download is 200 even when R2 reports a range', () => {
  const object = { range: { offset: 0, length: 1200 }, size: 1200 };
  assert.equal(statusForUpload(null, object), 200);
  assert.equal(statusForUpload('', object), 200);
});

test('a real Range header is 206', () => {
  const object = { range: { offset: 0, length: 100 }, size: 1200 };
  assert.equal(statusForUpload('bytes=0-99', object), 206);
});
