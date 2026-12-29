const { scrypt, randomBytes, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const derive = promisify(scrypt);
const options = Object.freeze({ N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
const dummySalt = randomBytes(16).toString("hex");
async function hashPassword(password) {
  const passwordSalt = randomBytes(16).toString("hex");
  const hash = await derive(password, Buffer.from(passwordSalt, "hex"), 64, options);
  return { passwordSalt, passwordHash: hash.toString("hex"), passwordVersion: 1 };
}
async function verifyPassword(password, user) {
  const valid = user?.passwordVersion === 1 && /^[0-9a-f]{32}$/.test(user.passwordSalt) && /^[0-9a-f]{128}$/.test(user.passwordHash);
  const hash = await derive(password, Buffer.from(valid ? user.passwordSalt : dummySalt, "hex"), 64, options);
  return timingSafeEqual(hash, valid ? Buffer.from(user.passwordHash, "hex") : Buffer.alloc(64)) && Boolean(valid);
}
module.exports = { hashPassword, verifyPassword };
