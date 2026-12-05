import { clientIpFromHeaders, handleContactSubmission } from './contactHandler';

type HeaderMap = Record<string, string | string[] | undefined>;

type NodeResponse = {
  status: (code: number) => NodeResponse;
  json: (body: unknown) => void;
};

/**
 * Vercel serverless function. Mail is sent here, after the honeypot, timing,
 * content, and (when configured) Turnstile checks. The browser no longer
 * calls EmailJS, so those checks cannot be skipped by posting to EmailJS
 * with the public key.
 */
export default async function handler(
  req: { method?: string; body?: unknown; headers?: HeaderMap },
  res: NodeResponse,
) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  const result = await handleContactSubmission(req.body, {
    env: process.env,
    ip: clientIpFromHeaders(req.headers),
  });
  res.status(result.status).json(result.body);
}
