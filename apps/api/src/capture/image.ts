import { createHash } from 'node:crypto';
import sharp from 'sharp';

/** Bigger than any phone camera; anything larger is refused before it is decoded into memory. */
export const MAX_PIXELS = 120_000_000;
/** The longest side of the copy that is kept. Enough to read small print, small enough to store cheaply. */
export const STORED_LONG_SIDE = 2000;

export interface StoredImage {
  bytes: Buffer;
  mime: 'image/jpeg';
  width: number;
  height: number;
  /** Hash of the file as uploaded, to notice the same photo being added twice. */
  sha256: string;
}

export class UnsupportedImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedImageError';
  }
}

const FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'tiff', 'avif']);

/**
 * Turns an uploaded picture into the copy the app keeps: upright, at most 2000 pixels on its longest side, JPEG,
 * and without the camera's metadata (which can hold the location of the shop).
 */
export async function prepareStoredImage(input: Buffer, maxPixels = MAX_PIXELS): Promise<StoredImage> {
  try {
    const meta = await sharp(input, { limitInputPixels: maxPixels, failOn: 'error' }).metadata();
    if (!meta.format || !FORMATS.has(meta.format)) {
      throw new UnsupportedImageError('This picture format is not supported. Use a JPEG or PNG photo.');
    }
    const { data, info } = await sharp(input, { limitInputPixels: maxPixels, failOn: 'error', animated: false })
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize({ width: STORED_LONG_SIDE, height: STORED_LONG_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80, progressive: true })
      .toBuffer({ resolveWithObject: true });
    return {
      bytes: data,
      mime: 'image/jpeg',
      width: info.width,
      height: info.height,
      sha256: createHash('sha256').update(input).digest('hex'),
    };
  } catch (error) {
    if (error instanceof UnsupportedImageError) throw error;
    const message = error instanceof Error ? error.message : '';
    if (/pixel limit|exceeds/i.test(message)) {
      throw new UnsupportedImageError('This picture is too large. Take the photo again at a lower resolution.');
    }
    throw new UnsupportedImageError('This file could not be read as a picture. Use a JPEG or PNG photo.');
  }
}
