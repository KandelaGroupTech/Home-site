import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EMAILJS_SEND_URL,
  TURNSTILE_VERIFY_URL,
  createRateLimiter,
  handleContactSubmission,
  type ContactEnv,
} from './contactHandler';

const now = 1_700_000_000_000;

const configured: ContactEnv = {
  EMAILJS_SERVICE_ID: 'service_test',
  EMAILJS_TEMPLATE_ID: 'template_test',
  EMAILJS_PUBLIC_KEY: 'public_test',
  EMAILJS_PRIVATE_KEY: 'private_test',
};

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Richard Asala',
    email: 'richard.asala@gmail.com',
    message: 'I would like to talk about a potential acquisition.',
    kdg_hp: '',
    openedAt: now - 10_000,
    turnstileToken: 'token-ok',
    ...overrides,
  };
}

type Call = { url: string; body: Record<string, unknown> };

function mockFetch(handler: (url: string) => { ok: boolean; status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
    const result = handler(url);
    return new Response(JSON.stringify(result.json ?? {}), {
      status: result.status ?? (result.ok ? 200 : 400),
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { fetchImpl, calls };
}

function submit(
  body: unknown,
  env: ContactEnv,
  fetchImpl: typeof fetch,
  extra: { ip?: string; rateLimiter?: ReturnType<typeof createRateLimiter> } = {},
) {
  return handleContactSubmission(body, {
    env,
    ip: extra.ip ?? '203.0.113.10',
    now,
    fetchImpl,
    rateLimiter: extra.rateLimiter ?? createRateLimiter(),
  });
}

describe('handleContactSubmission', () => {
  it('sends a real submission through EmailJS only after Turnstile succeeds', async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url === TURNSTILE_VERIFY_URL) return { ok: true, json: { success: true } };
      if (url === EMAILJS_SEND_URL) return { ok: true, status: 200, json: 'OK' };
      return { ok: false, status: 500 };
    });

    const result = await submit(validBody(), { ...configured, TURNSTILE_SECRET_KEY: 'secret' }, fetchImpl);

    assert.deepEqual(result, { status: 200, body: { ok: true } });
    assert.deepEqual(calls.map((call) => call.url), [TURNSTILE_VERIFY_URL, EMAILJS_SEND_URL]);
    assert.equal(calls[0].body.response, 'token-ok');
    assert.equal(calls[0].body.secret, 'secret');
    assert.equal(calls[1].body.service_id, 'service_test');
    assert.equal(calls[1].body.template_id, 'template_test');
    assert.equal(calls[1].body.user_id, 'public_test');
    assert.equal(calls[1].body.accessToken, 'private_test');
    const params = calls[1].body.template_params as { name: string; email: string; message: string };
    assert.equal(params.name, 'Richard Asala');
    assert.equal(params.email, 'richard.asala@gmail.com');
    assert.match(params.message, /potential acquisition/);
  });

  it('does not call EmailJS when the honeypot is filled', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, json: { success: true } }));
    const result = await submit(
      validBody({ kdg_hp: 'bot filled this' }),
      { ...configured, TURNSTILE_SECRET_KEY: 'secret' },
      fetchImpl,
    );
    assert.deepEqual(result, { status: 200, body: { ok: true } });
    assert.equal(calls.length, 0);
  });

  it('blocks a missing or rejected Turnstile token before EmailJS', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, json: { success: false } }));
    const env = { ...configured, TURNSTILE_SECRET_KEY: 'secret' };

    const missing = await submit(validBody({ turnstileToken: '' }), env, fetchImpl);
    assert.equal(missing.status, 403);
    assert.equal(calls.length, 0);

    const rejected = await submit(validBody({ turnstileToken: 'forged' }), env, fetchImpl);
    assert.equal(rejected.status, 403);
    assert.deepEqual(calls.map((call) => call.url), [TURNSTILE_VERIFY_URL]);
  });

  it('still sends when Turnstile keys are absent, and still blocks gibberish', async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url === EMAILJS_SEND_URL) return { ok: true, status: 200 };
      return { ok: false, status: 500 };
    });

    const sent = await submit(validBody(), configured, fetchImpl);
    assert.equal(sent.status, 200);
    assert.deepEqual(calls.map((call) => call.url), [EMAILJS_SEND_URL]);
    assert.equal(calls[0].body.accessToken, 'private_test');

    const spam = await submit(validBody({ name: 'Apqsyg Okdjhkmo' }), configured, fetchImpl);
    assert.equal(spam.status, 400);
    assert.equal(calls.length, 1);
  });

  it('falls back to the existing VITE_ EmailJS variables and omits the private key when unset', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, status: 200 }));
    const result = await submit(validBody(), {
      VITE_EMAILJS_SERVICE_ID: 'service_vite',
      VITE_EMAILJS_TEMPLATE_ID: 'template_vite',
      VITE_EMAILJS_PUBLIC_KEY: 'public_vite',
    }, fetchImpl);

    assert.equal(result.status, 200);
    assert.equal(calls[0].body.service_id, 'service_vite');
    assert.equal(calls[0].body.user_id, 'public_vite');
    assert.equal('accessToken' in calls[0].body, false);
  });

  it('does not send when EmailJS is not configured', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, status: 200 }));
    const result = await submit(validBody(), {}, fetchImpl);
    assert.equal(result.status, 503);
    assert.equal(result.body.ok, false);
    assert.equal(calls.length, 0);
  });

  it('appends only verified attachment links to the same message field', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, status: 200 }));
    const result = await submit(validBody({
      attachmentUrls: [{
        name: 'overview.pdf',
        url: 'https://firebasestorage.googleapis.com/v0/b/demo/o/overview.pdf?alt=media&token=abc',
      }],
    }), configured, fetchImpl);

    assert.equal(result.status, 200);
    const params = calls[0].body.template_params as { message: string };
    assert.match(params.message, /ATTACHMENTS:\noverview\.pdf: https:\/\/firebasestorage\.googleapis\.com/);
  });

  it('rate limits repeated submissions from one address', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, status: 200 }));
    const rateLimiter = createRateLimiter(5, 60_000);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await submit(validBody(), configured, fetchImpl, { ip: '198.51.100.8', rateLimiter });
      assert.equal(result.status, 200);
    }
    const blocked = await submit(validBody(), configured, fetchImpl, { ip: '198.51.100.8', rateLimiter });
    assert.equal(blocked.status, 429);
    assert.equal(calls.length, 5);
  });

  it('does not let honeypot hits consume the rate limit', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ ok: true, status: 200 }));
    const rateLimiter = createRateLimiter(1, 60_000);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const dropped = await submit(validBody({ kdg_hp: 'bot' }), configured, fetchImpl, { ip: '198.51.100.9', rateLimiter });
      assert.equal(dropped.status, 200);
    }
    const sent = await submit(validBody(), configured, fetchImpl, { ip: '198.51.100.9', rateLimiter });
    assert.equal(sent.status, 200);
    assert.equal(calls.length, 1);
  });
});
