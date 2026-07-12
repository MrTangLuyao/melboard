import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../../config.ts';

export type CompressedImage = {
  filename: string;
  bytes: number;
  width: number;
  height: number;
};

function imagePayload(value: string): Buffer {
  const clean = String(value || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const input = Buffer.from(clean, 'base64');
  if (!input.length) throw new Error('图片无效');
  if (input.length > config.imageInputMaxBytes) throw new Error('图片原文件过大');
  return input;
}

async function encode(input: Buffer, dimension: number, quality: number): Promise<Buffer> {
  return sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 })
    .rotate()
    .resize({
      width: dimension,
      height: dimension,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality, effort: 5, smartSubsample: true })
    .toBuffer();
}

export async function compressImageBuffer(input: Buffer): Promise<Buffer> {
  if (!input.length) throw new Error('图片无效');
  if (input.length > config.imageInputMaxBytes) throw new Error('图片原文件过大');
  let output = await encode(input, config.imageMaxDimension, 52);
  if (output.length > config.imageOutputMaxBytes) output = await encode(input, 1080, 42);
  if (output.length > config.imageOutputMaxBytes) output = await encode(input, 900, 34);
  if (output.length > config.imageOutputMaxBytes) throw new Error('图片压缩后仍然过大');
  return output;
}

export async function saveCompressedImage(base64: string): Promise<CompressedImage> {
  const output = await compressImageBuffer(imagePayload(base64));
  const metadata = await sharp(output).metadata();
  const filename = `${Date.now()}-${crypto.randomBytes(10).toString('hex')}.webp`;
  await fs.mkdir(config.imageDir, { recursive: true });
  const target = path.join(config.imageDir, filename);
  const temporary = `${target}.${process.pid}.tmp`;
  await fs.writeFile(temporary, output, { flag: 'wx', mode: 0o600 });
  await fs.rename(temporary, target);
  return {
    filename,
    bytes: output.length,
    width: metadata.width || 0,
    height: metadata.height || 0,
  };
}

export async function compressImageFile(source: string): Promise<CompressedImage> {
  return saveCompressedImage((await fs.readFile(source)).toString('base64'));
}
