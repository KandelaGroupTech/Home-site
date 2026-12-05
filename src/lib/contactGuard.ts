/**
 * Shared checks for the public and investor contact forms.
 * The browser runs these for fast feedback. The API runs them again
 * and is the only path that may call EmailJS.
 */

export const HONEYPOT_FIELD = 'kdg_hp';
export const MIN_SUBMIT_MS = 3_000;
export const MAX_SUBMIT_MS = 7 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60_000;
const MAX_NAME_LENGTH = 80;
const MAX_EMAIL_LENGTH = 254;
const MAX_MESSAGE_LENGTH = 5_000;
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_NAME = 120;

export type Attachment = {
  name: string;
  url: string;
};

export type SendableContact = {
  name: string;
  email: string;
  message: string;
  attachments: Attachment[];
};

export type ContactDecision =
  | { action: 'send'; submission: SendableContact }
  | { action: 'drop' }
  | { action: 'reject'; status: number; error: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

/** Drop ASCII control characters. Newlines in the name or email can break the template. */
function cleanSingleLine(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
}

function cleanMessage(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

function lettersOnly(input: string): string {
  return input.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]/g, '');
}

function vowelRatio(letters: string): number {
  if (!letters) return 0;
  let vowels = 0;
  for (const char of letters) {
    if ('aeiouy'.includes(char)) vowels += 1;
  }
  return vowels / letters.length;
}

function longestConsonantRun(letters: string): number {
  let max = 0;
  let current = 0;
  for (const char of letters) {
    if ('aeiouy'.includes(char)) {
      current = 0;
    } else {
      current += 1;
      if (current > max) max = current;
    }
  }
  return max;
}

const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

function hasKeyboardWalk(letters: string): boolean {
  for (const row of KEYBOARD_ROWS) {
    const reversed = row.split('').reverse().join('');
    for (const sequence of [row, reversed]) {
      for (let index = 0; index <= sequence.length - 6; index += 1) {
        if (letters.includes(sequence.slice(index, index + 6))) return true;
      }
    }
  }
  return false;
}

function nameWords(name: string): string[] {
  return name
    .split(/[^A-Za-z]+/)
    .map(lettersOnly)
    .filter((word) => word.length >= 4);
}

/**
 * Catches the random title-case pairs this form has been receiving
 * ("Apqsyg Okdjhkmo") without rejecting short or lightly-voweled real names.
 */
export function isGibberishName(name: string): boolean {
  const letters = lettersOnly(name);
  if (hasKeyboardWalk(letters)) return true;

  const words = nameWords(name);
  if (words.some((word) => vowelRatio(word) === 0 || longestConsonantRun(word) >= 5)) return true;
  if (words.some((word) => word.length >= 8 && vowelRatio(word) < 0.2)) return true;

  const longWords = words.filter((word) => word.length >= 6);
  if (longWords.length >= 2 && longWords.every((word) => vowelRatio(word) < 0.34) && longWords.some((word) => vowelRatio(word) < 0.2)) {
    return true;
  }
  return false;
}

export function isGibberishMessage(message: string): boolean {
  const letters = lettersOnly(message);
  if (hasKeyboardWalk(letters)) return true;
  if (letters.length >= 12 && vowelRatio(letters) < 0.15) return true;

  const words = message
    .split(/\s+/)
    .map(lettersOnly)
    .filter((word) => word.length >= 5);
  if (words.length >= 3 && words.every((word) => vowelRatio(word) < 0.2)) return true;

  const collapsed = message.trim();
  if (!/\s/.test(collapsed) && letters.length >= 10 && vowelRatio(letters) < 0.25) return true;
  return false;
}

function isAllowedAttachmentUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return host === 'firebasestorage.googleapis.com' || host.endsWith('.firebasestorage.app');
  } catch {
    return false;
  }
}

function readAttachments(value: unknown): Attachment[] | { error: string } {
  if (value == null) return [];
  if (!Array.isArray(value)) return { error: 'Attachments could not be read. Please try again.' };
  if (value.length > MAX_ATTACHMENTS) {
    return { error: `Please attach no more than ${MAX_ATTACHMENTS} files.` };
  }

  const attachments: Attachment[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record) return { error: 'Attachments could not be read. Please try again.' };
    const name = cleanSingleLine(readString(record, 'name')).slice(0, MAX_ATTACHMENT_NAME);
    const url = readString(record, 'url').trim();
    if (!name || !isAllowedAttachmentUrl(url)) {
      return { error: 'One of the attachments could not be verified. Please remove it and try again.' };
    }
    attachments.push({ name, url });
  }
  return attachments;
}

export function assessContact(raw: unknown, now: number): ContactDecision {
  const record = asRecord(raw);
  if (!record) {
    return { action: 'reject', status: 400, error: 'That submission could not be read. Please try again.' };
  }

  // A filled honeypot is a bot. Pretend it worked so the bot does not adapt.
  if (cleanSingleLine(readString(record, HONEYPOT_FIELD)).length > 0) {
    return { action: 'drop' };
  }

  const name = cleanSingleLine(readString(record, 'name'));
  const email = cleanSingleLine(readString(record, 'email'));
  const message = cleanMessage(readString(record, 'message'));

  if (name.length < 2 || name.length > MAX_NAME_LENGTH) {
    return { action: 'reject', status: 400, error: 'Please enter your name.' };
  }
  if (!EMAIL_PATTERN.test(email) || email.length > MAX_EMAIL_LENGTH) {
    return { action: 'reject', status: 400, error: 'Please enter a valid email address.' };
  }
  if (message.length < 2 || message.length > MAX_MESSAGE_LENGTH) {
    return { action: 'reject', status: 400, error: 'Please enter a message.' };
  }
  if (isGibberishName(name) || isGibberishMessage(message)) {
    return {
      action: 'reject',
      status: 400,
      error: 'Please enter your real name and a short message so we can reply.',
    };
  }

  const openedAt = record.openedAt;
  if (typeof openedAt !== 'number' || !Number.isFinite(openedAt)) {
    return { action: 'reject', status: 400, error: 'Please wait a moment and try again.' };
  }
  const elapsed = now - openedAt;
  if (elapsed < MIN_SUBMIT_MS || elapsed > MAX_SUBMIT_MS || openedAt > now + CLOCK_SKEW_MS) {
    return { action: 'reject', status: 400, error: 'Please wait a moment and try again.' };
  }

  const attachments = readAttachments(record.attachmentUrls ?? record.attachments);
  if ('error' in attachments) {
    return { action: 'reject', status: 400, error: attachments.error };
  }

  return {
    action: 'send',
    submission: { name, email, message, attachments },
  };
}

export function messageWithAttachments(submission: SendableContact): string {
  if (submission.attachments.length === 0) return submission.message;
  const lines = submission.attachments.map((item) => `${item.name}: ${item.url}`);
  return `${submission.message}\n\nATTACHMENTS:\n${lines.join('\n')}`;
}
