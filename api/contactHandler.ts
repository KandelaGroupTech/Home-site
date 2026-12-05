import {
  assessContact,
  messageWithAttachments,
  type SendableContact,
} from '../src/lib/contactGuard';

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const EMAILJS_SEND_URL = 'https://api.emailjs.com/api/v1.0/email/send';

const VERIFY_ERROR = "We couldn't verify this submission. Please try again.";
const SEND_ERROR = 'There was an error sending your message. Please try again later.';
const RATE_ERROR = 'Too many messages from this network. Please try again later.';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export type ContactEnv = Record<string, string | undefined>;

export type HandleResult = {
  status: number;
  body: { ok: true } | { ok: false; error: string };
};

export type RateLimiter = {
  allow(ip: string, now: number): boolean;
};

export function createRateLimiter(max = RATE_LIMIT_MAX, windowMs = RATE_LIMIT_WINDOW_MS): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    allow(ip, now) {
      const key = ip || 'unknown';
      const recent = (hits.get(key) || []).filter((timestamp) => now - timestamp < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
  };
}

const sharedLimiter = createRateLimiter();

function readEnv(env: ContactEnv, ...keys: string[]): string {
  for (const key of keys) {
    const value = env[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

export function clientIpFromHeaders(headers: Record<string, string | string[] | undefined> | undefined): string {
  const forwarded = headers?.['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (raw) {
    const first = raw.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  return 'unknown';
}

function readTurnstileToken(raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '';
  const token = (raw as Record<string, unknown>).turnstileToken;
  return typeof token === 'string' ? token.trim() : '';
}

async function verifyTurnstile(
  token: string,
  secret: string,
  ip: string | undefined,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret,
        response: token,
        remoteip: ip && ip !== 'unknown' ? ip : undefined,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    const result = (await response.json()) as { success?: boolean };
    return result.success === true;
  } catch (error) {
    console.error('Turnstile verification failed', error instanceof Error ? error.message : 'unknown');
    return false;
  }
}

async function sendWithEmailJs(
  submission: SendableContact,
  env: ContactEnv,
  fetchImpl: typeof fetch,
): Promise<{ ok: true } | { ok: false; status: number }> {
  const serviceId = readEnv(env, 'EMAILJS_SERVICE_ID', 'VITE_EMAILJS_SERVICE_ID');
  const templateId = readEnv(env, 'EMAILJS_TEMPLATE_ID', 'VITE_EMAILJS_TEMPLATE_ID');
  const publicKey = readEnv(env, 'EMAILJS_PUBLIC_KEY', 'VITE_EMAILJS_PUBLIC_KEY');
  const privateKey = readEnv(env, 'EMAILJS_PRIVATE_KEY', 'EMAILJS_ACCESS_TOKEN');

  if (!serviceId || !templateId || !publicKey) {
    console.error('Contact form email is not configured');
    return { ok: false, status: 503 };
  }

  const payload: Record<string, unknown> = {
    service_id: serviceId,
    template_id: templateId,
    user_id: publicKey,
    template_params: {
      name: submission.name,
      email: submission.email,
      message: messageWithAttachments(submission),
    },
  };
  if (privateKey) payload.accessToken = privateKey;

  try {
    const response = await fetchImpl(EMAILJS_SEND_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'KandelaGroupContact/1.0',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.error('EmailJS send failed', response.status);
      return { ok: false, status: response.status };
    }
    return { ok: true };
  } catch (error) {
    console.error('EmailJS send failed', error instanceof Error ? error.message : 'unknown');
    return { ok: false, status: 502 };
  }
}

export async function handleContactSubmission(
  raw: unknown,
  options: {
    env: ContactEnv;
    ip?: string;
    now?: number;
    fetchImpl?: typeof fetch;
    rateLimiter?: RateLimiter;
  },
): Promise<HandleResult> {
  const now = options.now ?? Date.now();
  const decision = assessContact(raw, now);

  if (decision.action === 'drop') {
    return { status: 200, body: { ok: true } };
  }
  if (decision.action === 'reject') {
    return { status: decision.status, body: { ok: false, error: decision.error } };
  }

  const limiter = options.rateLimiter ?? sharedLimiter;
  if (!limiter.allow(options.ip || 'unknown', now)) {
    return { status: 429, body: { ok: false, error: RATE_ERROR } };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const secret = readEnv(options.env, 'TURNSTILE_SECRET_KEY');
  if (secret) {
    const token = readTurnstileToken(raw);
    if (!token || token.length > 2048) {
      return { status: 403, body: { ok: false, error: VERIFY_ERROR } };
    }
    const passed = await verifyTurnstile(token, secret, options.ip, fetchImpl);
    if (!passed) {
      return { status: 403, body: { ok: false, error: VERIFY_ERROR } };
    }
  }

  const sent = await sendWithEmailJs(decision.submission, options.env, fetchImpl);
  if (!sent.ok) {
    const status = sent.status === 503 ? 503 : 502;
    return { status, body: { ok: false, error: SEND_ERROR } };
  }
  return { status: 200, body: { ok: true } };
}
