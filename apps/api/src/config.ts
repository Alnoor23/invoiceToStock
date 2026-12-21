import { z } from 'zod';
import { AI_PROVIDERS, aiProviderSchema, countryPackSchema } from '@invoice-to-stock/shared';

/** "true"/"false"/"1"/"0" (case-insensitive) → boolean. Unset or empty uses the fallback; anything else is an error. */
const booleanFromEnv = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      const value = raw?.trim().toLowerCase();
      if (value === undefined || value === '') return fallback;
      if (['true', '1', 'yes', 'on'].includes(value)) return true;
      if (['false', '0', 'no', 'off'].includes(value)) return false;
      ctx.addIssue({ code: 'custom', message: 'must be true or false' });
      return z.NEVER;
    });

/** Empty strings in a .env file mean "not set". */
const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === '' ? undefined : value));

const numberFromEnv = () => z.coerce.number({ error: 'must be a number' });

/** An optional http(s) address, e.g. https://stock.example.com */
const optionalHttpUrl = optionalString.pipe(
  z
    .string()
    .refine(
      (value) => {
        try {
          const { protocol } = new URL(value);
          return protocol === 'http:' || protocol === 'https:';
        } catch {
          return false;
        }
      },
      { error: 'must be a full address like https://stock.example.com' },
    )
    .optional(),
);

/**
 * A folder the app is served from, like /demo/invoice-to-stock. "/" and an empty value both mean the root.
 * Only plain characters are accepted, so the value is safe to put into cookies, redirects and headers.
 */
const BASE_PATH_RULE = /^\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*\/?$/;

/** "/demo/x/" → "/demo/x", "/" → "". Null when the text is not a usable path. */
export function normalizeBasePath(text: string): string | null {
  if (text === '/' || text === '') return '';
  if (!BASE_PATH_RULE.test(text)) return null;
  const path = text.replace(/\/+$/, '');
  return path.split('/').some((part) => /^\.+$/.test(part)) ? null : path;
}

const DATABASE_URL_HINT = 'must be set, e.g. postgres://user:pass@host:5432/db';

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: numberFromEnv().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string({ error: DATABASE_URL_HINT }).min(1, DATABASE_URL_HINT),
  AUTO_MIGRATE: booleanFromEnv(true),
  TRUST_PROXY: booleanFromEnv(false),
  RATE_LIMIT_PER_MINUTE: numberFromEnv().int().min(1).default(120),

  PUBLIC_URL: optionalHttpUrl,
  /**
   * Serve the app under a folder instead of the root, e.g. /demo/invoice-to-stock. Defaults to the path of PUBLIC_URL.
   * The proxy in front must pass the folder through unchanged.
   */
  BASE_PATH: optionalString.pipe(
    z
      .string()
      .refine((value) => normalizeBasePath(value) !== null, {
        error: 'must look like /demo/stock, using letters, digits and - _ . ~ between slashes',
      })
      .optional(),
  ),
  SESSION_TTL_DAYS: numberFromEnv().int().min(1).max(365).default(30),
  LOGIN_RATE_LIMIT_PER_MINUTE: numberFromEnv().int().min(1).default(10),
  /** Calls that spend the shop's AI allowance (connection test, reading invoices). Per signed-in IP, per minute. */
  AI_RATE_LIMIT_PER_MINUTE: numberFromEnv().int().min(1).default(10),

  DEMO_MODE: booleanFromEnv(false),
  DEMO_TTL_MINUTES: numberFromEnv().int().min(5).max(1440).default(120),
  DEMO_MAX_WORKSPACES: numberFromEnv().int().min(1).max(10_000).default(200),
  DEMO_STARTS_PER_HOUR: numberFromEnv().int().min(1).default(5),
  COUNTRY_PACK: countryPackSchema.default('pt'),
  MAX_UPLOAD_MB: numberFromEnv().positive().max(100).default(10),

  AI_PROVIDER: aiProviderSchema.default('none'),
  AI_API_KEY: optionalString,
  AI_MODEL: optionalString,
  AI_BASE_URL: optionalString,

  WEB_DIST_DIR: optionalString,

  /** Where the app keeps its own files (the secret key for saved API keys). Back this folder up with the database. */
  DATA_DIR: z.string().trim().min(1).default('./data'),
  /** Optional: encrypts saved API keys instead of the generated DATA_DIR/secret.key. Keep it out of backups of the database. */
  APP_SECRET: optionalString.pipe(z.string().min(32, { error: 'must be at least 32 characters' }).optional()),
  /** The address phones on the same wifi should use, e.g. http://192.168.1.20:3000 (the installer sets it). */
  LAN_URL: optionalHttpUrl,
});

/**
 * Rules that span several settings. `when: () => true` makes them run even when an unrelated
 * setting failed validation, so people see every problem in one go instead of fixing them one by one.
 * If AI_PROVIDER itself is invalid, these rules still see the raw text, so each one matches only real
 * provider names; an unknown provider is reported once, on AI_PROVIDER, and nothing else piles on.
 */
const PROVIDERS_NEEDING_MODEL: readonly string[] = AI_PROVIDERS.filter((name) => name !== 'none');

const envSchema = baseSchema
  .refine((env) => !(['gemini', 'groq', 'openrouter', 'mistral'].includes(env.AI_PROVIDER) && !env.AI_API_KEY), {
    path: ['AI_API_KEY'],
    message: 'required when AI_PROVIDER is gemini, groq, openrouter or mistral',
    when: () => true,
  })
  .refine((env) => !(['openai-compatible', 'ollama'].includes(env.AI_PROVIDER) && !env.AI_BASE_URL), {
    path: ['AI_BASE_URL'],
    message: 'required when AI_PROVIDER is openai-compatible or ollama',
    when: () => true,
  })
  .refine((env) => !(PROVIDERS_NEEDING_MODEL.includes(env.AI_PROVIDER) && !env.AI_MODEL), {
    path: ['AI_MODEL'],
    message: 'required whenever AI_PROVIDER is not none',
    when: () => true,
  });

/** Settles BASE_PATH: what was asked for, else the path of PUBLIC_URL, else the root (""). */
const configSchema = envSchema.transform((env, ctx) => {
  let basePath = env.BASE_PATH !== undefined ? normalizeBasePath(env.BASE_PATH) : '';
  if (env.BASE_PATH === undefined && env.PUBLIC_URL) {
    basePath = normalizeBasePath(new URL(env.PUBLIC_URL).pathname);
    if (basePath === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_URL'],
        message: 'its path may only use letters, digits and - _ . ~ between slashes (or set BASE_PATH)',
      });
      return z.NEVER;
    }
  }
  return { ...env, BASE_PATH: basePath ?? '' };
});

export type Config = z.infer<typeof configSchema>;

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Parse and validate environment variables. Throws ConfigError listing every problem at once. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => {
        const key = issue.path.join('.') || 'config';
        return `${key}: ${issue.message}`;
      }),
    );
  }
  return result.data;
}
