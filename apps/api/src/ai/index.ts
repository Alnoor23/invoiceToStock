import { AI_PROVIDER_INFO } from '@invoice-to-stock/shared';
import { createGeminiClient } from './gemini.js';
import { createOpenAiCompatibleClient } from './openai.js';
import type { AiClient, AiSettings } from './types.js';

export { AiError, type AiClient, type AiErrorKind, type AiImage, type AiRequest, type AiSettings } from './types.js';

export function createAiClient(settings: AiSettings): AiClient {
  if (settings.provider === 'gemini') return createGeminiClient(settings);
  const info = AI_PROVIDER_INFO[settings.provider];
  // Hosted providers always use their own address; only Ollama and "other" take an address from the settings.
  const baseUrl = info.editableBaseUrl ? (settings.baseUrl ?? info.baseUrl) : info.baseUrl;
  return createOpenAiCompatibleClient({ ...settings, baseUrl });
}
