import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { buildAtQrText, parseAtQr } from '@invoice-to-stock/shared';
import { decodeQrFromImage } from '../src/capture/qr-decode';
import { makePhoto, type PhotoOptions } from './fixtures/photo';

const CODE = buildAtQrText({
  issuerTaxId: '500000000',
  date: '2026-03-14',
  docNumber: 'FT 2026/1042',
  atcud: 'ABCD1234-1042',
  reducedBaseCents: 18450,
  intermediateBaseCents: 6210,
  normalBaseCents: 52380,
  hashChars: 'kLp9',
  certificateNumber: '1234',
});

async function found(options: PhotoOptions, text = CODE): Promise<string | null> {
  return (await decodeQrFromImage(await makePhoto(text, options))).text;
}

describe('finding the invoice code in a photo', () => {
  it('reads a clean page', async () => {
    expect(await found({ format: 'png' })).toBe(CODE);
  });

  it('returns something the QR parser accepts', async () => {
    const text = await found({});
    expect(text && parseAtQr(text).ok).toBe(true);
  });

  it.each<[string, PhotoOptions]>([
    ['at the top right', { corner: 'top-right' }],
    ['at the bottom left', { corner: 'bottom-left' }],
    ['small on the page', { qrFraction: 0.12 }],
    ['very small on the page', { qrFraction: 0.08 }],
    ['rotated a quarter turn', { rotateDegrees: 90 }],
    ['upside down', { rotateDegrees: 180 }],
    ['tilted 8 degrees', { rotateDegrees: 8 }],
    ['tilted 23 degrees', { rotateDegrees: -23 }],
    ['slightly out of focus', { blur: 1.4 }],
    ['heavily compressed', { jpegQuality: 35 }],
    ['unevenly lit', { shading: 0.6 }],
    ['washed out', { lowContrast: 0.6 }],
    ['noisy', { noise: 25 }],
    ['a small phone-size photo', { width: 900 }],
    ['a large photo', { width: 3200 }],
  ])('reads a code %s', async (_name, options) => {
    expect(await found(options)).toBe(CODE);
  });

  it('reads several problems at once, as real photos have', async () => {
    expect(await found({ rotateDegrees: 12, blur: 1, jpegQuality: 50, shading: 0.4, qrFraction: 0.14 })).toBe(CODE);
  });

  it('applies the camera orientation stored in the photo', async () => {
    const upright = await makePhoto(CODE, {});
    const sideways = await sharp(upright).rotate(90).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    expect((await decodeQrFromImage(sideways)).text).toBe(CODE);
  });

  it('finds nothing on a page without a code', async () => {
    const blank = await sharp({ create: { width: 1200, height: 1700, channels: 3, background: '#fff' } }).jpeg().toBuffer();
    expect(await decodeQrFromImage(blank)).toEqual({ text: null, all: [] });
  });

  it('returns a code that is not a Portuguese invoice, so the app can say so', async () => {
    expect(await found({}, 'https://example.com/menu')).toBe('https://example.com/menu');
  });

  it('prefers the invoice code when a page has two', async () => {
    const other = await makePhoto('https://example.com/promo', { corner: 'top-right', qrFraction: 0.2 });
    const withBoth = await sharp(other)
      .composite([{ input: await sharp(await makePhoto(CODE, { qrFraction: 0.5, corner: 'bottom-right', width: 400 })).resize(400).toBuffer(), left: 100, top: 1200 }])
      .jpeg()
      .toBuffer();
    const result = await decodeQrFromImage(withBoth);
    expect(result.text).toBe(CODE);
    expect(result.all).toContain('https://example.com/promo');
  });

  it('rejects data that is not an image', async () => {
    await expect(decodeQrFromImage(Buffer.from('not an image at all'))).rejects.toThrow();
  });

  it('handles several photos at once', async () => {
    const photos = await Promise.all([1, 2, 3, 4, 5].map((n) => makePhoto(CODE.replace('1042', String(1000 + n)), { rotateDegrees: n * 7 })));
    const results = await Promise.all(photos.map((p) => decodeQrFromImage(p)));
    results.forEach((r, i) => expect(r.text).toContain(String(1001 + i)));
  });
});
