import sharp from 'sharp';
import { encode } from 'uqr';

/**
 * Makes pictures that look like phone photos of an invoice, so the QR search can be tested without real photos.
 * The page has a title, rows of "text", and the QR code in a corner, then gets the damage a camera adds.
 */

export interface PhotoOptions {
  /** Page width in pixels before any damage. */
  width?: number;
  /** The code's width as a fraction of the page width. */
  qrFraction?: number;
  corner?: 'top-right' | 'bottom-left' | 'bottom-right';
  rotateDegrees?: number;
  blur?: number;
  jpegQuality?: number;
  /** Darken one side, like uneven light. 0 to 1. */
  shading?: number;
  /** Squash the image contrast. 0 to 1. */
  lowContrast?: number;
  /** Add camera noise of this size. */
  noise?: number;
  format?: 'jpeg' | 'png';
}

export function qrSvg(text: string, pixels: number): string {
  const { data, size } = encode(text, { ecc: 'M', border: 0 });
  const quiet = 4;
  const module = pixels / (size + 2 * quiet);
  let path = '';
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (data[y]![x]) path += `M${((x + quiet) * module).toFixed(3)} ${((y + quiet) * module).toFixed(3)}h${module.toFixed(3)}v${module.toFixed(3)}h-${module.toFixed(3)}z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="0 0 ${pixels} ${pixels}"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

export async function makePhoto(text: string, options: PhotoOptions = {}): Promise<Buffer> {
  const width = options.width ?? 1600;
  const height = Math.round(width * 1.41);
  const qrSize = Math.round(width * (options.qrFraction ?? 0.22));
  const margin = Math.round(width * 0.06);
  const corner = options.corner ?? 'bottom-right';
  const left = corner.endsWith('left') ? margin : width - margin - qrSize;
  const top = corner.startsWith('top') ? margin : height - margin - qrSize;

  let rows = '';
  for (let i = 0; i < 28; i += 1) {
    const w = 0.35 + ((i * 37) % 55) / 100;
    rows += `<rect x="${margin}" y="${Math.round(height * 0.18 + i * height * 0.022)}" width="${Math.round((width - 2 * margin) * w)}" height="${Math.round(height * 0.009)}" fill="#333"/>`;
  }
  const page = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fbfbf8"/><rect x="${margin}" y="${margin}" width="${Math.round(width * 0.4)}" height="${Math.round(height * 0.04)}" fill="#111"/>${rows}</svg>`;

  let image = sharp(Buffer.from(page)).composite([{ input: Buffer.from(qrSvg(text, qrSize)), left, top }]);
  let buffer = await image.png().toBuffer();

  if (options.shading) {
    const shade = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${options.shading}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`;
    buffer = await sharp(buffer).composite([{ input: Buffer.from(shade) }]).png().toBuffer();
  }
  if (options.lowContrast) {
    const k = 1 - options.lowContrast;
    buffer = await sharp(buffer).linear(k, 128 * (1 - k)).png().toBuffer();
  }
  if (options.rotateDegrees) {
    buffer = await sharp(buffer).rotate(options.rotateDegrees, { background: '#7a7468' }).png().toBuffer();
  }
  if (options.blur) buffer = await sharp(buffer).blur(options.blur).png().toBuffer();
  if (options.noise) {
    const meta = await sharp(buffer).metadata();
    const w = meta.width ?? width;
    const h = meta.height ?? height;
    const noise = await sharp({ create: { width: w, height: h, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: options.noise } } }).png().toBuffer();
    buffer = await sharp(buffer).composite([{ input: noise, blend: 'overlay' }]).png().toBuffer();
  }
  image = sharp(buffer);
  return options.format === 'png' ? image.png().toBuffer() : image.jpeg({ quality: options.jpegQuality ?? 85 }).toBuffer();
}
