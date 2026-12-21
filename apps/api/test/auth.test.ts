// Integration tests for sign-in, sessions, first-run setup and CSRF. Needs TEST_DATABASE_URL.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../src/auth/sessions.js';
import { client, createOwner, createTestContext, sessionCookie, signIn, TEST_DB_URL, type TestContext } from './helpers.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const execFileAsync = promisify(execFile);

const EMAIL = 'owner@example.com';
const PASSWORD = 'correct horse battery';

const setupBody = (overrides: Record<string, unknown> = {}) => ({
  setupCode: 'TEST-CODE-1234',
  shopName: 'Mercearia Teste',
  email: EMAIL,
  password: PASSWORD,
  ...overrides,
});

describeDb('first-run setup', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(async () => ctx?.close());

  it('asks for setup while there is no owner and a code is active', async () => {
    const response = await ctx.app.inject({ url: '/api/session' });
    expect(response.json()).toEqual({ state: 'setup_required' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('rejects a wrong setup code and creates nothing', async () => {
    const response = await client(ctx.app).post('/api/setup', setupBody({ setupCode: 'WRON-GCOD-EEEE' }));
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: 'invalid_setup_code', fields: { setupCode: expect.any(String) } });
    const { rows } = await ctx.pool.query('SELECT count(*)::int AS n FROM users');
    expect(rows[0].n).toBe(0);
    expect(ctx.setupGate.code).toBe('TEST-CODE-1234'); // a wrong guess does not burn the code
  });

  it('explains which fields are wrong', async () => {
    const response = await client(ctx.app).post('/api/setup', setupBody({ email: 'nope', password: 'short', shopName: '' }));
    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.error).toBe('validation_error');
    expect(Object.keys(body.fields).sort()).toEqual(['email', 'password', 'shopName']);
  });

  it('creates the owner, signs them in and works only once', async () => {
    const response = await client(ctx.app).post('/api/setup', setupBody({ setupCode: 'test code 1234' }));
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      state: 'authenticated',
      user: { email: EMAIL, role: 'owner' },
      workspace: { name: 'Mercearia Teste', kind: 'standard', expiresAt: null },
    });

    const cookie = response.cookies.find((c) => c.name === 'its_session')!;
    expect(cookie.httpOnly).toBe(true);
    expect(String(cookie.sameSite).toLowerCase()).toBe('lax');
    expect(cookie.secure).toBeFalsy(); // plain http in tests
    expect(cookie.path).toBe('/');

    const { rows } = await ctx.pool.query('SELECT password_hash FROM users');
    expect(rows).toHaveLength(1);
    expect(rows[0].password_hash).toMatch(/^scrypt\$32768\$8\$3\$/);
    expect(rows[0].password_hash).not.toContain(PASSWORD);

    const audit = await ctx.pool.query(`SELECT actor FROM audit_log WHERE action = 'setup.completed'`);
    expect(audit.rows).toEqual([{ actor: EMAIL }]);

    expect(ctx.setupGate.code).toBeNull();
    const again = await client(ctx.app).post('/api/setup', setupBody({ email: 'second@example.com' }));
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe('already_set_up');
    const session = await ctx.app.inject({ url: '/api/session', headers: { cookie: sessionCookie(response)! } });
    expect(session.json()).toMatchObject({ state: 'authenticated', workspace: { name: 'Mercearia Teste' } });
  });
});

describeDb('first-run setup without a code or with a race', () => {
  it('shows the login screen when no setup code is active', async () => {
    const ctx = await createTestContext({}, null);
    try {
      expect((await ctx.app.inject({ url: '/api/session' })).json()).toEqual({ state: 'login_required' });
      const response = await client(ctx.app).post('/api/setup', setupBody());
      expect(response.statusCode).toBe(403); // no code is active, so no guess can match
    } finally {
      await ctx.close();
    }
  });

  it('lets exactly one of two simultaneous setups win', async () => {
    const ctx = await createTestContext();
    try {
      const api = client(ctx.app);
      const results = await Promise.all([
        api.post('/api/setup', setupBody({ email: 'a@example.com' })),
        api.post('/api/setup', setupBody({ email: 'b@example.com' })),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
      const { rows } = await ctx.pool.query('SELECT count(*)::int AS n FROM users');
      expect(rows[0].n).toBe(1);
    } finally {
      await ctx.close();
    }
  });
});

describeDb('signing in and out', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
    await createOwner(ctx, { email: EMAIL, password: PASSWORD });
  });
  afterAll(async () => ctx?.close());

  it('shows the login screen to visitors once an owner exists', async () => {
    // A leftover setup code must not reopen setup on an installation that already has an owner.
    ctx.setupGate.code = 'LEFT-OVER-CODE';
    expect((await ctx.app.inject({ url: '/api/session' })).json()).toEqual({ state: 'login_required' });
    ctx.setupGate.code = null;
  });

  it('signs in with the right password, ignoring email case and spaces', async () => {
    const response = await client(ctx.app).post('/api/auth/login', { email: '  OWNER@Example.COM ', password: PASSWORD });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ state: 'authenticated', user: { email: EMAIL, role: 'owner' } });
    expect(sessionCookie(response)).toBeDefined();
    const audit = await ctx.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auth.login'`);
    expect(audit.rows[0].n).toBeGreaterThan(0);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const api = client(ctx.app);
    const wrongPassword = await api.post('/api/auth/login', { email: EMAIL, password: 'definitely wrong' });
    const unknownEmail = await api.post('/api/auth/login', { email: 'nobody@example.com', password: PASSWORD });
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(unknownEmail.json());
    expect(wrongPassword.json().error).toBe('invalid_credentials');
    expect(sessionCookie(wrongPassword)).toBeUndefined();
  });

  it('rejects malformed login requests with field errors', async () => {
    const response = await client(ctx.app).post('/api/auth/login', { email: 'not-an-email' });
    expect(response.statusCode).toBe(400);
    expect(response.json().fields).toHaveProperty('email');
  });

  it('keeps only a hash of the session token in the database', async () => {
    const cookie = await signIn(ctx, EMAIL, PASSWORD);
    const token = cookie.split('=')[1]!;
    const { rows } = await ctx.pool.query('SELECT token_hash FROM sessions');
    const hashes = rows.map((r) => r.token_hash as string);
    expect(hashes).toContain(hashToken(token));
    expect(hashes.every((h) => /^[0-9a-f]{64}$/.test(h))).toBe(true);
    expect(hashes).not.toContain(token);
  });

  it('recognises a session cookie and forgets it after logout', async () => {
    const cookie = await signIn(ctx, EMAIL, PASSWORD);
    const api = client(ctx.app, cookie);
    expect((await api.get('/api/session')).json()).toMatchObject({ state: 'authenticated' });

    const logout = await api.post('/api/auth/logout');
    expect(logout.statusCode).toBe(204);
    expect(logout.headers['set-cookie']).toContain('its_session=;');
    expect((await api.get('/api/session')).json()).toEqual({ state: 'login_required' });
  });

  it('logging out without a session is harmless', async () => {
    const response = await client(ctx.app).post('/api/auth/logout');
    expect(response.statusCode).toBe(204);
  });

  it('treats a tampered cookie as signed out and asks the browser to drop it', async () => {
    const response = await ctx.app.inject({ url: '/api/session', headers: { cookie: 'its_session=not-a-real-token' } });
    expect(response.json()).toEqual({ state: 'login_required' });
    expect(response.headers['set-cookie']).toContain('its_session=;');
  });

  it('does not accept an expired session', async () => {
    const cookie = await signIn(ctx, EMAIL, PASSWORD);
    await ctx.pool.query(
      `UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE token_hash = $1`,
      [hashToken(cookie.split('=')[1]!)],
    );
    expect((await client(ctx.app, cookie).get('/api/session')).json()).toEqual({ state: 'login_required' });
  });

  it('extends a session that has been quiet for an hour, but not on every request', async () => {
    const cookie = await signIn(ctx, EMAIL, PASSWORD);
    const tokenHash = hashToken(cookie.split('=')[1]!);
    const api = client(ctx.app, cookie);

    const fresh = await api.get('/api/session');
    expect(fresh.headers['set-cookie']).toBeUndefined();

    await ctx.pool.query(
      `UPDATE sessions SET last_seen_at = now() - interval '2 hours', expires_at = now() + interval '1 day' WHERE token_hash = $1`,
      [tokenHash],
    );
    const refreshed = await api.get('/api/session');
    expect(sessionCookie(refreshed)).toBe(cookie); // same token, new expiry
    const { rows } = await ctx.pool.query(
      `SELECT expires_at > now() + interval '20 days' AS long_lived, last_seen_at > now() - interval '1 minute' AS recent
         FROM sessions WHERE token_hash = $1`,
      [tokenHash],
    );
    expect(rows[0]).toEqual({ long_lived: true, recent: true });
  });
});

describeDb('changing the password', () => {
  let ctx: TestContext;
  const NEW_PASSWORD = 'a brand new passphrase';

  beforeAll(async () => {
    ctx = await createTestContext();
    await createOwner(ctx, { email: EMAIL, password: PASSWORD });
  });
  afterAll(async () => ctx?.close());

  it('requires a signed-in owner', async () => {
    const response = await client(ctx.app).post('/api/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(response.statusCode).toBe(401);
  });

  it('checks the current password and the new one', async () => {
    const api = client(ctx.app, await signIn(ctx, EMAIL, PASSWORD));
    const wrong = await api.post('/api/auth/change-password', { currentPassword: 'nope nope nope', newPassword: NEW_PASSWORD });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().fields).toHaveProperty('currentPassword');

    const weak = await api.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().fields).toHaveProperty('newPassword');
  });

  it('changes it, signs out other devices and keeps the current one', async () => {
    const here = await signIn(ctx, EMAIL, PASSWORD);
    const elsewhere = await signIn(ctx, EMAIL, PASSWORD);

    const response = await client(ctx.app, here).post('/api/auth/change-password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(response.statusCode).toBe(204);

    expect((await client(ctx.app, here).get('/api/session')).json()).toMatchObject({ state: 'authenticated' });
    expect((await client(ctx.app, elsewhere).get('/api/session')).json()).toEqual({ state: 'login_required' });

    const old = await client(ctx.app).post('/api/auth/login', { email: EMAIL, password: PASSWORD });
    expect(old.statusCode).toBe(401);
    const fresh = await client(ctx.app).post('/api/auth/login', { email: EMAIL, password: NEW_PASSWORD });
    expect(fresh.statusCode).toBe(200);

    const audit = await ctx.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auth.password_changed'`);
    expect(audit.rows[0].n).toBe(1);
  });
});

describeDb('cross-site request protection', () => {
  it('blocks state-changing requests that come from another site', async () => {
    const ctx = await createTestContext();
    try {
      const api = client(ctx.app);
      const foreign = await api.post('/api/auth/logout', undefined, { origin: 'https://evil.example' });
      expect(foreign.statusCode).toBe(403);
      expect(foreign.json().error).toBe('bad_origin');

      const fetchMetadata = await api.post('/api/auth/logout', undefined, { 'sec-fetch-site': 'cross-site' });
      expect(fetchMetadata.statusCode).toBe(403);

      const opaque = await api.post('/api/auth/logout', undefined, { origin: 'null' });
      expect(opaque.statusCode).toBe(403);

      // Reading is not state-changing, so it is never blocked by this check.
      const read = await api.get('/api/session', { origin: 'https://evil.example' });
      expect(read.statusCode).toBe(200);
    } finally {
      await ctx.close();
    }
  });

  it('accepts the site’s own origin, and requests with no origin at all', async () => {
    const ctx = await createTestContext();
    try {
      const api = client(ctx.app);
      const own = await api.post('/api/auth/logout', undefined, {
        host: 'shop.example:3000',
        origin: 'http://shop.example:3000',
        'sec-fetch-site': 'same-origin',
      });
      expect(own.statusCode).toBe(204);
      expect((await api.post('/api/auth/logout')).statusCode).toBe(204);
    } finally {
      await ctx.close();
    }
  });

  it('compares against PUBLIC_URL when it is set (for example behind a proxy)', async () => {
    const ctx = await createTestContext({ PUBLIC_URL: 'https://stock.example.com' });
    try {
      const api = client(ctx.app);
      const ok = await api.post('/api/auth/logout', undefined, {
        host: 'internal-name:3000',
        origin: 'https://stock.example.com',
      });
      expect(ok.statusCode).toBe(204);
      const wrong = await api.post('/api/auth/logout', undefined, {
        host: 'internal-name:3000',
        origin: 'http://internal-name:3000',
      });
      expect(wrong.statusCode).toBe(403);
    } finally {
      await ctx.close();
    }
  });

  it('marks the cookie Secure when PUBLIC_URL is https', async () => {
    const ctx = await createTestContext({ PUBLIC_URL: 'https://stock.example.com' });
    try {
      await createOwner(ctx, { email: EMAIL, password: PASSWORD });
      const response = await client(ctx.app).post('/api/auth/login', { email: EMAIL, password: PASSWORD });
      expect(response.statusCode).toBe(200);
      expect(response.cookies.find((c) => c.name === 'its_session')!.secure).toBe(true);
    } finally {
      await ctx.close();
    }
  });
});

describeDb('brute-force protection and demo mode', () => {
  it('limits sign-in attempts per minute', async () => {
    const ctx = await createTestContext({ LOGIN_RATE_LIMIT_PER_MINUTE: '3' });
    try {
      await createOwner(ctx, { email: EMAIL, password: PASSWORD });
      const api = client(ctx.app);
      const codes: number[] = [];
      for (let i = 0; i < 4; i++) {
        codes.push((await api.post('/api/auth/login', { email: EMAIL, password: `wrong password ${i}` })).statusCode);
      }
      expect(codes).toEqual([401, 401, 401, 429]);
      const blocked = await api.post('/api/auth/login', { email: EMAIL, password: PASSWORD });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toMatchObject({ error: 'rate_limited' });
    } finally {
      await ctx.close();
    }
  });

  it('has no setup or password login in demo mode', async () => {
    const ctx = await createTestContext({ DEMO_MODE: 'true' });
    try {
      const api = client(ctx.app);
      expect((await api.get('/api/session')).json()).toEqual({ state: 'demo_available' });
      expect((await api.post('/api/setup', setupBody())).statusCode).toBe(404);
      expect((await api.post('/api/auth/login', { email: EMAIL, password: PASSWORD })).statusCode).toBe(404);
    } finally {
      await ctx.close();
    }
  });
});

describeDb('command line: reset-password', () => {
  const apiDir = fileURLToPath(new URL('..', import.meta.url));
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
    await createOwner(ctx, { email: EMAIL, password: PASSWORD });
  });
  afterAll(async () => ctx?.close());

  const runCli = (...args: string[]) =>
    execFileAsync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
      cwd: apiDir,
      env: { ...process.env, DATABASE_URL: ctx.databaseUrl, NODE_ENV: 'test' },
    });

  it('sets a new random password and signs the account out everywhere', async () => {
    const cookie = await signIn(ctx, EMAIL, PASSWORD);
    const { stdout } = await runCli('reset-password', EMAIL.toUpperCase());
    const newPassword = /\n\s+(\S{16})\n/.exec(stdout)?.[1];
    expect(newPassword).toBeDefined();

    expect((await client(ctx.app, cookie).get('/api/session')).json()).toEqual({ state: 'login_required' });
    expect((await client(ctx.app).post('/api/auth/login', { email: EMAIL, password: PASSWORD })).statusCode).toBe(401);
    expect((await client(ctx.app).post('/api/auth/login', { email: EMAIL, password: newPassword })).statusCode).toBe(200);

    const audit = await ctx.pool.query(`SELECT actor FROM audit_log WHERE action = 'auth.password_reset'`);
    expect(audit.rows).toEqual([{ actor: 'cli' }]);
  }, 30_000);

  it('fails clearly for an unknown account', async () => {
    await expect(runCli('reset-password', 'nobody@example.com')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('No owner account found'),
    });
  }, 30_000);
});
