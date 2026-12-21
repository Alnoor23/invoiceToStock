import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiError, createAiClient } from '../src/ai/index.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const chat = (content: string | null) => json({ choices: [{ message: { content } }] });
const groq = () => createAiClient({ provider: 'groq', model: 'm', baseUrl: null, apiKey: 'gsk_secret_value_1234' });
const gemini = () => createAiClient({ provider: 'gemini', model: 'gemini-x', baseUrl: null, apiKey: 'AIza_secret_value_1234' });

afterEach(() => vi.restoreAllMocks());

async function failure(promise: Promise<unknown>): Promise<AiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiError);
    return error as AiError;
  }
  throw new Error('expected the call to fail');
}

describe('OpenAI-compatible client', () => {
  it('uses the provider address, ignoring any address in the settings for hosted providers', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(chat('hi'));
    await createAiClient({ provider: 'groq', model: 'm', baseUrl: 'https://evil.example/v1', apiKey: 'gsk_secret_value_1234' }).generate({ prompt: 'x' });
    expect(String(spy.mock.calls[0]![0])).toBe('https://api.groq.com/openai/v1/chat/completions');
  });

  it('lets Ollama and "other" use their own address, with no key header when there is no key', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(chat('hi'));
    await createAiClient({ provider: 'ollama', model: 'llava', baseUrl: 'http://192.168.1.5:11434/v1/', apiKey: null }).generate({ prompt: 'x' });
    expect(String(spy.mock.calls[0]![0])).toBe('http://192.168.1.5:11434/v1/chat/completions');
    expect((spy.mock.calls[0]![1]!.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it('sends pictures as data URLs and asks for JSON when told to', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(chat('{}'));
    await groq().generate({ prompt: 'read', system: 'be exact', json: true, images: [{ mime: 'image/jpeg', data: Buffer.from('abc') }] });
    const body = JSON.parse(String(spy.mock.calls[0]![1]!.body));
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0]).toEqual({ role: 'system', content: 'be exact' });
    expect(body.messages[1].content[1].image_url.url).toBe(`data:image/jpeg;base64,${Buffer.from('abc').toString('base64')}`);
    expect(body.temperature).toBe(0);
  });

  it('asks again without JSON mode when the provider rejects it', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ error: { message: 'response_format is not supported by this model' } }, 400))
      .mockResolvedValueOnce(chat('{"ok":true}'));
    await expect(groq().generate({ prompt: 'x', json: true })).resolves.toBe('{"ok":true}');
    expect(spy).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(spy.mock.calls[1]![1]!.body)).response_format).toBeUndefined();
  });

  it('does not retry unrelated bad requests', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: { message: 'image input is not supported' } }, 400));
    expect((await failure(groq().generate({ prompt: 'x', json: true }))).kind).toBe('bad_request');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('rejects empty answers', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(chat(null));
    expect((await failure(groq().generate({ prompt: 'x' }))).kind).toBe('bad_response');
  });
});

describe('Gemini client', () => {
  it('reports a blocked prompt in plain words', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ promptFeedback: { blockReason: 'SAFETY' } }));
    expect((await failure(gemini().generate({ prompt: 'x' }))).message).toMatch(/declined/);
  });

  it('joins multi-part answers and asks for JSON via generationConfig', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(json({ candidates: [{ content: { parts: [{ text: '{"a":' }, { text: '1}' }] } }] }));
    await expect(gemini().generate({ prompt: 'x', json: true })).resolves.toBe('{"a":1}');
    expect(JSON.parse(String(spy.mock.calls[0]![1]!.body)).generationConfig.responseMimeType).toBe('application/json');
  });

  it('puts the model name in the address safely', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    await createAiClient({ provider: 'gemini', model: '../../evil?x=1', baseUrl: null, apiKey: 'AIza_secret_value_1234' }).generate({ prompt: 'x' });
    const url = String(spy.mock.calls[0]![0]);
    expect(url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')).toBe(true);
    expect(url).not.toContain('../');
    expect(url).not.toContain('?x=1');
  });
});

describe('failures', () => {
  it('maps a timeout to its own message', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    const error = await failure(groq().generate({ prompt: 'x' }));
    expect(error.kind).toBe('timeout');
  });

  it('treats a non-JSON success as unusable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>captive portal</html>', { status: 200 }));
    expect((await failure(groq().generate({ prompt: 'x' }))).kind).toBe('bad_response');
  });

  it('refuses an oversized answer', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{}', { status: 200, headers: { 'content-length': String(50 * 1024 * 1024) } }),
    );
    expect((await failure(groq().generate({ prompt: 'x' }))).kind).toBe('bad_response');
  });

  it('removes the key from provider messages and keeps them short', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: { message: `bad key gsk_secret_value_1234 ${'long '.repeat(200)}` } }, 401));
    const error = await failure(groq().generate({ prompt: 'x' }));
    expect(error.message).not.toContain('gsk_secret_value_1234');
    expect(error.message.length).toBeLessThan(400);
  });
});
