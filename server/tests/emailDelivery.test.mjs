import assert from 'node:assert/strict';
import { test } from 'node:test';
import User from '../dist/models/User.js';
import { sendActiveMemberMail } from '../dist/utils/emailDelivery.js';

async function deliver(options, revoked = ['revoked@example.com']) {
  const originalFind = User.find;
  const sent = [];
  User.find = (query) => {
    assert.equal(query.isBanned, true);
    return { select: () => ({ lean: async () => revoked
      .filter((email) => query.email.$in.some((pattern) => pattern.test(email)))
      .map((email) => ({ email })) }) };
  };
  try {
    await sendActiveMemberMail(options, () => ({ sendMail: async (mail) => { sent.push(mail); } }));
    return sent;
  } finally { User.find = originalFind; }
}

test('revoked addresses are removed from To, CC, BCC, groups, and SMTP envelope', async () => {
  const sent = await deliver({
    to: 'Revoked <REVOKED@example.com>, Active <active@example.com>',
    cc: [{ name: 'Revoked', address: 'revoked@example.com' }, 'cc@example.com'],
    bcc: 'Team: revoked@example.com, bcc@example.com;',
    envelope: { to: ['revoked@example.com'] },
    subject: 'Meeting',
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to.map((r) => r.address), ['active@example.com']);
  assert.deepEqual(sent[0].cc.map((r) => r.address), ['cc@example.com']);
  assert.deepEqual(sent[0].bcc.map((r) => r.address), ['bcc@example.com']);
  assert.equal(sent[0].envelope, undefined);
});

test('all mail is skipped when every recipient is revoked', async () => {
  assert.deepEqual(await deliver({ to: 'revoked@example.com' }), []);
});

test('active members and applicants without accounts can receive email', async () => {
  const sent = await deliver({ to: 'applicant@example.com' });
  assert.equal(sent.length, 1);
});

test('delivery fails closed if membership status cannot be checked', async () => {
  const originalFind = User.find;
  let sent = false;
  User.find = () => { throw new Error('Database unavailable'); };
  try {
    await assert.rejects(sendActiveMemberMail({ to: 'revoked@example.com' }, () => ({
      sendMail: async () => { sent = true; },
    })), /Database unavailable/);
    assert.equal(sent, false);
  } finally { User.find = originalFind; }
});
