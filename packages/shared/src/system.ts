import { z } from 'zod';

/** AI providers the extraction engine can talk to. `none` disables extraction. */
export const AI_PROVIDERS = ['none', 'gemini', 'groq', 'openrouter', 'mistral', 'openai-compatible', 'ollama'] as const;
export const aiProviderSchema = z.enum(AI_PROVIDERS);
export type AiProvider = z.infer<typeof aiProviderSchema>;

/** Country packs bundle the fiscal rules for one country (invoice QR checks, VAT rates). */
export const COUNTRY_PACKS = ['pt'] as const;
export const countryPackSchema = z.enum(COUNTRY_PACKS);
export type CountryPack = z.infer<typeof countryPackSchema>;

/** Response of GET /api/health. */
export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  database: z.enum(['up', 'down']),
  uptimeSeconds: z.number().nonnegative(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/**
 * Response of GET /api/config. Safe to expose publicly: it never contains
 * keys, URLs or anything else that could be used to reach a provider.
 */
export const publicConfigSchema = z.object({
  demoMode: z.boolean(),
  countryPack: countryPackSchema,
  ai: z.object({
    configured: z.boolean(),
    provider: aiProviderSchema,
  }),
  limits: z.object({
    maxUploadMb: z.number().positive(),
  }),
});
export type PublicConfig = z.infer<typeof publicConfigSchema>;
