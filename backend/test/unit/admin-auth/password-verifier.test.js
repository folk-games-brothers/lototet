const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { verifyAdminPassword } = require('../../../src/domain/admin-auth/password-verifier');

test('admin password verifier accepts the configured password and rejects mismatches', () => {
  const salt = 'unit-test-salt';
  const hash = crypto.scryptSync('correct-password', salt, 32).toString('hex');
  assert.equal(verifyAdminPassword('correct-password', salt, hash), true);
  assert.equal(verifyAdminPassword('wrong-password', salt, hash), false);
});

test('admin password verifier rejects malformed and empty hashes safely', () => {
  assert.equal(verifyAdminPassword('password', 'salt', 'not-hex'), false);
  assert.equal(verifyAdminPassword('password', 'salt', ''), false);
});
