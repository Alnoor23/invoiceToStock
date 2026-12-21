// Settings: shop, appearance, AI provider and key vault, AI connection test. Needs TEST_DATABASE_URL.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_IMAGE_PNG } from '../src/ai/test-image.js';
import { client, createOwner, createTestContext, TEST_DB_URL, signIn, type TestContext } from './helpers.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const PASSWORD = 'correct horse battery';
const GEMINI_KEY = 'AIzaSyTestKeyNeverReal0001';

async function newOwner(ctx: TestContext, email: string) {
  const { workspaceId } = await createOwner(ctx, { email, password: PASSWORD, shopName: `Shop of ${email}` });
  return { workspaceId, api: client(ctx.app, await signIn(ctx, email, PASSWORD)) };
}

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => handler(String(input), init ?? {}));
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const geminiAnswer = (text: string) => json({ candidates: [{ content: { parts: [{ text }] } }] });

afterEach(() => vi.restoreAllMocks());

describeDb('settings need a signed-in user', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(async () => ctx?.close());

  it.each([
    ['GET', '/api/settings'],
    ['PATCH', '/api/settings/shop'],
    ['PATCH', '/api/settings/appearance'],
    ['PUT', '/api/settings/ai'],
    ['DELETE', '/api/settings/ai'],
    ['POST', '/api/settings/ai/test'],
    ['GET', '/api/export/stock.csv'],
  ])('%s %s answers 401', async (method, url) => {
    const response = await ctx.app.inject({ method: method as 'GET', url, payload: method === 'GET' || method === 'DELETE' ? undefined : {} });
    expect(response.statusCode).toBe(401);
  });
});

describeDb('shop and appearance', () => {
  let ctx: TestContext;
  let api: Awaited<ReturnType<typeof newOwner>>['api'];
  beforeAll(async () => {
    ctx = await createTestContext();
    ({ api } = await newOwner(ctx, 'a@example.com'));
  });
  afterAll(async () => ctx?.close());

  it('starts with the shop name and default appearance', async () => {
    const response = await api.get('/api/settings');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      shop: { name: 'Shop of a@example.com' },
      appearance: { accent: 'cobalt', theme: 'system', textSize: 'normal' },
      ai: { provider: 'none', hasKey: false, source: 'none', locked: null },
    });
  });

  it('renames the shop and trims the name', async () => {
    const response = await api.patch('/api/settings/shop', { name: '  Mercearia Central  ' });
    expect(response.statusCode).toBe(200);
    expect(response.json().shop.name).toBe('Mercearia Central');
    expect((await api.get('/api/session')).json().workspace.name).toBe('Mercearia Central');
  });

  it.each([[{ name: '' }], [{ name: '   ' }], [{ name: 'x'.repeat(200) }], [{}]])('rejects the shop name %j', async (body) => {
    const response = await api.patch('/api/settings/shop', body);
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('validation_error');
  });

  it('changes one appearance setting and keeps the others', async () => {
    await api.patch('/api/settings/appearance', { accent: 'plum' });
    const response = await api.patch('/api/settings/appearance', { textSize: 'large' });
    expect(response.json().appearance).toEqual({ accent: 'plum', theme: 'system', textSize: 'large' });
    await api.patch('/api/settings/appearance', { theme: 'dark' });
    expect((await api.get('/api/settings')).json().appearance).toEqual({ accent: 'plum', theme: 'dark', textSize: 'large' });
  });

  it('puts the appearance into the session so the page can apply it before it first paints', async () => {
    const session = (await api.get('/api/session')).json();
    expect(session.workspace.appearance).toEqual({ accent: 'plum', theme: 'dark', textSize: 'large' });
  });

  it.each([[{ accent: 'neon' }], [{ theme: 'blue' }], [{ textSize: 'huge' }], [{ accent: 5 }]])('rejects appearance %j', async (body) => {
    const response = await api.patch('/api/settings/appearance', body);
    expect(response.statusCode).toBe(400);
  });

  it('keeps each shop separate', async () => {
    const other = await newOwner(ctx, 'b@example.com');
    expect((await other.api.get('/api/settings')).json()).toMatchObject({
      shop: { name: 'Shop of b@example.com' },
      appearance: { accent: 'cobalt', theme: 'system', textSize: 'normal' },
    });
  });
});

describeDb('AI provider and key', () => {
  let ctx: TestContext;
  let api: Awaited<ReturnType<typeof newOwner>>['api'];
  let workspaceId: string;
  beforeAll(async () => {
    ctx = await createTestContext();
    ({ api, workspaceId } = await newOwner(ctx, 'ai@example.com'));
  });
  afterAll(async () => ctx?.close());

  const stored = async () =>
    (await ctx.pool.query('SELECT * FROM ai_credentials WHERE workspace_id = $1', [workspaceId])).rows[0];

  it('requires a key for hosted providers', async () => {
    const response = await api.put('/api/settings/ai', { provider: 'gemini' });
    expect(response.statusCode).toBe(400);
    expect(response.json().fields.apiKey).toMatch(/Paste your API key/);
  });

  it.each([['short'], ['has a space in the middle of it'], ['line one\nline two key']])('refuses the key %j', async (apiKey) => {
    const response = await api.put('/api/settings/ai', { provider: 'gemini', apiKey });
    expect(response.statusCode).toBe(400);
    expect(response.json().fields.apiKey).toBeDefined();
  });

  it('trims spaces and a trailing newline from a pasted key', async () => {
    const response = await api.put('/api/settings/ai', { provider: 'gemini', apiKey: `  ${GEMINI_KEY}\n` });
    expect(response.statusCode).toBe(200);
    expect(ctx.vault!.open((await stored()).api_key_enc, `ai-key:${workspaceId}:gemini`)).toBe(GEMINI_KEY);
    await api.delete('/api/settings/ai');
  });

  it('refuses unknown providers', async () => {
    expect((await api.put('/api/settings/ai', { provider: 'skynet', apiKey: GEMINI_KEY })).statusCode).toBe(400);
  });

  it('saves the key encrypted and never sends it back', async () => {
    const response = await api.put('/api/settings/ai', { provider: 'gemini', apiKey: GEMINI_KEY });
    expect(response.statusCode).toBe(200);
    expect(response.json().ai).toEqual({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      baseUrl: null,
      hasKey: true,
      keyLast4: '0001',
      source: 'workspace',
      locked: null,
    });
    expect(response.body).not.toContain(GEMINI_KEY);
    expect((await api.get('/api/settings')).body).not.toContain(GEMINI_KEY);

    const row = await stored();
    expect(row.api_key_enc).toMatch(/^v1\./);
    expect(JSON.stringify(row)).not.toContain(GEMINI_KEY);
    expect(ctx.vault!.open(row.api_key_enc, `ai-key:${workspaceId}:gemini`)).toBe(GEMINI_KEY);
  });

  it('keeps the saved key when only the model changes', async () => {
    const before = (await stored()).api_key_enc;
    const response = await api.put('/api/settings/ai', { provider: 'gemini', model: 'gemini-2.5-flash-lite' });
    expect(response.statusCode).toBe(200);
    expect(response.json().ai).toMatchObject({ model: 'gemini-2.5-flash-lite', hasKey: true, keyLast4: '0001' });
    expect((await stored()).api_key_enc).toBe(before);
  });

  it('replaces the key when a new one is given', async () => {
    const response = await api.put('/api/settings/ai', { provider: 'gemini', apiKey: 'AIzaSyAnotherTestKey9999' });
    expect(response.json().ai.keyLast4).toBe('9999');
  });

  it('asks for a new key when the provider changes', async () => {
    const response = await api.put('/api/settings/ai', { provider: 'groq' });
    expect(response.statusCode).toBe(400);
    expect(response.json().fields.apiKey).toBeDefined();
    expect((await stored()).provider).toBe('gemini');
  });

  it('needs a model name where there is no sensible default', async () => {
    const response = await api.put('/api/settings/ai', { provider: 'openrouter', apiKey: 'sk-or-test-key-0000' });
    expect(response.statusCode).toBe(400);
    expect(response.json().fields.model).toBeDefined();
  });

  it('lets Ollama run without a key and validates the address', async () => {
    const bad = await api.put('/api/settings/ai', { provider: 'ollama', model: 'llava', baseUrl: 'file:///etc/passwd' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().fields.baseUrl).toBeDefined();
    for (const baseUrl of ['http://user:pass@host/v1', 'http://host/v1?token=1', 'ftp://host/v1', 'not a url']) {
      const response = await api.put('/api/settings/ai', { provider: 'ollama', model: 'llava', baseUrl });
      expect(response.statusCode, baseUrl).toBe(400);
    }

    const good = await api.put('/api/settings/ai', { provider: 'ollama', model: 'llava', baseUrl: 'http://host.docker.internal:11434/v1/' });
    expect(good.statusCode).toBe(200);
    expect(good.json().ai).toMatchObject({ provider: 'ollama', model: 'llava', baseUrl: 'http://host.docker.internal:11434/v1', hasKey: false });
  });

  it('removes the settings with provider "none"', async () => {
    const response = await api.put('/api/settings/ai', { provider: 'none' });
    expect(response.statusCode).toBe(200);
    expect(response.json().ai).toMatchObject({ provider: 'none', source: 'none', hasKey: false });
    expect(await stored()).toBeUndefined();
  });

  it('removes the settings and the key with DELETE', async () => {
    await api.put('/api/settings/ai', { provider: 'gemini', apiKey: GEMINI_KEY });
    expect((await api.delete('/api/settings/ai')).statusCode).toBe(204);
    expect(await stored()).toBeUndefined();
  });

  it('records changes without the key', async () => {
    await api.put('/api/settings/ai', { provider: 'gemini', apiKey: GEMINI_KEY });
    const { rows } = await ctx.pool.query('SELECT action, details FROM audit_log WHERE workspace_id = $1 ORDER BY id', [workspaceId]);
    expect(rows.map((r) => r.action)).toContain('settings.ai_saved');
    expect(JSON.stringify(rows)).not.toContain(GEMINI_KEY);
  });

  it('keeps each shop separate', async () => {
    await api.put('/api/settings/ai', { provider: 'gemini', apiKey: GEMINI_KEY });
    const other = await newOwner(ctx, 'other@example.com');
    expect((await other.api.get('/api/settings')).json().ai).toMatchObject({ provider: 'none', hasKey: false });
  });
});

describeDb('AI key without a vault', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({}, 'TEST-CODE-1234', null);
  });
  afterAll(async () => ctx?.close());

  it('explains how to fix it instead of storing a key unprotected', async () => {
    const { api } = await newOwner(ctx, 'novault@example.com');
    const response = await api.put('/api/settings/ai', { provider: 'gemini', apiKey: GEMINI_KEY });
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toBe('vault_unavailable');
    expect(response.json().message).toMatch(/APP_SECRET/);
    expect((await ctx.pool.query('SELECT 1 FROM ai_credentials')).rowCount).toBe(0);
  });

  it('still lets keyless local models be saved', async () => {
    const { api } = await newOwner(ctx, 'ollama@example.com');
    const response = await api.put('/api/settings/ai', { provider: 'ollama', model: 'llava' });
    expect(response.statusCode).toBe(200);
  });
});

describeDb('AI settings from the server environment', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ AI_PROVIDER: 'gemini', AI_API_KEY: 'env-key-should-never-be-shown', AI_MODEL: 'gemini-2.5-flash' });
  });
  afterAll(async () => ctx?.close());

  it('reports them as coming from the server, without the key', async () => {
    const { api } = await newOwner(ctx, 'env@example.com');
    const response = await api.get('/api/settings');
    expect(response.json().ai).toMatchObject({ provider: 'gemini', source: 'server', hasKey: true, keyLast4: null });
    expect(response.body).not.toContain('env-key-should-never-be-shown');
  });

  it('lets saved settings win over the environment', async () => {
    const { api } = await newOwner(ctx, 'env2@example.com');
    await api.put('/api/settings/ai', { provider: 'mistral', apiKey: 'mistral-test-key-0002' });
    expect((await api.get('/api/settings')).json().ai).toMatchObject({ provider: 'mistral', source: 'workspace' });
  });
});

describeDb('AI connection test', () => {
  let ctx: TestContext;
  let api: Awaited<ReturnType<typeof newOwner>>['api'];
  let workspaceId: string;
  beforeAll(async () => {
    ctx = await createTestContext();
    ({ api, workspaceId } = await newOwner(ctx, 'test@example.com'));
  });
  afterAll(async () => ctx?.close());

  it('says what to do when nothing is set up', async () => {
    const response = await api.post('/api/settings/ai/test');
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('ai_not_configured');
  });

  it('reports a working vision model, sending the key in a header and the picture as data', async () => {
    await api.put('/api/settings/ai', { provider: 'gemini', apiKey: GEMINI_KEY });
    const spy = mockFetch(() => geminiAnswer('42'));
    const response = await api.post('/api/settings/ai/test');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, vision: true });

    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(String(url)).not.toContain(GEMINI_KEY);
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe(GEMINI_KEY);
    expect(init!.redirect).toBe('error');
    const sent = JSON.parse(String(init!.body));
    expect(sent.contents[0].parts[1].inlineData).toEqual({ mimeType: 'image/png', data: TEST_IMAGE_PNG.toString('base64') });
  });

  it('flags a model that connects but cannot read the picture', async () => {
    mockFetch(() => geminiAnswer('I cannot see any image.'));
    const body = (await api.post('/api/settings/ai/test')).json();
    expect(body).toMatchObject({ ok: true, vision: false });
    expect(body.message).toMatch(/accepts images/);
  });

  it.each([
    [401, /refused the key/],
    [403, /refused the key/],
    [429, /allowance/],
    [503, /problems right now/],
    [400, /did not accept/],
  ])('turns provider status %i into a plain message, not a server error', async (status, message) => {
    mockFetch(() => json({ error: { message: `provider said no, key ${GEMINI_KEY} is bad` } }, status));
    const response = await api.post('/api/settings/ai/test');
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(false);
    expect(body.message).toMatch(message);
    expect(response.body).not.toContain(GEMINI_KEY);
  });

  it('reports an unreachable provider', async () => {
    mockFetch(() => {
      throw new TypeError('fetch failed');
    });
    const body = (await api.post('/api/settings/ai/test')).json();
    expect(body).toMatchObject({ ok: false });
    expect(body.message).toMatch(/Could not reach/);
  });

  it('refuses to follow a redirect, so a key is never forwarded elsewhere', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('redirect mode is set to error'));
    await api.post('/api/settings/ai/test');
    expect(spy.mock.calls[0]![1]!.redirect).toBe('error');
  });

  it('tells the owner when a saved key can no longer be opened', async () => {
    // A ciphertext copied from another workspace must not decrypt here.
    const other = await newOwner(ctx, 'thief@example.com');
    await other.api.put('/api/settings/ai', { provider: 'gemini', apiKey: 'AIzaSyOtherShopsKey7777' });
    const theirs = (await ctx.pool.query('SELECT api_key_enc FROM ai_credentials WHERE workspace_id = $1', [other.workspaceId])).rows[0].api_key_enc;
    await ctx.pool.query('UPDATE ai_credentials SET api_key_enc = $2 WHERE workspace_id = $1', [workspaceId, theirs]);

    const spy = mockFetch(() => geminiAnswer('42'));
    const body = (await api.post('/api/settings/ai/test')).json();
    expect(body.ok).toBe(false);
    expect(body.message).toMatch(/enter the key again/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('talks to OpenAI-style providers at their own address with a bearer token', async () => {
    const { api: groq } = await newOwner(ctx, 'groq@example.com');
    await groq.put('/api/settings/ai', { provider: 'groq', apiKey: 'gsk_test_key_value_0003' });
    const spy = mockFetch(() => json({ choices: [{ message: { content: '42' } }] }));
    const body = (await groq.post('/api/settings/ai/test')).json();
    expect(body).toMatchObject({ ok: true, vision: true });
    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toMatch(/^https:\/\/api\.groq\.com\/openai\/v1\/chat\/completions$/);
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer gsk_test_key_value_0003');
  });
});

describeDb('demo sandboxes cannot change AI settings', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' });
  });
  afterAll(async () => ctx?.close());

  it('shows the settings as locked and refuses changes to the AI setup', async () => {
    const start = await client(ctx.app).post('/api/demo/start');
    const cookie = `its_session=${start.cookies.find((c) => c.name === 'its_session')!.value}`;
    const api = client(ctx.app, cookie);

    expect((await api.get('/api/settings')).json().ai.locked).toBe('demo');
    for (const response of [
      await api.put('/api/settings/ai', { provider: 'gemini', apiKey: GEMINI_KEY }),
      await api.delete('/api/settings/ai'),
      await api.post('/api/settings/ai/test'),
    ]) {
      expect(response.statusCode).toBe(403);
    }
    expect((await ctx.pool.query('SELECT 1 FROM ai_credentials')).rowCount).toBe(0);
  });

  it('lets visitors try the look of the app', async () => {
    const start = await client(ctx.app).post('/api/demo/start');
    const api = client(ctx.app, `its_session=${start.cookies.find((c) => c.name === 'its_session')!.value}`);
    const response = await api.patch('/api/settings/appearance', { accent: 'teal' });
    expect(response.statusCode).toBe(200);
    expect(response.json().appearance.accent).toBe('teal');
  });
});
