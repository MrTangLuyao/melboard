import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { compressImageBuffer } from './image-service.ts';

test('compresses a large image to bounded WebP', async () => {
  const source = await sharp({ create: { width: 2400, height: 1800, channels: 3,
    background: { r: 32, g: 110, b: 180 } } }).png().toBuffer();
  const output = await compressImageBuffer(source);
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.format, 'webp');
  assert.ok((metadata.width || 0) <= 1280);
  assert.ok((metadata.height || 0) <= 1280);
  assert.ok(output.length < source.length);
});
