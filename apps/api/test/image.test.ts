import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { STORED_LONG_SIDE, UnsupportedImageError, prepareStoredImage } from '../src/capture/image';

const photo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#445566' } });

describe('preparing the stored copy of an invoice picture', () => {
  it('shrinks large photos to a 2000 pixel long side and keeps the shape', async () => {
    const stored = await prepareStoredImage(await photo(4000, 3000).jpeg().toBuffer());
    expect(stored.width).toBe(STORED_LONG_SIDE);
    expect(stored.height).toBe(1500);
    expect(stored.mime).toBe('image/jpeg');
    const meta = await sharp(stored.bytes).metadata();
    expect(meta.format).toBe('jpeg');
    expect([meta.width, meta.height]).toEqual([2000, 1500]);
  });

  it('does not enlarge small pictures', async () => {
    const stored = await prepareStoredImage(await photo(640, 480).png().toBuffer());
    expect([stored.width, stored.height]).toEqual([640, 480]);
  });

  it('turns the picture upright using the camera orientation', async () => {
    // 600x400 stored sideways with orientation 6 means the real picture is 400x600.
    const jpeg = await photo(600, 400).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const stored = await prepareStoredImage(jpeg);
    expect([stored.width, stored.height]).toEqual([400, 600]);
    expect((await sharp(stored.bytes).metadata()).orientation).toBeUndefined();
  });

  it('removes location and other camera metadata', async () => {
    const withExif = await photo(300, 300)
      .jpeg()
      .withExif({ IFD0: { Copyright: 'someone', Make: 'PhoneCo' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '38/1 43/1 0/1' } })
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const stored = await prepareStoredImage(withExif);
    expect((await sharp(stored.bytes).metadata()).exif).toBeUndefined();
  });

  it('puts transparent pictures on white', async () => {
    const png = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const stored = await prepareStoredImage(png);
    const { data } = await sharp(stored.bytes).raw().toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 3)].every((v) => v > 250)).toBe(true);
  });

  it('hashes the file as uploaded, so the same photo is recognised', async () => {
    const jpeg = await photo(200, 200).jpeg().toBuffer();
    const a = await prepareStoredImage(jpeg);
    const b = await prepareStoredImage(Buffer.from(jpeg));
    const c = await prepareStoredImage(await photo(200, 201).jpeg().toBuffer());
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).not.toBe(c.sha256);
  });

  it('accepts the common web formats', async () => {
    for (const make of [() => photo(50, 50).webp().toBuffer(), () => photo(50, 50).gif().toBuffer(), () => photo(50, 50).tiff().toBuffer()]) {
      expect((await prepareStoredImage(await make())).width).toBe(50);
    }
  });

  it('refuses things that are not pictures with a message a person can act on', async () => {
    const error = await prepareStoredImage(Buffer.from('%PDF-1.4 not really')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnsupportedImageError);
    expect((error as Error).message).toContain('JPEG or PNG');
    await expect(prepareStoredImage(Buffer.alloc(0))).rejects.toBeInstanceOf(UnsupportedImageError);
    await expect(prepareStoredImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).rejects.toBeInstanceOf(UnsupportedImageError);
  });

  it('refuses pictures with too many pixels before decoding them', async () => {
    const error = await prepareStoredImage(await photo(200, 200).png().toBuffer(), 1000).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnsupportedImageError);
    expect((error as Error).message).toContain('too large');
  });

  it('refuses a truncated file', async () => {
    const jpeg = await photo(800, 800).jpeg().toBuffer();
    await expect(prepareStoredImage(jpeg.subarray(0, Math.floor(jpeg.length / 3)))).rejects.toBeInstanceOf(UnsupportedImageError);
  });
});
