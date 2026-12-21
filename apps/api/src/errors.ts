import type { ZodError, ZodType, z } from 'zod';

/** An error the client is allowed to see: stable machine code, human message, optional per-field messages. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
    /** Extra facts for the client, such as the id of the invoice that already exists. Merged into the response. */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const notFound = (what = 'Item') => new ApiError(404, 'not_found', `${what} not found`);
export const unauthenticated = () => new ApiError(401, 'unauthenticated', 'Sign in to continue');
export const forbidden = (message = 'You are not allowed to do that') => new ApiError(403, 'forbidden', message);

/** First message per field. Problems with the whole body use the key "_". */
export function zodFields(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_';
    fields[key] ??= issue.message;
  }
  return fields;
}

/** Validate untrusted input; throws a 400 ApiError listing every invalid field. */
export function parse<S extends ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ApiError(400, 'validation_error', 'Some fields need attention', zodFields(result.error));
  }
  return result.data;
}

/** Postgres error code for a unique constraint violation. */
export const PG_UNIQUE_VIOLATION = '23505';
/** Postgres error code for a foreign key violation. */
export const PG_FOREIGN_KEY_VIOLATION = '23503';

export function isPgError(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code;
}
