import assert from 'node:assert/strict';
import { test } from 'node:test';
import nodemailer from 'nodemailer';
import User from '../dist/models/User.js';
import EmailSuppression from '../dist/models/EmailSuppression.js';
import { registerUser } from '../dist/controllers/authController.js';
import { createUser } from '../dist/controllers/userController.js';

const response = () => ({
  code: 200,
  status(code) { this.code = code; return this; },
  cookie() { return this; },
  json(data) { this.data = data; return this; },
});

async function withAccountMocks(run) {
  const originals = {
    findOne: User.findOne, create: User.create, find: User.find,
    exists: EmailSuppression.exists, deleteOne: EmailSuppression.deleteOne, findSuppression: EmailSuppression.find,
    transport: nodemailer.createTransport,
  };
  const previousSecret = process.env.JWT_SECRET;
  const previousUser = process.env.EMAIL_USER;
  const previousPass = process.env.EMAIL_PASS;
  const events = [];
  let suppressed = false;
  process.env.JWT_SECRET = 'test-only-secret';
  process.env.EMAIL_USER = 'sender@example.com';
  process.env.EMAIL_PASS = 'test-only';
  User.findOne = async () => null;
  User.create = async (data) => { events.push(['create', data]); return { _id: 'new-user', ...data }; };
  User.find = () => ({ select: () => ({ lean: async () => [] }) });
  EmailSuppression.exists = async () => suppressed ? { _id: 'suppression' } : null;
  EmailSuppression.deleteOne = async (query) => { events.push(['clear-suppression', query]); suppressed = false; };
  EmailSuppression.find = () => ({ select: () => ({ lean: async () => suppressed ? [{ email: 'member@example.com' }] : [] }) });
  nodemailer.createTransport = () => ({ sendMail: async (mail) => { events.push(['mail', mail]); } });
  try {
    await run({ events, suppress: () => { suppressed = true; } });
  } finally {
    User.findOne = originals.findOne;
    User.create = originals.create;
    User.find = originals.find;
    EmailSuppression.exists = originals.exists;
    EmailSuppression.deleteOne = originals.deleteOne;
    EmailSuppression.find = originals.findSuppression;
    nodemailer.createTransport = originals.transport;
    for (const [key, value] of [['JWT_SECRET', previousSecret], ['EMAIL_USER', previousUser], ['EMAIL_PASS', previousPass]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

const member = { name: 'Member', email: 'member@example.com', password: 'Password123' };

test('deleted members must reapply instead of bypassing approval through public signup', async () => {
  await withAccountMocks(async ({ events, suppress }) => {
    suppress();
    const res = response();
    await registerUser({ body: member }, res);
    assert.equal(res.code, 403);
    assert.match(res.data.message, /application/);
    assert.deepEqual(events, []);
  });
});

test('public signup cannot grant executive positions', async () => {
  await withAccountMocks(async ({ events }) => {
    const res = response();
    await registerUser({ body: { ...member, role: 'admin' } }, res);
    assert.equal(res.code, 201);
    assert.equal(events[0][1].role, 'user');
    assert.equal(res.data.role, 'user');
  });
});

test('explicitly adding a former member clears suppression before sending credentials', async () => {
  await withAccountMocks(async ({ events, suppress }) => {
    suppress();
    const res = response();
    await createUser({ body: { ...member, role: 'moderator' } }, res);
    assert.equal(res.code, 201);
    assert.deepEqual(events.map(([action]) => action), ['create', 'clear-suppression', 'mail']);
    assert.deepEqual(events[1][1], { email: 'member@example.com' });
    assert.equal(res.data.role, 'moderator');
  });
});
