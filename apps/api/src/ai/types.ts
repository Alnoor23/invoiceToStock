import type { AiProvider } from '@invoice-to-stock/shared';

export interface AiImage {
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  data: Buffer;
}

export interface AiRequest {
  system?: string;
  prompt: string;
  images?: AiImage[];
  /** Ask for a JSON answer. */
  json?: boolean;
  maxOutputTokens?: number;
}

/** What is needed to talk to one provider. */
export interface AiSettings {
  provider: Exclude<AiProvider, 'none'>;
  model: string;
  baseUrl: string | null;
  apiKey: string | null;
}

export interface AiClient {
  readonly provider: AiSettings['provider'];
  readonly model: string;
  /** Send one request and return the model's text answer. Throws AiError. */
  generate(request: AiRequest): Promise<string>;
}

export type AiErrorKind =
  | 'auth' // the key was refused
  | 'rate_limit' // too many requests, or the free allowance is used up
  | 'bad_request' // the provider did not accept the request (often: the model cannot read images)
  | 'unavailable' // the provider had a problem
  | 'timeout'
  | 'network' // could not reach the provider at all
  | 'bad_response'; // answered, but not in a form we can use

/** A provider problem, worded for the person using the app. Never contains an API key. */
export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}
