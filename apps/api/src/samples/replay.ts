import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { AiError, type AiClient } from '../ai/index.js';
import { prepareStoredImage } from '../capture/image.js';
import { SAMPLE_INVOICES_DIR } from '../paths.js';
import { SAMPLES, savedAnswerFor, type SampleInvoice } from './data.js';

/**
 * The "AI" of the public demo.
 *
 * Visitors have no key and must not be able to spend anyone's, so the demo never calls a model. When it is asked to read
 * one of its three sample invoices it answers with the reading saved for that picture; for any other picture it says
 * plainly that it cannot. The saved answer is the raw text a model would have returned, so it takes the same road as a
 * live answer: parsing, line checks, matching and the comparison with the QR code.
 */

const hash = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

export const sampleImagePath = (sample: SampleInvoice): string => `${SAMPLE_INVOICES_DIR}/${sample.id}.jpg`;

export const readSampleImage = (sample: SampleInvoice): Promise<Buffer> => readFile(sampleImagePath(sample));

let known: Promise<Map<string, SampleInvoice>> | null = null;

/**
 * Pictures are stored re-encoded, and that stored copy is what the AI is shown, so the saved readings are keyed by the
 * hash of the stored copy. Worked out once, the first time someone reads a picture in the demo.
 */
function knownPictures(): Promise<Map<string, SampleInvoice>> {
  known ??= (async () => {
    const map = new Map<string, SampleInvoice>();
    for (const sample of SAMPLES) {
      const stored = await prepareStoredImage(await readSampleImage(sample));
      map.set(hash(stored.bytes), sample);
    }
    return map;
  })().catch((error: unknown) => {
    known = null; // try again next time rather than failing for ever
    throw error;
  });
  return known;
}

export function createReplayClient(): AiClient {
  return {
    provider: 'openai-compatible',
    model: 'saved-demo-reading',
    async generate({ images }) {
      const pictures = await knownPictures();
      for (const image of images ?? []) {
        const sample = pictures.get(hash(image.data));
        if (sample) return savedAnswerFor(sample);
      }
      throw new AiError(
        'bad_request',
        'The demo can only read its three sample invoices, because it has no AI key. Install the app and add a free key in Settings to read your own, or type the lines in here.',
      );
    },
  };
}
