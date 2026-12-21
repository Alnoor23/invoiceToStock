import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import type { SampleInfo } from '@invoice-to-stock/shared';
import { requireAuth } from '../auth/plugin.js';
import { ApiError } from '../errors.js';
import { SAMPLES, sampleById, taxed } from '../samples/data.js';
import { readSampleImage } from '../samples/replay.js';

/** The demo's sample invoices: what they are about, and their pictures. Only demo sandboxes have them. */
export async function sampleRoutes(app: FastifyInstance) {
  const thumbnails = new Map<string, Buffer>();

  const demoOnly = (request: Parameters<typeof requireAuth>[0]) => {
    const auth = requireAuth(request);
    if (auth.workspace.kind !== 'demo') throw new ApiError(404, 'not_found', 'Sample invoices are only in the demo.');
    return auth;
  };

  app.get('/api/samples', async (request): Promise<SampleInfo[]> => {
    demoOnly(request);
    return SAMPLES.map((sample) => ({
      id: sample.id,
      title: sample.title,
      blurb: sample.blurb,
      tryThis: sample.tryThis,
      supplierName: sample.supplier.name,
      docNumber: sample.docNumber,
      grossCents: taxed(sample).grossCents,
      lines: sample.lines.length,
    }));
  });

  app.get<{ Params: { id: string }; Querystring: { w?: string } }>('/api/samples/:id/image', async (request, reply) => {
    demoOnly(request);
    const sample = sampleById(request.params.id);
    if (!sample) throw new ApiError(404, 'not_found', 'No such sample.');
    const width = request.query.w === 'thumb' ? 480 : null;

    let bytes: Buffer;
    if (width) {
      let cached = thumbnails.get(sample.id);
      if (!cached) {
        cached = await sharp(await readSampleImage(sample)).resize({ width }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
        thumbnails.set(sample.id, cached);
      }
      bytes = cached;
    } else {
      bytes = await readSampleImage(sample);
    }
    return reply
      .header('content-type', 'image/jpeg')
      // The pictures never change, so the browser may keep them; the API default of no-store would refetch every time.
      .header('cache-control', 'private, max-age=86400')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .send(bytes);
  });
}
