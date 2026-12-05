import { assessContact, HONEYPOT_FIELD, type Attachment } from './contactGuard';

export type ContactRequest = {
  name: string;
  email: string;
  message: string;
  honeypot: string;
  openedAt: number;
  turnstileToken?: string;
  attachmentUrls?: Attachment[];
};

const SEND_ERROR = 'There was an error sending your message. Please try again later.';

export async function submitContact(
  payload: ContactRequest,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const body = {
    name: payload.name,
    email: payload.email,
    message: payload.message,
    [HONEYPOT_FIELD]: payload.honeypot,
    openedAt: payload.openedAt,
    turnstileToken: payload.turnstileToken ?? '',
    attachmentUrls: payload.attachmentUrls ?? [],
  };

  const decision = assessContact(body, Date.now());
  if (decision.action === 'drop') return { ok: true };
  if (decision.action === 'reject') return { ok: false, error: decision.error };

  try {
    const response = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!response.ok || !data?.ok) {
      return { ok: false, error: data?.error || SEND_ERROR };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: SEND_ERROR };
  }
}
