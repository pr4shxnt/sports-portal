import assert from 'node:assert/strict';
import { test } from 'node:test';
import nodemailer from 'nodemailer';
import EmailSuppression from '../dist/models/EmailSuppression.js';
import { sendOTPEmail } from '../dist/utils/emailHelper.js';
import User from '../dist/models/User.js';
import { sendActiveMemberMail } from '../dist/utils/emailDelivery.js';

async function deliver(options, revoked = ['revoked@example.com'], deleted = []) {
  const originalFind = User.find;
  const originalSuppressionFind = EmailSuppression.find;
  EmailSuppression.find = (query) => ({ select: () => ({ lean: async () => deleted
    .filter((email) => query.email.$in.includes(email))
    .map((email) => ({ email })) }) });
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
  } finally {
    User.find = originalFind;
    EmailSuppression.find = originalSuppressionFind;
  }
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
  const originalFind = EmailSuppression.find;
  let sent = false;
  EmailSuppression.find = () => { throw new Error('Database unavailable'); };
  try {
    await assert.rejects(sendActiveMemberMail({ to: 'revoked@example.com' }, () => ({
      sendMail: async () => { sent = true; },
    })), /Database unavailable/);
    assert.equal(sent, false);
  } finally { EmailSuppression.find = originalFind; }
});


test('deleted memberships remain suppressed even with no remaining user record', async () => {
  const sent = await deliver({ to: 'DELETED@example.com, active@example.com' }, [], ['deleted@example.com']);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to.map((r) => r.address), ['active@example.com']);
});

test('OTPs bypass membership suppression and still send', async () => {
  const originalCreateTransport = nodemailer.createTransport;
  const originalFind = EmailSuppression.find;
  const originalUserFind = User.find;
  const previousUser = process.env.EMAIL_USER;
  const previousPass = process.env.EMAIL_PASS;
  const sent = [];
  process.env.EMAIL_USER = 'sender@example.com';
  process.env.EMAIL_PASS = 'test-only';
  EmailSuppression.find = () => { throw new Error('OTP must not consult suppression'); };
  User.find = () => { throw new Error('OTP must not consult membership'); };
  nodemailer.createTransport = () => ({ sendMail: async (options) => { sent.push(options); } });
  try {
    await sendOTPEmail('deleted@example.com', '123456');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'deleted@example.com');
    assert.match(sent[0].html, /123456/);
  } finally {
    nodemailer.createTransport = originalCreateTransport;
    EmailSuppression.find = originalFind;
    User.find = originalUserFind;
    if (previousUser === undefined) delete process.env.EMAIL_USER; else process.env.EMAIL_USER = previousUser;
    if (previousPass === undefined) delete process.env.EMAIL_PASS; else process.env.EMAIL_PASS = previousPass;
  }
});
