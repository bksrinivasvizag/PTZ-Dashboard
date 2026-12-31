'use strict';
// A backup of everything: halls, cameras with their logins, and how the app is set up. It holds camera passwords,
// so the file is always locked with a password that only the user knows.
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const KIND = 'ptz-dashboard-backup';
const VERSION = 1;
const LEAST = 8; // characters
const scrypt = promisify(crypto.scrypt);
// Slow on purpose, about half a second, so that trying many passwords on a lost file takes very long.
// The same letters can be typed in two ways on Windows and on a Mac; normalize makes them equal.
const keyFor = (password, salt) => scrypt(String(password).normalize('NFKC'), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });

async function lock(data, password) {
  if (typeof password !== 'string' || password.length < LEAST) throw new Error(`Use at least ${LEAST} characters for the password.`);
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', await keyFor(password, salt), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const [s, i, tag, d] = [salt, iv, cipher.getAuthTag(), body].map((b) => b.toString('base64'));
  return JSON.stringify({ kind: KIND, version: VERSION, salt: s, iv: i, tag, data: d }, null, 2);
}

/** Whether a file is a backup. Anything else may still be a camera list. */
function isBackup(text) {
  try { return JSON.parse(text).kind === KIND; } catch { return false; }
}

async function unlock(text, password) {
  const file = JSON.parse(text);
  if (file.version !== VERSION) throw new Error('This backup is from a newer version of PTZ Dashboard. Update the app here first.');
  const [salt, iv, tag, body] = ['salt', 'iv', 'tag', 'data'].map((k) => Buffer.from(String(file[k] || ''), 'base64'));
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) throw new Error('This backup file is damaged.');
  const cipher = crypto.createDecipheriv('aes-256-gcm', await keyFor(password || '', salt), iv, { authTagLength: 16 });
  cipher.setAuthTag(tag);
  let data;
  try { data = Buffer.concat([cipher.update(body), cipher.final()]).toString('utf8'); } catch { throw new Error('That password does not open this backup.'); }
  return JSON.parse(data);
}

module.exports = { lock, unlock, isBackup, LEAST };
