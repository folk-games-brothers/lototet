const crypto = require('node:crypto');

function verifyAdminPassword(password, salt, expectedHash) {
  const derived = crypto.scryptSync(String(password || ''), salt, 32);
  const expected = Buffer.from(expectedHash, 'hex');
  return expected.length === derived.length && crypto.timingSafeEqual(derived, expected);
}

module.exports = { verifyAdminPassword };
