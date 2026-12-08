import assert from 'node:assert/strict';
import { test } from 'node:test';
import User from '../dist/models/User.js';
import { updateUser, deleteUser } from '../dist/controllers/userController.js';

const originalFindById = User.findById;

async function invoke(body, { role = 'admin', email = 'member@sunway.edu.np', self = false, actorRole = 'admin', remove = false, banned = false, actorEmail = 'sportsclub@sunway.edu.np' } = {}) {
  let saved = false;
  let deleted = false;
  const user = {
    _id: 'target', name: 'Member', email, role, isBanned: banned,
    async save() { saved = true; return this; },
    async deleteOne() { deleted = true; },
  };
  User.findById = async () => user;
  const req = { params: { id: 'target' }, body, user: { _id: self ? 'target' : 'actor', role: actorRole, email: actorEmail } };
  const res = { code: 200, status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; } };
  try {
    await (remove ? deleteUser : updateUser)(req, res);
    return { user, saved, deleted, res };
  } finally {
    User.findById = originalFindById;
  }
}

test('membership and executive roles can be stripped from every non-permanent role', async () => {
  for (const role of ['admin', 'superuser', 'moderator', 'user']) {
    const result = await invoke({ isBanned: true }, { role });
    assert.equal(result.res.code, 200);
    assert.equal(result.saved, true);
    assert.equal(result.user.isBanned, true);
    assert.equal(result.user.role, 'user');
  }
});

test('executives can be demoted without revoking membership', async () => {
  const result = await invoke({ role: 'user' });
  assert.equal(result.saved, true);
  assert.equal(result.user.role, 'user');
  assert.equal(result.user.isBanned, false);
});

test('restoring revoked membership does not restore an executive role', async () => {
  const result = await invoke({ isBanned: false }, { role: 'user', banned: true });
  assert.equal(result.saved, true);
  assert.equal(result.user.role, 'user');
  assert.equal(result.user.isBanned, false);
});

test('permanent account cannot be revoked, demoted, renamed, or deleted even by itself', async () => {
  for (const self of [false, true]) {
    for (const body of [{ isBanned: true }, { role: 'user' }, { email: 'replacement@example.com' }]) {
      const result = await invoke(body, { email: ' SportsClub@Sunway.edu.np ', self });
      assert.equal(result.res.code, 403);
      assert.equal(result.saved, false);
    }
    const result = await invoke({}, { email: 'sportsclub@sunway.edu.np', self, remove: true });
    assert.equal(result.res.code, 403);
    assert.equal(result.deleted, false);
  }
});

test('permanent account can still edit its own profile', async () => {
  const result = await invoke({ name: 'Sports Club' }, { email: 'sportsclub@sunway.edu.np', self: true });
  assert.equal(result.saved, true);
  assert.equal(result.user.name, 'Sports Club');
});

test('another account cannot adopt the permanent email', async () => {
  const result = await invoke({ email: ' SPORTsCLUB@sunway.edu.np ' });
  assert.equal(result.res.code, 403);
  assert.equal(result.saved, false);
});

test('non-executives cannot change roles or revoke membership', async () => {
  for (const actorRole of ['superuser', 'moderator', 'user']) {
    for (const body of [{ role: 'admin' }, { isBanned: true }]) {
      const result = await invoke(body, { actorRole, self: true });
      assert.equal(result.res.code, 403);
      assert.equal(result.saved, false);
    }
  }
});

test('invalid role and membership status are rejected without saving', async () => {
  for (const body of [{ role: 'owner' }, { isBanned: 'false' }]) {
    const result = await invoke(body);
    assert.equal(result.res.code, 400);
    assert.equal(result.saved, false);
  }
});

test('non-permanent executives can be deleted', async () => {
  const result = await invoke({}, { remove: true });
  assert.equal(result.deleted, true);
});


test('other executives cannot revoke, demote, delete, or rename executive accounts', async () => {
  for (const self of [false, true]) {
    for (const body of [{ role: 'user' }, { isBanned: true }, { email: 'changed@example.com' }]) {
      const result = await invoke(body, { actorEmail: 'executive@example.com', self });
      assert.equal(result.res.code, 403);
      assert.equal(result.saved, false);
    }
    const result = await invoke({}, { actorEmail: 'executive@example.com', self, remove: true });
    assert.equal(result.res.code, 403);
    assert.equal(result.deleted, false);
  }
});

test('other executives can still manage ordinary memberships', async () => {
  const result = await invoke({ isBanned: true }, { actorEmail: 'executive@example.com', role: 'moderator' });
  assert.equal(result.res.code, 200);
  assert.equal(result.saved, true);
});
