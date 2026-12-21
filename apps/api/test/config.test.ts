import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' };

describe('loadConfig', () => {
  it('applies safe defaults', () => {
    const config = loadConfig(base);
    expect(config.PORT).toBe(3000);
    expect(config.DEMO_MODE).toBe(false);
    expect(config.AUTO_MIGRATE).toBe(true);
    expect(config.TRUST_PROXY).toBe(false);
    expect(config.COUNTRY_PACK).toBe('pt');
    expect(config.AI_PROVIDER).toBe('none');
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it('parses booleans leniently and treats empty values as unset', () => {
    expect(loadConfig({ ...base, DEMO_MODE: 'TRUE' }).DEMO_MODE).toBe(true);
    expect(loadConfig({ ...base, AUTO_MIGRATE: '0' }).AUTO_MIGRATE).toBe(false);
    expect(loadConfig({ ...base, AUTO_MIGRATE: '' }).AUTO_MIGRATE).toBe(true);
    expect(() => loadConfig({ ...base, DEMO_MODE: 'maybe' })).toThrow(/DEMO_MODE/);
  });

  it('requires an API key for hosted AI providers', () => {
    const env = { ...base, AI_PROVIDER: 'gemini', AI_MODEL: 'some-model' };
    expect(() => loadConfig(env)).toThrow(/AI_API_KEY/);
    expect(loadConfig({ ...env, AI_API_KEY: 'secret' }).AI_PROVIDER).toBe('gemini');
  });

  it('requires a base URL for local and self-hosted AI providers', () => {
    const env = { ...base, AI_PROVIDER: 'ollama', AI_MODEL: 'llava' };
    expect(() => loadConfig(env)).toThrow(/AI_BASE_URL/);
    expect(loadConfig({ ...env, AI_BASE_URL: 'http://localhost:11434' }).AI_PROVIDER).toBe('ollama');
  });

  it('requires a model whenever AI is enabled', () => {
    expect(() => loadConfig({ ...base, AI_PROVIDER: 'groq', AI_API_KEY: 'k' })).toThrow(/AI_MODEL/);
  });

  it('reports field problems and cross-field problems together', () => {
    // PORT is a bad field; AI_PROVIDER=groq without a key or model breaks two cross-field rules.
    try {
      loadConfig({ ...base, PORT: 'abc', AI_PROVIDER: 'groq' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const text = (error as ConfigError).problems.join('\n');
      expect(text).toMatch(/PORT: must be a number/);
      expect(text).toMatch(/AI_API_KEY: required when/);
      expect(text).toMatch(/AI_MODEL: required whenever/);
    }
  });

  it('explains a missing DATABASE_URL in plain words', () => {
    try {
      loadConfig({});
      expect.unreachable();
    } catch (error) {
      expect((error as ConfigError).problems).toEqual([expect.stringMatching(/^DATABASE_URL: must be set, e\.g\. postgres:\/\//)]);
    }
  });

  it('does not invent AI problems when AI is off or the provider name is invalid', () => {
    expect(loadConfig(base).AI_PROVIDER).toBe('none');
    try {
      loadConfig({ ...base, AI_PROVIDER: 'nonsense' });
      expect.unreachable();
    } catch (error) {
      const problems = (error as ConfigError).problems;
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^AI_PROVIDER:/);
    }
  });

  it('has safe defaults for where files live and how keys are protected', () => {
    const config = loadConfig(base);
    expect(config.DATA_DIR).toBe('./data');
    expect(config.APP_SECRET).toBeUndefined();
    expect(config.LAN_URL).toBeUndefined();
    expect(config.AI_RATE_LIMIT_PER_MINUTE).toBe(10);
  });

  it('refuses a short APP_SECRET but treats an empty one as unset', () => {
    expect(() => loadConfig({ ...base, APP_SECRET: 'too-short' })).toThrow(/APP_SECRET: must be at least 32 characters/);
    expect(loadConfig({ ...base, APP_SECRET: '' }).APP_SECRET).toBeUndefined();
    expect(loadConfig({ ...base, APP_SECRET: 'x'.repeat(32) }).APP_SECRET).toHaveLength(32);
  });

  it('accepts a LAN_URL only as an http(s) address', () => {
    expect(loadConfig({ ...base, LAN_URL: 'http://192.168.1.20:3000' }).LAN_URL).toBe('http://192.168.1.20:3000');
    expect(() => loadConfig({ ...base, LAN_URL: 'javascript:alert(1)' })).toThrow(/LAN_URL/);
    expect(() => loadConfig({ ...base, LAN_URL: 'not a url' })).toThrow(/LAN_URL/);
  });

  it('asks for an API key for every hosted provider, including Mistral', () => {
    for (const provider of ['gemini', 'groq', 'openrouter', 'mistral']) {
      expect(() => loadConfig({ ...base, AI_PROVIDER: provider, AI_MODEL: 'm' }), provider).toThrow(/AI_API_KEY: required when/);
    }
    expect(loadConfig({ ...base, AI_PROVIDER: 'ollama', AI_MODEL: 'llava', AI_BASE_URL: 'http://localhost:11434/v1' }).AI_PROVIDER).toBe('ollama');
  });

  it('reports every problem at once', () => {
    try {
      loadConfig({ PORT: 'abc', DEMO_MODE: 'maybe', AUTO_MIGRATE: 'perhaps' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const { problems } = error as ConfigError;
      expect(problems.length).toBeGreaterThanOrEqual(3);
    }
  });
});
