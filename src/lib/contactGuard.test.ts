import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assessContact, isGibberishMessage, isGibberishName } from './contactGuard';

const now = 1_700_000_000_000;

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Richard Asala',
    email: 'richard.asala@gmail.com',
    message: 'I would like to talk about a potential acquisition.',
    kdg_hp: '',
    openedAt: now - 10_000,
    ...overrides,
  };
}

describe('gibberish checks', () => {
  it('rejects the random title-case names the form has been receiving', () => {
    assert.equal(isGibberishName('Apqsyg Okdjhkmo'), true);
    assert.equal(isGibberishName('asdfghjkl'), true);
  });

  it('accepts real names, including short and accented ones', () => {
    for (const name of ['Richard Asala', "Mary-Jane O'Brien", 'José García', 'Krzysztof Nowak', 'Ng', 'Chris Ng', 'Schmitt', 'Rhythm']) {
      assert.equal(isGibberishName(name), false, name);
    }
  });

  it('rejects keyboard walks and vowel-free messages, and keeps normal notes', () => {
    assert.equal(isGibberishMessage('asdfghjkl please ignore'), true);
    assert.equal(isGibberishMessage('xqzptv wqbrtn plkmjh'), true);
    assert.equal(isGibberishMessage('qwrtyplkjhgfdsazxcv'), true);
    assert.equal(isGibberishMessage('My strength is rhythm'), false);
    assert.equal(isGibberishMessage('We met in Knightsbridge last week.'), false);
    assert.equal(isGibberishMessage('I would like to learn more about Dunmore Bay.'), false);
    assert.equal(isGibberishMessage('Please call'), false);
    assert.equal(
      isGibberishMessage('SUBJECT: Tax documents\n\nCOMMENTS:\nPlease send the K-1 for 2025.\n\nCALLBACK NUMBER: 202-555-0100'),
      false,
    );
  });
});

describe('assessContact', () => {
  it('accepts a normal submission', () => {
    const decision = assessContact(validBody(), now);
    assert.equal(decision.action, 'send');
    if (decision.action === 'send') {
      assert.equal(decision.submission.name, 'Richard Asala');
      assert.equal(decision.submission.email, 'richard.asala@gmail.com');
    }
  });

  it('drops a filled honeypot instead of reporting an error', () => {
    assert.deepEqual(assessContact(validBody({ kdg_hp: 'https://spam.example' }), now), { action: 'drop' });
  });

  it('rejects submissions that arrive too quickly or without a start time', () => {
    assert.equal(assessContact(validBody({ openedAt: now - 500 }), now).action, 'reject');
    assert.equal(assessContact(validBody({ openedAt: undefined }), now).action, 'reject');
  });

  it('rejects the spam name and a bad email', () => {
    const spam = assessContact(validBody({ name: 'Apqsyg Okdjhkmo' }), now);
    assert.equal(spam.action, 'reject');
    const email = assessContact(validBody({ email: 'not-an-email' }), now);
    assert.equal(email.action, 'reject');
  });

  it('keeps firebase attachment links and rejects anything else', () => {
    const kept = assessContact(validBody({
      attachmentUrls: [{
        name: 'overview.pdf',
        url: 'https://firebasestorage.googleapis.com/v0/b/demo/o/overview.pdf?alt=media&token=abc',
      }],
    }), now);
    assert.equal(kept.action, 'send');

    const rejected = assessContact(validBody({
      attachmentUrls: [{ name: 'evil.html', url: 'https://evil.example/phish' }],
    }), now);
    assert.equal(rejected.action, 'reject');
  });
});
