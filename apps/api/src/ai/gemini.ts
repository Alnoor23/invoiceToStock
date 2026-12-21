import { postJson } from './http.js';
import { AiError, type AiClient, type AiRequest, type AiSettings } from './types.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta';

interface GeminiAnswer {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

/** Google Gemini through its own REST API (the key travels in a header, never in the address). */
export function createGeminiClient(settings: AiSettings): AiClient {
  const { model, apiKey } = settings;
  return {
    provider: 'gemini',
    model,
    async generate(request: AiRequest): Promise<string> {
      const body = {
        ...(request.system && { systemInstruction: { parts: [{ text: request.system }] } }),
        contents: [
          {
            role: 'user',
            parts: [
              { text: request.prompt },
              ...(request.images ?? []).map((image) => ({
                inlineData: { mimeType: image.mime, data: image.data.toString('base64') },
              })),
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: request.maxOutputTokens ?? 4096,
          ...(request.json && { responseMimeType: 'application/json' }),
        },
      };
      const answer = (await postJson(`${ENDPOINT}/models/${encodeURIComponent(model)}:generateContent`, {
        headers: { 'x-goog-api-key': apiKey ?? '' },
        body,
        secrets: [apiKey],
      })) as GeminiAnswer;

      if (answer.promptFeedback?.blockReason) {
        throw new AiError('bad_request', 'The AI provider declined to read this image.');
      }
      const text = answer.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
      if (!text) throw new AiError('bad_response', 'The AI provider returned an empty answer.');
      return text;
    },
  };
}
