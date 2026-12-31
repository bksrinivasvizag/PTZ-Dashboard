'use strict';
// Encrypts camera passwords with a key that the app keeps itself, in a file only this user account can read. Used on Macs:
// the app is not signed by a registered developer, so the macOS Keychain asks for the Mac's password again and again.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MARK = 'own1:'; // in front of everything encrypted here
const KEY = 32, IV = 12, TAG = 16; // bytes

/** `keychain` reads passwords saved by versions before 0.3.2. They are then saved again with the app's own key. */
function ownKey(file, keychain) {
  let key = null;
  const load = () => {
    if (!key) {
      const k = fs.readFileSync(file);
      if (k.length !== KEY) throw new Error('The key file is damaged.');
      key = k;
    }
    return key;
  };
  const loadOrMake = () => {
    try { return load(); } catch (e) { if (e.code && e.code !== 'ENOENT') throw e; } // not when it is there but cannot be read now
    const made = crypto.randomBytes(KEY);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.rmSync(`${file}.tmp`, { force: true });
    fs.writeFileSync(`${file}.tmp`, made, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
    return (key = made);
  };
  return {
    outdated: (enc) => !enc.startsWith(MARK),
    async encrypt(text) {
      const iv = crypto.randomBytes(IV);
      const c = crypto.createCipheriv('aes-256-gcm', loadOrMake(), iv);
      const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return MARK + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
    },
    async decrypt(enc) {
      if (!enc.startsWith(MARK)) return keychain.decrypt(enc);
      const raw = Buffer.from(enc.slice(MARK.length), 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', load(), raw.subarray(0, IV), { authTagLength: TAG });
      d.setAuthTag(raw.subarray(IV, IV + TAG));
      return Buffer.concat([d.update(raw.subarray(IV + TAG)), d.final()]).toString('utf8');
    }
  };
}

module.exports = { ownKey };
