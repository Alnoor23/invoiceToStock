import { z } from 'zod';
import { aiProviderSchema, type AiProvider } from './system';

// ---- Appearance ----

/** Accent colours are a short, tested list (never free colour pickers) so text on buttons always stays readable. */
export const ACCENTS = ['cobalt', 'teal', 'plum', 'rust', 'slate'] as const;
export const THEMES = ['system', 'light', 'dark'] as const;
export const TEXT_SIZES = ['normal', 'large', 'larger'] as const;

export const appearanceSchema = z.object({
  accent: z.enum(ACCENTS),
  theme: z.enum(THEMES),
  textSize: z.enum(TEXT_SIZES),
});
export type Appearance = z.infer<typeof appearanceSchema>;

export const DEFAULT_APPEARANCE: Appearance = { accent: 'cobalt', theme: 'system', textSize: 'normal' };

export const appearanceUpdateSchema = appearanceSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, { error: 'Nothing to change' });
export type AppearanceUpdate = z.infer<typeof appearanceUpdateSchema>;

// ---- Shop ----

export const shopUpdateSchema = z.object({
  name: z.string().trim().min(1, { error: 'Enter your shop name' }).max(120, { error: 'Use at most 120 characters' }),
});
export type ShopUpdate = z.infer<typeof shopUpdateSchema>;

// ---- AI provider ----

export interface AiProviderInfo {
  label: string;
  /** The address requests go to. Fixed for hosted providers; a starting point for the ones you run yourself. */
  baseUrl: string | null;
  /** Whether the address can be changed (only for providers you run yourself). */
  editableBaseUrl: boolean;
  needsKey: boolean;
  defaultModel: string;
  /** Shown under the model field. */
  modelHint: string;
  /** Where to get a key (or, for Ollama, the program). */
  keyUrl: string | null;
}

/** Everything the app needs to know about each provider. The FAQ in Settings is written from this. */
export const AI_PROVIDER_INFO: Record<Exclude<AiProvider, 'none'>, AiProviderInfo> = {
  gemini: {
    label: 'Google Gemini',
    baseUrl: null,
    editableBaseUrl: false,
    needsKey: true,
    defaultModel: 'gemini-2.5-flash',
    modelHint: 'A Gemini model that accepts images. The default has a free tier.',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    editableBaseUrl: false,
    needsKey: true,
    defaultModel: 'qwen/qwen3.8-27b',
    modelHint: 'Only some Groq models accept images. Check Groq’s vision page if the test fails.',
    keyUrl: 'https://console.groq.com/keys',
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    editableBaseUrl: false,
    needsKey: true,
    defaultModel: '',
    modelHint: 'Choose a model that accepts images. Free ones have “:free” at the end of the name.',
    keyUrl: 'https://openrouter.ai/keys',
  },
  mistral: {
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    editableBaseUrl: false,
    needsKey: true,
    defaultModel: 'mistral-small-latest',
    modelHint: 'A Mistral model that accepts images.',
    keyUrl: 'https://console.mistral.ai/api-keys',
  },
  ollama: {
    label: 'Ollama (on your own computer)',
    baseUrl: 'http://localhost:11434/v1',
    editableBaseUrl: true,
    needsKey: false,
    defaultModel: '',
    modelHint: 'A vision model you have pulled, for example qwen2.5vl.',
    keyUrl: 'https://ollama.com/download',
  },
  'openai-compatible': {
    label: 'Other (OpenAI-compatible)',
    baseUrl: null,
    editableBaseUrl: true,
    needsKey: false,
    defaultModel: '',
    modelHint: 'The model name your provider uses. It must accept images.',
    keyUrl: null,
  },
};

export const aiSettingsUpdateSchema = z.object({
  provider: aiProviderSchema,
  model: z.string().trim().max(200).optional(),
  baseUrl: z.string().trim().max(300).optional(),
  /** Leave out to keep the saved key. It is never sent back to the browser. */
  apiKey: z.string().trim().max(500).optional(),
});
export type AiSettingsUpdate = z.infer<typeof aiSettingsUpdateSchema>;

export const aiTestResultSchema = z.object({
  ok: z.boolean(),
  /** True when the model read the test image correctly, so it can read invoices. */
  vision: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  message: z.string(),
});
export type AiTestResult = z.infer<typeof aiTestResultSchema>;

// ---- Everything on the Settings page ----

export const settingsSchema = z.object({
  shop: z.object({ name: z.string() }),
  appearance: appearanceSchema,
  ai: z.object({
    provider: aiProviderSchema,
    model: z.string().nullable(),
    baseUrl: z.string().nullable(),
    hasKey: z.boolean(),
    /** Last four characters of the saved key, so people can tell which one it is. */
    keyLast4: z.string().nullable(),
    /** Where the active setup comes from: saved here, set on the server, or not set. */
    source: z.enum(['workspace', 'server', 'none']),
    /** Why this section cannot be changed in this workspace. */
    locked: z.enum(['demo']).nullable(),
  }),
  connection: z.object({
    /** Addresses a phone on the same wifi might use, e.g. http://192.168.1.20:3000. */
    lanUrls: z.array(z.string()),
    /** True when the app is served over HTTPS, which the live camera needs. */
    secure: z.boolean(),
  }),
});
export type Settings = z.infer<typeof settingsSchema>;
