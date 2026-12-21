import { postJson } from './http.js';
import { AiError, type AiClient, type AiRequest, type AiSettings } from './types.js';

interface ChatAnswer {
  choices?: { message?: { content?: string | null } }[];
}

/**
 * Anything that speaks the OpenAI "chat completions" dialect: Groq, OpenRouter, Mistral, Ollama and many
 * others. The address and the key decide which one it is.
 */
export function createOpenAiCompatibleClient(settings: AiSettings): AiClient {
  const { provider, model, apiKey } = settings;
  const baseUrl = (settings.baseUrl ?? '').replace(/\/+$/, '');

  async function send(request: AiRequest, withJsonMode: boolean): Promise<string> {
    const userContent: unknown[] = [{ type: 'text', text: request.prompt }];
    for (const image of request.images ?? []) {
      userContent.push({
        type: 'image_url',
        image_url: { url: `data:${image.mime};base64,${image.data.toString('base64')}` },
      });
    }
    const body = {
      model,
      temperature: 0,
      max_tokens: request.maxOutputTokens ?? 4096,
      ...(withJsonMode && { response_format: { type: 'json_object' } }),
      messages: [
        ...(request.system ? [{ role: 'system', content: request.system }] : []),
        { role: 'user', content: userContent },
      ],
    };
    const answer = (await postJson(`${baseUrl}/chat/completions`, {
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      body,
      secrets: [apiKey],
    })) as ChatAnswer;
    const text = answer.choices?.[0]?.message?.content;
    if (!text) throw new AiError('bad_response', 'The AI provider returned an empty answer.');
    return text;
  }

  return {
    provider,
    model,
    async generate(request) {
      try {
        return await send(request, request.json === true);
      } catch (error) {
        // Some providers reject JSON mode. Ask again without it; the caller validates the JSON itself anyway.
        if (request.json && error instanceof AiError && error.kind === 'bad_request' && /response_format|json/i.test(error.message)) {
          return send(request, false);
        }
        throw error;
      }
    },
  };
}
