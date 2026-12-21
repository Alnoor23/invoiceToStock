import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
import { looksLikeAtQr } from '@invoice-to-stock/shared';

/**
 * Finds QR codes in a photo or scan of an invoice.
 *
 * Phone photos are rarely clean: the code may be small, tilted, shaded or soft. One read is not enough, so this tries
 * the whole page at two sizes and then the page in overlapping tiles (which makes a small code larger relative to the
 * decoder's search window). It stops at the first Portuguese invoice code.
 */

export interface QrDecodeResult {
  /** The text of the best code found, preferring a Portuguese invoice code. Null when there is none. */
  text: string | null;
  /** Every distinct text found, best first. */
  all: string[];
}

const require = createRequire(import.meta.url);

let wasmReady = false;
function prepareWasm(): void {
  if (wasmReady) return;
  // Serve the decoder from node_modules: the default is a CDN download, which must never happen on a shop's computer.
  const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
  const bytes = new Uint8Array(wasm.byteLength);
  bytes.set(wasm);
  prepareZXingModule({ overrides: { wasmBinary: bytes.buffer } });
  wasmReady = true;
}

const READER_OPTIONS: ReaderOptions = {
  formats: ['QRCode'],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 4,
};

interface RawImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

async function readText(image: RawImage): Promise<string[]> {
  const results = await readBarcodes(
    // zxing-wasm only needs these three fields; Node has no ImageData class.
    { data: image.data, width: image.width, height: image.height, colorSpace: 'srgb' } as unknown as Parameters<typeof readBarcodes>[0],
    READER_OPTIONS,
  );
  return results.filter((r) => r.isValid && r.text).map((r) => r.text);
}

async function toRaw(pipeline: ReturnType<typeof sharp>): Promise<RawImage> {
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}

/** Where the work is spent: at most this many decodes run at once, so a burst of uploads cannot starve the server. */
const MAX_CONCURRENT = 2;
let running = 0;
const waiting: (() => void)[] = [];
async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await task();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

export async function decodeQrFromImage(input: Buffer): Promise<QrDecodeResult> {
  prepareWasm();
  return withSlot(async () => {
    const found: string[] = [];
    const add = (texts: string[]): boolean => {
      for (const text of texts) if (!found.includes(text)) found.push(text);
      return found.some(looksLikeAtQr);
    };
    const finish = (): QrDecodeResult => {
      const ordered = [...found.filter(looksLikeAtQr), ...found.filter((t) => !looksLikeAtQr(t))];
      return { text: ordered[0] ?? null, all: ordered };
    };

    // .rotate() applies the camera's orientation, so a phone held sideways is read upright.
    const base = () => sharp(input, { limitInputPixels: 120_000_000, failOn: 'error' }).rotate().flatten({ background: '#ffffff' });

    // 1. The whole page at full detail.
    const full = await toRaw(base().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }));
    if (add(await readText(full))) return finish();

    // 2. Smaller and with the contrast stretched: helps with shaded or washed-out photos.
    const small = await toRaw(
      base().resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true }).greyscale().normalise(),
    );
    if (add(await readText(small))) return finish();

    // 3. Overlapping tiles of the full image, so a small code fills more of the view.
    const cols = 3;
    const rows = 3;
    const tileW = Math.ceil(full.width / cols);
    const tileH = Math.ceil(full.height / rows);
    const overlapX = Math.floor(tileW * 0.35);
    const overlapY = Math.floor(tileH * 0.35);
    if (full.width >= 600 && full.height >= 600) {
      const whole = sharp(Buffer.from(full.data.buffer, full.data.byteOffset, full.data.byteLength), {
        raw: { width: full.width, height: full.height, channels: 4 },
      });
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
          const left = Math.max(0, col * tileW - overlapX);
          const top = Math.max(0, row * tileH - overlapY);
          const width = Math.min(full.width - left, tileW + 2 * overlapX);
          const height = Math.min(full.height - top, tileH + 2 * overlapY);
          const tile = await toRaw(whole.clone().extract({ left, top, width, height }).normalise());
          if (add(await readText(tile))) return finish();
        }
      }
    }
    return finish();
  });
}
