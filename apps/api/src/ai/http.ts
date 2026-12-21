import { AiError } from './types.js';

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

interface PostOptions {
  headers: Record<string, string>;
  body: unknown;
  timeoutMs?: number;
  /** Values (API keys) that must never appear in an error message. */
  secrets?: (string | null)[];
}

/** Remove secrets and keep messages short enough for a toast. */
function clean(text: string, secrets: (string | null)[]): string {
  let result = text;
  for (const secret of secrets) if (secret && secret.length >= 6) result = result.split(secret).join('***');
  result = result.replace(/\s+/g, ' ').trim();
  return result.length > 240 ? `${result.slice(0, 237)}...` : result;
}

/** The provider's own explanation, if it sent one in the usual `{ error: { message } }` shape. */
function providerMessage(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return null;
}

/**
 * POST JSON and parse the JSON answer. Redirects are refused (so a key is never forwarded elsewhere),
 * every call has a timeout, and failures become AiErrors with plain-language messages.
 */
export async function postJson(url: string, { headers, body, timeoutMs = 60_000, secrets = [] }: PostOptions): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new AiError('timeout', 'The AI provider took too long to answer. Try again in a moment.');
    }
    throw new AiError('network', 'Could not reach the AI provider. Check the address and your internet connection.');
  }

  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MAX_RESPONSE_BYTES) throw new AiError('bad_response', 'The AI provider sent back too much data.');
  const text = await response.text().catch(() => '');
  if (text.length > MAX_RESPONSE_BYTES) throw new AiError('bad_response', 'The AI provider sent back too much data.');

  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // not JSON; handled below
  }

  if (response.ok) {
    if (parsed === null) throw new AiError('bad_response', 'The AI provider answered with something unexpected.');
    return parsed;
  }

  const detail = providerMessage(parsed);
  const extra = detail ? ` (${clean(detail, secrets)})` : '';
  if (response.status === 401 || response.status === 403) {
    throw new AiError('auth', `The AI provider refused the key. Check that it is correct and still active.${extra}`);
  }
  if (response.status === 429) {
    throw new AiError('rate_limit', `The AI provider says you have used up your allowance for now. Wait a bit or try another provider.${extra}`);
  }
  if (response.status === 408 || response.status >= 500) {
    throw new AiError('unavailable', `The AI provider is having problems right now. Try again later.${extra}`);
  }
  throw new AiError('bad_request', `The AI provider did not accept the request.${extra}`);
}
